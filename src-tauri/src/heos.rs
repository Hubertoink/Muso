mod protocol;
mod stream;
#[cfg(test)]
mod tests;

use protocol::{Client, Group, Room};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    net::{Ipv4Addr, SocketAddr},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use stream::Transport;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

#[derive(Default)]
pub(crate) struct Heos(Mutex<Controller>, AtomicBool);
#[derive(Default)]
struct Controller {
    host: Option<Ipv4Addr>,
    preset_hosts: BTreeMap<uuid::Uuid, (Ipv4Addr, Vec<i64>)>,
    session: Option<stream::Session>,
    stop_on_disconnect: bool,
}
#[derive(Serialize)]
pub(crate) struct Rooms {
    host: Option<Ipv4Addr>,
    players: Vec<Room>,
    groups: Vec<Group>,
    output: Option<i64>,
}
#[derive(serde::Deserialize)]
pub(crate) struct RequestedOutput {
    pid: Option<i64>,
    name: String,
    select: bool,
}

impl Controller {
    fn disconnected(&mut self, app: &AppHandle, reason: String) {
        if self.stop_on_disconnect {
            app.state::<crate::AppState>().player.send(crate::audio::Cmd::Stop);
            app.state::<Heos>().ended();
            let _ = app.emit("requested-output-lost", ());
        }
        self.stop_on_disconnect = false;
        self.session = None;
        let _ = app.emit("heos-disconnected", reason);
    }

    fn rooms(&self, players: Vec<Room>, groups: Vec<Group>) -> Rooms {
        Rooms {
            host: self.host,
            players,
            groups,
            output: self.session.as_ref().map(|s| s.pid),
        }
    }
    async fn client(&self) -> Result<Client, String> {
        connect(self.host.ok_or("Find your HEOS speakers first.")?).await
    }
}
async fn connect(ip: Ipv4Addr) -> Result<Client, String> {
    Client::connect(SocketAddr::new(ip.into(), 1255)).await
}

#[tauri::command]
pub(crate) async fn heos_rooms(
    state: State<'_, Heos>,
    address: Option<Ipv4Addr>,
    hint: Option<Ipv4Addr>,
) -> Result<Rooms, String> {
    let mut controller = state.0.lock().await;
    if let Some(host) = address.or(controller.host).or(hint) {
        let result = async { connect(host).await?.rooms().await }.await;
        match result {
            Ok((rooms, groups)) if !rooms.is_empty() => {
                controller.host = Some(host);
                return Ok(controller.rooms(rooms, groups));
            }
            Err(e) if address.is_some() || controller.session.is_some() => return Err(e),
            _ => controller.host = None,
        }
    }
    if let Some((host, rooms, groups)) = protocol::discover().await? {
        controller.host = Some(host);
        return Ok(controller.rooms(rooms, groups));
    }
    Ok(controller.rooms(vec![], vec![]))
}

async fn route(
    app: &AppHandle,
    controller: &mut Controller,
    client: &mut Client,
    pid: i64,
) -> Result<(), String> {
    let bus = app.state::<crate::AppState>().player.bus.clone();
    let ip = client.local_ip()?;
    let server = match &controller.session {
        Some(s) if s.server.addr.ip() == ip => s.server.clone(),
        _ => stream::StreamServer::bind(SocketAddr::new(ip, stream::STREAM_PORT)).await?,
    };
    let mut session = stream::Session::serve(server, pid, bus)?;
    if app.state::<Heos>().1.load(Ordering::Acquire) {
        start_stream(client, &mut session).await?;
    } else {
        session.reserve();
    }
    let id = session.id;
    controller.session = Some(session);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut missed = 0;
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let state = handle.state::<Heos>();
            let mut ctl = state.0.lock().await;
            let Some(s) = &ctl.session else { break };
            if s.id != id {
                break;
            }
            missed = if s.transport != Transport::Playing || s.listening() {
                0
            } else {
                missed + 1
            };
            if missed >= 5 {
                let error = s.connection_error("The speaker stopped reading the audio stream.");
                ctl.disconnected(&handle, error);
                break;
            }
        }
    });
    Ok(())
}

async fn start_stream(client: &mut Client, session: &mut stream::Session) -> Result<(), String> {
    session.hold(false);
    client
        .command(&format!(
            "browse/play_stream?pid={}&url={}",
            session.pid, session.url
        ))
        .await
        .map_err(|e| session.connection_error(&e))?;
    session
        .activate()
        .await
        .map_err(|e| session.connection_error(&e))?;
    session.transport = Transport::Playing;
    Ok(())
}

