//! One local request per connection. Only the main window owns the album queue.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io, path::Path, sync::{atomic::{AtomicBool, Ordering}, Mutex}, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    sync::oneshot,
    time::timeout,
};
use uuid::Uuid;

const REPLY_TIMEOUT: Duration = Duration::from_secs(16);
const MAX_REQUEST: u64 = 32 * 1024;

#[derive(Default)]
pub(crate) struct Pending {
    reply: Mutex<Option<(String, oneshot::Sender<Result<Value, String>>)>>,
    listening: AtomicBool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Action { Status, Open, Play, Pause, Previous, Next, Volume, SetVolume, Cover, AudioRooms, Outputs, SelectOutput, PlayArtist, PlayMusic, FindMusic,
    FindCollectionMusic, PlayCollectionMusic, FindOtherMusic, PlayOtherMusic, PlayMusicById, ListCrates }

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum MusicCategory { New, Crates }

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MusicQuery {
    artist: Option<String>,
    genre: Option<String>,
    room: Option<String>,
    album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    year: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    category: Option<MusicCategory>,
    #[serde(skip_serializing_if = "Option::is_none")]
    crate_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    album_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exclude_album_ids: Option<Vec<String>>,
}

impl MusicQuery {
    fn valid(&self, action: &Action) -> bool {
        let scoped = matches!(action, Action::FindCollectionMusic | Action::PlayCollectionMusic);
        let other = matches!(action, Action::FindOtherMusic | Action::PlayOtherMusic);
        let by_id = matches!(action, Action::PlayMusicById);
        let valid_id = |id: &str| !id.is_empty() && id.trim() == id && id.len() <= 160 && !id.chars().any(char::is_control);
        (other || by_id || scoped == self.category.is_some())
            && (!by_id || self.album_id.is_some())
            && self.album_id.as_deref().is_none_or(valid_id)
            && self.exclude_album_ids.as_ref().is_none_or(|ids| other && ids.len() <= 128 && ids.iter().all(|id| valid_id(id)))
            && (self.crate_name.is_none() || self.category == Some(MusicCategory::Crates))
            && (!matches!(action, Action::PlayArtist) || self.artist.is_some())
            && self.year.is_none_or(|year| (1..=9999).contains(&year))
            && (other || scoped || matches!(action, Action::FindMusic) || self.album_id.is_some() || self.artist.is_some() || self.genre.is_some() || self.album.is_some() || self.year.is_some())
            && [&self.artist, &self.genre, &self.album, &self.room, &self.crate_name].into_iter().flatten().all(|text| {
                !text.trim().is_empty() && text.chars().count() <= 160 && !text.chars().any(char::is_control)
            })
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Request {
    version: u8,
    action: Action,
    value: Option<i64>,
    query: Option<MusicQuery>,
    audio: Option<Value>,
}

#[tauri::command]
pub(crate) fn desktop_control_reply(
    window: tauri::WebviewWindow, state: State<'_, Pending>, id: String,
    result: Option<Value>, error: Option<String>,
) {
    if window.label() != "main" { return; }
    let mut slot = state.reply.lock().unwrap();
    if slot.as_ref().is_some_and(|(key, _)| *key == id) {
        let (_, sender) = slot.take().unwrap();
        let _ = sender.send(match error {
            Some(msg) => Err(msg),
            None => Ok(result.unwrap_or(Value::Null)),
        });
    }
}

#[tauri::command]
pub(crate) fn desktop_control_ready(window: tauri::WebviewWindow, app: AppHandle, state: State<'_, Pending>) -> Result<(), String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    if state.listening.swap(true, Ordering::SeqCst) { return Ok(()); }
    tauri::async_runtime::spawn(async move {
        if let Err(e) = listen(app.clone(), &dir).await {
            eprintln!("Muso desktop control: {e}");
            app.state::<Pending>().listening.store(false, Ordering::SeqCst);
        }
    });
    Ok(())
}

async fn dispatch(app: &AppHandle, request: Request) -> Result<Value, String> {
    if request.version != 1 { return Err("Unsupported Muso control version".into()); }
    if matches!(request.action, Action::SetVolume) && !matches!(request.value, Some(0..=100)) {
        return Err("Volume must be between 0 and 100".into());
    }
    if matches!(request.action, Action::ListCrates) && request.query.is_some() {
        return Err("Beim Auflisten der Crates ist keine Suchanfrage erlaubt.".into());
    }
    let deadline = if matches!(request.action, Action::PlayArtist | Action::PlayMusic | Action::FindMusic | Action::PlayCollectionMusic | Action::FindCollectionMusic | Action::PlayOtherMusic | Action::FindOtherMusic | Action::PlayMusicById) {
        if !request.query.as_ref().is_some_and(|q| q.valid(&request.action)) { return Err("Ungültige Muso-Suchanfrage.".into()); }
        Duration::from_secs(55)
    } else if matches!(request.action, Action::AudioRooms) { Duration::from_secs(55) } else { REPLY_TIMEOUT };
    if matches!(request.action, Action::Open) {
        let window = app.get_webview_window("main").ok_or("Muso window is unavailable")?;
        window.unminimize().and_then(|_| window.show()).and_then(|_| window.set_focus())
            .map_err(|e| e.to_string())?;
    }
    let id = Uuid::new_v4().simple().to_string();
    let (sender, receiver) = oneshot::channel();
    let state = app.state::<Pending>();
    *state.reply.lock().unwrap() = Some((id.clone(), sender));
    let message = json!({"id": id, "action": request.action, "value": request.value, "query": request.query, "audio": request.audio});
    let result = match app.emit_to("main", "desktop-control", message) {
        Err(e) => Err(e.to_string()),
        Ok(_) => match timeout(deadline, receiver).await {
            Ok(Ok(reply)) => reply,
            _ => Err("Muso did not confirm the command in time".into()),
        },
    };
    state.reply.lock().unwrap().take();
    result
}

async fn serve<S: AsyncRead + AsyncWrite + Unpin>(stream: &mut S, app: &AppHandle) -> io::Result<()> {
    let mut line = Vec::new();
    let mut reader = BufReader::new(&mut *stream).take(MAX_REQUEST);
    timeout(Duration::from_secs(2), reader.read_until(b'\n', &mut line)).await??;
    let result = match serde_json::from_slice::<Request>(&line) {
        Ok(request) if line.last() == Some(&b'\n') => dispatch(app, request).await,
        _ => Err("Invalid Muso control request".into()),
    };
    let envelope = match result {
        Ok(data) => json!({"version":1,"data":data}),
        Err(error) => json!({"version":1,"error":error}),
    };
    let mut reply = serde_json::to_vec(&envelope)?;
    reply.push(b'\n');
    timeout(Duration::from_secs(3), stream.write_all(&reply)).await??;
    // DisconnectNamedPipe can discard unread bytes. Let the client finish reading first.
    let _ = timeout(Duration::from_secs(2), stream.read_u8()).await;
    Ok(())
}

async fn advertise(dir: &Path, id: &str) -> io::Result<()> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(id.as_bytes())?;
    let target = dir.join("desktop-control-v1");
    // A reader may still hold the old announcement without FILE_SHARE_DELETE as Muso starts.
    for delay_ms in [25, 50, 100, 200, 400, 800] {
        match file.persist(&target) {
            Ok(_) => return Ok(()),
            Err(error) if cfg!(windows) && matches!(error.error.raw_os_error(), Some(5 | 32 | 33)) => {
                file = error.file;
                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            }
            Err(error) => return Err(error.error),
        }
    }
    file.persist(target).map(|_| ()).map_err(|error| error.error)
}

#[cfg(windows)]
async fn listen(app: AppHandle, dir: &Path) -> io::Result<()> {
    use tokio::net::windows::named_pipe::ServerOptions;
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::{Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW, SECURITY_ATTRIBUTES},
    };
    let id = Uuid::new_v4().simple().to_string();
    let pipe = format!(r"\\.\pipe\muso-v1-{id}");
    let mut server = {
        // A protected DACL grants only the pipe owner access; reject remote clients as well.
        let sddl: Vec<u16> = "D:P(A;;GA;;;OW)\0".encode_utf16().collect();
        let mut descriptor = std::ptr::null_mut();
        let result = unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(), 1, &mut descriptor, std::ptr::null_mut(),
            ) == 0 { return Err(io::Error::last_os_error()); }
            let mut attrs = SECURITY_ATTRIBUTES { nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor, bInheritHandle: 0 };
            let result = ServerOptions::new().first_pipe_instance(true).reject_remote_clients(true)
                .create_with_security_attributes_raw(&pipe, (&raw mut attrs).cast());
            LocalFree(descriptor);
            result
        };
        result?
    };
    advertise(dir, &id).await?;
    loop {
        server.connect().await?;
        let _ = serve(&mut server, &app).await;
        server.disconnect()?;
    }
}

