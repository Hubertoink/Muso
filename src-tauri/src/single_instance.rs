//! A second desktop shortcut opens the active library without replacing its queue.
use std::{fs::{self, File}, io, path::Path, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

pub(crate) fn acquire(identifier: &str, background: bool) -> io::Result<Option<File>> {
    let dir = dirs::data_dir().ok_or_else(|| io::Error::other("Muso data directory unavailable"))?.join(identifier);
    fs::create_dir_all(&dir)?;
    let lock = File::options().create(true).truncate(false).read(true).write(true).open(dir.join("desktop-instance.lock"))?;
    let deadline = std::time::Instant::now() + Duration::from_secs(65);
    loop {
        match lock.try_lock() {
            Ok(()) => return Ok(Some(lock)),
            Err(fs::TryLockError::WouldBlock) => {}
            Err(fs::TryLockError::Error(error)) => return Err(error),
        }
        if background { return Ok(None); }
        // The first window may still be starting, or serving a library request.
        // Only a deliberate direct launch can ask it to become visible.
        if tauri::async_runtime::block_on(open_existing(&dir)).is_ok() { return Ok(None); }
        if std::time::Instant::now() >= deadline {
            return Err(io::Error::new(io::ErrorKind::TimedOut, "The running Muso library did not respond"));
        }
        std::thread::sleep(Duration::from_millis(120));
    }
}

async fn open_existing(dir: &Path) -> io::Result<()> {
    let id = fs::read_to_string(dir.join("desktop-control-v1"))?;
    if id.len() != 32 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid Muso instance ID"));
    }
    #[cfg(windows)]
    let mut stream = {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::{System::Pipes::GetNamedPipeServerProcessId, UI::WindowsAndMessaging::AllowSetForegroundWindow};
        let client = tokio::net::windows::named_pipe::ClientOptions::new().security_qos_flags(0x0001_0000)
            .open(format!(r"\\.\pipe\muso-v1-{id}"))?;
        let mut pid = 0;
        unsafe {
            if GetNamedPipeServerProcessId(client.as_raw_handle(), &mut pid) != 0 && pid != 0 {
                AllowSetForegroundWindow(pid);
            }
        }
        client
    };
    #[cfg(unix)]
    let mut stream = tokio::net::UnixStream::connect(std::env::temp_dir().join(format!("muso-v1-{id}/socket"))).await?;
    tokio::time::timeout(Duration::from_secs(18), async {
        stream.write_all(b"{\"version\":1,\"action\":\"open\"}\n").await?;
        let mut line = Vec::new();
        BufReader::new(&mut stream).take(64 * 1024).read_until(b'\n', &mut line).await?;
        stream.write_all(b"1").await?;
        let result: serde_json::Value = serde_json::from_slice(&line)?;
        if result.get("data").is_none() {
            return Err(io::Error::other("Muso could not open the running library"));
        }
        Ok(())
    }).await?
}