async fn set_transport(
    client: &mut Client,
    s: &mut stream::Session,
    play: bool,
) -> Result<(), String> {
    let prefix = format!("player/set_play_state?pid={}&state=", s.pid);
    if play {
        if s.transport == Transport::Paused && s.listening() {
            s.hold(false);
            if client.command(&format!("{prefix}play")).await.is_ok() && s.listening() {
                s.transport = Transport::Playing;
                return Ok(());
            }
        }
        start_stream(client, s).await
    } else {
        // Freeze the encoder as well so a warm resume has music in the receiver's buffer.
        s.hold(true);
        if client.command(&format!("{prefix}pause")).await.is_ok() {
            s.transport = Transport::Paused;
        } else {
            // Some firmware treats an HTTP stream as live radio and only supports stop.
            if let Err(e) = client.command(&format!("{prefix}stop")).await {
                s.hold(false);
                return Err(e);
            }
            s.transport = Transport::Ready;
        }
        Ok(())
    }
}

impl Heos {
    pub async fn play_requested(&self, app: &AppHandle, target: RequestedOutput,
        command: crate::audio::Cmd, receipt: tokio::sync::oneshot::Receiver<crate::R<()>>) -> crate::R<()> {
        // Hold the route until both the HEOS stream and the audio thread confirm.
        let mut ctl = self.0.lock().await;
        let active = ctl.session.as_ref().map(|session| session.pid);
        if (!target.select || target.pid.is_none()) && target.pid != active {
            return Err("Die Muso-Ausgabe wurde zwischenzeitlich geändert.".into());
        }
        if let Some(pid) = target.pid {
            let mut client = ctl.client().await?;
            let (players, groups) = client.rooms().await?;
            let named = groups.iter().filter(|g| g.name == target.name).map(Group::leader)
                .chain(players.iter().filter(|p| p.name == target.name && !groups.iter()
                    .any(|g| g.players.iter().any(|member| member.pid == p.pid))).map(|p| p.pid))
                .collect::<Vec<_>>();
            if named.as_slice() != [pid] { return Err("Der HEOS-Raum ist nicht mehr eindeutig verfügbar.".into()); }
            if active != Some(pid) { route(app, &mut ctl, &mut client, pid).await?; }
            let session = ctl.session.as_mut().ok_or("HEOS-Ausgabe ist nicht aktiv.")?;
            if !session.listening() || session.transport != Transport::Playing {
                set_transport(&mut client, session, true).await?;
            }
        }
        app.state::<crate::AppState>().player.send(command);
        receipt.await.map_err(crate::err)??;
        self.1.store(true, Ordering::Release);
        ctl.stop_on_disconnect = target.pid.is_some();
        Ok(())
    }