#[cfg(unix)]
async fn listen(app: AppHandle, dir: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    use tokio::net::UnixListener;
    let id = Uuid::new_v4().simple().to_string();
    // A private temporary directory also keeps the socket path below sockaddr_un's limit.
    let runtime = std::env::temp_dir().join(format!("muso-v1-{id}"));
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new().mode(0o700).create(&runtime)?;
    let path = runtime.join("socket");
    let listener = UnixListener::bind(&path)?;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    advertise(dir, &id).await?;
    loop {
        let (mut stream, _) = listener.accept().await?;
        let _ = serve(&mut stream, &app).await;
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{fs, os::windows::fs::OpenOptionsExt};

    #[tokio::test]
    async fn announcing_a_new_instance_waits_for_a_reader_of_the_previous_endpoint() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("desktop-control-v1");
        fs::write(&target, "old").unwrap();
        // FILE_SHARE_READ | FILE_SHARE_WRITE deliberately withholds FILE_SHARE_DELETE.
        let reader = fs::OpenOptions::new().read(true).share_mode(3).open(&target).unwrap();
        let (announced, ()) = tokio::join!(advertise(directory.path(), "new"), async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert_eq!(fs::read_to_string(&target).unwrap(), "old");
            drop(reader);
        });
        announced.unwrap();
        assert_eq!(fs::read_to_string(target).unwrap(), "new");
    }
}