    pub fn ended(&self) {
        self.1.store(false, Ordering::Release);
    }
    pub async fn playback(&self, app: &AppHandle, play: bool, new_track: bool) {
        self.1.store(play, Ordering::Release);
        // A route can be switching while a play/pause arrives. Reconcile the latest
        // intent under the same lock even when the previous output was local.
        let mut ctl = self.0.lock().await;
        let play = self.1.load(Ordering::Acquire);
        let Some(s) = &mut ctl.session else { return };
        if new_track && play && s.transport == Transport::Paused {
            s.transport = Transport::Ready;
        }
        if (s.transport == Transport::Playing) == play {
            return;
        }
        let result = async {
            let mut cli = ctl.client().await?;
            set_transport(&mut cli, ctl.session.as_mut().unwrap(), play).await
        }
        .await;
        if let Err(error) = result {
            if play {
                ctl.disconnected(app, error);
            } else {
                let _ = app.emit("heos-control-error", error);
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn heos_output(
    app: AppHandle,
    state: State<'_, Heos>,
    pid: Option<i64>,
) -> Result<(), String> {
    let mut ctl = state.0.lock().await;
    let Some(pid) = pid else {
        ctl.stop_on_disconnect = false;
        ctl.session = None;
        return Ok(());
    };
    let mut client = ctl.client().await?;
    let (rooms, groups) = client.rooms().await?;
    if !rooms.iter().any(|r| r.pid == pid) {
        return Err("This room is no longer available.".into());
    }
    let leader = groups
        .iter()
        .find(|g| g.players.iter().any(|p| p.pid == pid))
        .map_or(pid, Group::leader);
    if ctl
        .session
        .as_ref()
        .is_some_and(|s| s.pid == leader && (s.transport != Transport::Playing || s.listening()))
    {
        return Ok(());
    }
    route(&app, &mut ctl, &mut client, leader).await?;
    ctl.stop_on_disconnect = false;
    Ok(())
}

fn membership(groups: &[Group], leader: i64) -> Vec<i64> {
    let mut members: Vec<_> = groups
        .iter()
        .find(|g| g.leader() == leader)
        .into_iter()
        .flat_map(|g| &g.players)
        .map(|r| r.pid)
        .collect();
    members.sort_unstable();
    members
}

#[derive(Serialize)]
pub(crate) struct Levels {
    session: String,
    controls: Vec<Level>,
}
#[derive(Serialize)]
struct Level {
    id: i64,
    group: bool,
    name: String,
    value: u8,
}
impl Level {
    fn command(&self, action: &str) -> String {
        let (scope, key) = if self.group {
            ("group", "gid")
        } else {
            ("player", "pid")
        };
        format!("{scope}/{action}_volume?{key}={}", self.id)
    }
}
async fn levels(
    client: &mut Client,
    pid: i64,
    session: String,
    change: Option<(bool, i64, u8)>,
) -> Result<Levels, String> {
    let (rooms, groups) = client.rooms().await?;
    let group = groups
        .iter()
        .find(|g| g.players.iter().any(|p| p.pid == pid));
    let mut controls = vec![];
    if let Some(g) = group {
        controls.push(Level {
            id: g.gid,
            group: true,
            name: g.name.clone(),
            value: 0,
        });
    }
    for room in rooms {
        if room.pid == pid || group.is_some_and(|g| g.players.iter().any(|p| p.pid == room.pid)) {
            controls.push(Level {
                id: room.pid,
                group: false,
                name: room.name,
                value: 0,
            });
        }
    }
    if controls.is_empty() {
        return Err("This HEOS room is unavailable.".into());
    }
    if let Some((group, id, value)) = change {
        let target = controls
            .iter()
            .find(|c| c.group == group && c.id == id)
            .ok_or("This speaker is no longer part of the active output.")?;
        if value > 100 {
            return Err("Volume must be between 0 and 100.".into());
        }
        client
            .command(&format!("{}&level={value}", target.command("set")))
            .await?;
    }
    for c in &mut controls {
        let reply = client.reply(&c.command("get")).await?;
        c.value = reply["heos"]["message"]
            .as_str()
            .unwrap_or("")
            .split('&')
            .find_map(|p| p.strip_prefix("level=")?.parse::<u8>().ok())
            .filter(|n| *n <= 100)
            .ok_or("Invalid volume reported by HEOS.")?;
    }
    Ok(Levels { session, controls })
}
#[tauri::command]
pub(crate) async fn heos_levels(state: State<'_, Heos>) -> Result<Levels, String> {
    let ctl = state.0.lock().await;
    let s = ctl.session.as_ref().ok_or("Select a HEOS output first.")?;
    levels(&mut ctl.client().await?, s.pid, s.id.to_string(), None).await
}
#[tauri::command]
pub(crate) async fn heos_set_level(
    state: State<'_, Heos>,
    session: String,
    group: bool,
    id: i64,
    value: u8,
) -> Result<Levels, String> {
    let ctl = state.0.lock().await;
    let s = ctl
        .session
        .as_ref()
        .filter(|s| s.id.to_string() == session)
        .ok_or("The HEOS output has changed.")?;
    levels(
        &mut ctl.client().await?,
        s.pid,
        session,
        Some((group, id, value)),
    )
    .await
}
#[tauri::command]
pub(crate) async fn heos_group(
    app: AppHandle,
    state: State<'_, Heos>,
    members: Vec<i64>,
    previous: Vec<i64>,
) -> Result<Rooms, String> {
    let mut ctl = state.0.lock().await;
    let mut client = ctl.client().await?;
    let (rooms, groups) = configure_group(&mut client, &members, previous).await?;
    let leader = members[0];
    if ctl
        .session
        .as_ref()
        .is_some_and(|s| s.pid != leader && members.contains(&s.pid))
    {
        route(&app, &mut ctl, &mut client, leader).await?;
    }
    Ok(ctl.rooms(rooms, groups))
}

#[tauri::command]
pub(crate) async fn heos_group_presets(state: State<'_, Heos>) -> Result<Vec<serde_json::Value>, String> {
    let mut ctl = state.0.lock().await;
    ctl.preset_hosts.clear();
    let (players, _) = ctl.client().await?.rooms().await?;
    // Presets are served by individual players. Older receivers in the same system
    // can report "requested data not available" even when other rooms have presets.
    let hosts: BTreeSet<_> = players.iter().filter_map(|p| p.ip).chain(ctl.host).collect();
    let mut reads = tokio::task::JoinSet::new();
    for host in hosts {
        reads.spawn(async move {
            let rows = connect(host).await?.command("group/get_group_presets?include_all=on").await?;
            Ok::<_, String>((host, rows))
        });
    }
    let mut listed = false;
    let mut presets = BTreeMap::new();
    while let Some(result) = reads.join_next().await {
        let Ok(Ok((host, serde_json::Value::Array(rows)))) = result else { continue };
        listed = true;
        for row in rows {
            let Some(id) = row["preset_id"].as_str().and_then(|v| v.parse::<uuid::Uuid>().ok()) else { continue };
            let Some(devices) = row["devices"].as_array() else { continue };
            let priority = match row["state"].as_str() {
                Some("Active") => 0, Some("Inactive") => 1, Some("Disabled") => 2, _ => continue,
            };
            let rank = (priority, host);
            if presets.get(&id).is_some_and(|(existing, _)| *existing <= rank) { continue; }
            let members = devices.iter().filter_map(|d| d["pid"].as_i64().or_else(|| d["pid"].as_str()?.parse().ok())).collect();
            ctl.preset_hosts.insert(id, (host, members));
            presets.insert(id, (rank, row));
        }
    }
    if !listed { return Err("Raumpresets sind auf diesem HEOS-System derzeit nicht verfügbar.".into()); }
    Ok(presets.into_values().map(|(_, row)| row).collect())
}

#[tauri::command]
pub(crate) async fn heos_apply_preset(
    app: AppHandle,
    state: State<'_, Heos>,
    preset: uuid::Uuid,
) -> Result<Rooms, String> {
    let mut ctl = state.0.lock().await;
    let (host, mut expected) = ctl.preset_hosts.get(&preset).cloned().ok_or("Bitte die Raumpresets aktualisieren.")?;
    expected.sort_unstable();
    let mut client = connect(host).await?;
    let reply = client.reply(&format!("group/apply_group_preset?preset_id={preset}")).await?;
    let message = reply["heos"]["message"].as_str().unwrap_or_default();
    let field = |key| message.split('&').filter_map(|s| s.split_once('='))
        .find(|(k, _)| *k == key).and_then(|(_, v)| v.parse::<i64>().ok());
    let gid = field("gid");
    let leader = field("leader");
    // HEOS chooses the leader. Wait for its topology before routing the current record.
    for _ in 0..40 {
        let (players, groups) = client.rooms().await?;
        let target = groups.iter().find(|g| {
            gid.is_none_or(|id| g.gid == id) && leader.is_none_or(|pid| g.leader() == pid)
                && membership(&groups, g.leader()) == expected
        }).map(Group::leader).or_else(|| match expected.as_slice() {
            [pid] if players.iter().any(|r| r.pid == *pid)
                && !groups.iter().any(|g| g.players.iter().any(|p| p.pid == *pid)) => Some(*pid),
            _ => None,
        });
        if let Some(pid) = target {
            if ctl.session.as_ref().is_none_or(|s| s.pid != pid) {
                route(&app, &mut ctl, &mut client, pid).await?;
                ctl.stop_on_disconnect = false;
            }
            return Ok(ctl.rooms(players, groups));
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    Err("HEOS hat den Gruppenwechsel noch nicht bestätigt. Bitte die Räume aktualisieren.".into())
}

async fn configure_group(
    client: &mut Client,
    members: &[i64],
    mut previous: Vec<i64>,
) -> Result<(Vec<Room>, Vec<Group>), String> {
    let (rooms, groups) = client.rooms().await?;
    let leader = *members.first().ok_or("Select a main room.")?;
    previous.sort_unstable();
    if membership(&groups, leader) != previous {
        return Err("This group changed. Refresh the rooms and try again.".into());
    }
    let selected: HashSet<_> = members.iter().copied().collect();
    if selected.len() != members.len()
        || members.iter().any(|id| !rooms.iter().any(|r| r.pid == *id))
    {
        return Err("One of the selected rooms is no longer available.".into());
    }
    if groups
        .iter()
        .any(|g| g.leader() != leader && g.players.iter().any(|r| selected.contains(&r.pid)))
    {
        return Err("A selected room belongs to another group. Refresh the room list.".into());
    }
    let ids = members
        .iter()
        .map(i64::to_string)
        .collect::<Vec<_>>()
        .join(",");
    client
        .command(&format!("group/set_group?pid={ids}"))
        .await?;
    let mut expected = members.to_vec();
    if expected.len() == 1 {
        expected.clear();
    }
    expected.sort_unstable();
    for _ in 0..12 {
        let (rooms, groups) = client.rooms().await?;
        if membership(&groups, leader) == expected {
            return Ok((rooms, groups));
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Err("HEOS has not yet confirmed the group change. Refresh to see the current rooms.".into())
}
