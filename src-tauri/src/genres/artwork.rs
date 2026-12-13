use super::Genre;
use crate::{err, AppState, R};
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use tauri::{http::Response, AppHandle, Emitter, Manager, State};

#[derive(Clone, Serialize)]
pub struct Print {
    id: i64,
    status: String,
}

pub(super) fn names(c: &Connection) -> R<HashSet<String>> {
    let mut query = c.prepare("SELECT name FROM genres").map_err(err)?;
    let rows = query.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
    rows.map(|row| row.map(|name| name.to_lowercase())).collect::<rusqlite::Result<_>>().map_err(err)
}

pub(super) fn record_changes(
    c: &Connection,
    mut known: HashSet<String>,
    renames: &BTreeMap<String, String>,
    has_key: bool,
) -> R<bool> {
    let mut moved = Vec::new();
    for (old, new) in renames {
        if !known.remove(&old.to_lowercase()) {
            continue;
        }
        // Stage the old key as a BLOB, distinct from every text name, so swaps and
        // chained renames preserve their respective prints in the same transaction.
        let id: Option<i64> = c
            .query_row(
                "UPDATE genre_artwork SET name=CAST(name AS BLOB)
            WHERE name=?1 RETURNING id",
                [old],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        moved.push((id, new));
    }
    for (id, new) in moved {
        known.insert(new.to_lowercase());
        if let Some(id) = id {
            c.execute("UPDATE OR IGNORE genre_artwork SET name=?2 WHERE id=?1", (id, new)).map_err(err)?;
        }
    }
    c.execute("DELETE FROM genre_artwork WHERE typeof(name)='blob' OR name NOT IN (SELECT name FROM genres)", []).map_err(err)?;
    if !has_key {
        return Ok(false);
    }
    let mut query = c.prepare("SELECT name FROM genres ORDER BY pos").map_err(err)?;
    let rows = query.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
    let mut queued = false;
    for name in rows {
        let name = name.map_err(err)?;
        if !known.contains(&name.to_lowercase()) {
            queued |= c.execute("INSERT OR IGNORE INTO genre_artwork(name) VALUES(?1)", [name]).map_err(err)? > 0;
        }
    }
    Ok(queued)
}

pub(super) fn list(c: &Connection) -> R<BTreeMap<String, Print>> {
    let mut query = c
        .prepare(
            "SELECT name,id,CASE WHEN image IS NOT NULL THEN 'ready'
        WHEN failed=1 THEN 'failed' ELSE 'pending' END FROM genre_artwork",
        )
        .map_err(err)?;
    let rows =
        query.query_map([], |r| Ok((r.get(0)?, Print { id: r.get(1)?, status: r.get(2)? }))).map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}

pub fn serve(app: &AppHandle, token: &str) -> Option<Response<Vec<u8>>> {
    let id = token.parse::<i64>().ok()?;
    let state = app.try_state::<AppState>()?;
    let image = state
        .db
        .lock()
        .ok()?
        .query_row("SELECT image FROM genre_artwork WHERE id=?1 AND image IS NOT NULL", [id], |r| {
            r.get::<_, Vec<u8>>(0)
        })
        .ok()?;
    Response::builder()
        .header("Content-Type", "image/jpeg")
        .header("Cache-Control", "max-age=31536000, immutable")
        .header("Access-Control-Allow-Origin", "*")
        .body(image)
        .ok()
}

pub fn wake(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Err(error) = drain(&app).await {
            eprintln!("Genre illustration: {error}");
        }
    });
}

async fn drain(app: &AppHandle) -> R<()> {
    // One worker per library, including when two Muso processes share the database.
    // The OS releases the lock on exit; unfinished rows are picked up on the next launch.
    static WORKER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _worker = WORKER.lock().await;
    let state = app.state::<AppState>();
    let lock = std::fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(state.data_dir.join("genre-illustrations.lock"))
        .map_err(err)?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => return Ok(()),
        Err(error) => return Err(err(error)),
    }
    loop {
        let (id, genre, key) = {
            let c = state.db.lock().map_err(err)?;
            let next = c
                .query_row(
                    "SELECT a.id,g.name,g.parent FROM genre_artwork a JOIN genres g ON g.name=a.name
                WHERE a.image IS NULL AND a.failed=0 ORDER BY a.id LIMIT 1",
                    [],
                    |r| Ok((r.get::<_, i64>(0)?, Genre { name: r.get(1)?, parent: r.get(2)? })),
                )
                .optional()
                .map_err(err)?;
            let Some((id, genre)) = next else { return Ok(()) };
            let Some(key) = crate::openai_key(&c)? else { return Ok(()) };
            (id, genre, key)
        };
        let result = crate::ai::genre_illustration(&key, &genre).await;
        // Leave an interrupted job pending until the next time AI is enabled.
        if matches!(&result, Err(e) if e == crate::ai::DISABLED) { return Ok(()); }
        let status = if result.is_ok() { "ready" } else { "failed" };
        if let Err(e) = &result {
            eprintln!("Genre illustration for {}: {e}", genre.name);
        }
        let changed = state
            .db
            .lock()
            .map_err(err)?
            .execute(
                "UPDATE genre_artwork SET image=?2, failed=?3 WHERE id=?1 AND image IS NULL",
                rusqlite::params![id, result.ok(), status == "failed"],
            )
            .map_err(err)?;
        if changed > 0 {
            let _ = app.emit("genre-illustration", Print { id, status: status.into() });
        }
    }
}

#[tauri::command]
pub fn retry_genre_illustration(app: AppHandle, state: State<'_, AppState>, id: i64) -> R<()> {
    let c = state.db.lock().map_err(err)?;
    crate::require_openai_key(&c)?;
    c.execute("UPDATE genre_artwork SET failed=0 WHERE id=?1 AND failed=1 AND image IS NULL", [id])
        .map_err(err)?;
    drop(c);
    wake(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_new_genres_with_a_key_get_jobs_and_edits_keep_their_artwork() {
        let c = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let no_renames = BTreeMap::new();
        super::super::append_genre(&c, "Electronic", None).unwrap();
        assert!(!record_changes(&c, HashSet::new(), &no_renames, false).unwrap());
        let before = names(&c).unwrap();
        super::super::append_genre(&c, "Dub Techno", Some("Electronic")).unwrap();
        assert!(record_changes(&c, before.clone(), &no_renames, true).unwrap());
        assert!(!record_changes(&c, before, &no_renames, true).unwrap());
        let prints = list(&c).unwrap();
        assert_eq!(prints.len(), 1);
        let id = prints["Dub Techno"].id;
        assert_eq!(prints["Dub Techno"].status, "pending");
        c.execute("UPDATE genre_artwork SET image=x'FF' WHERE id=?1", [id]).unwrap();
        let before = names(&c).unwrap();
        c.execute("UPDATE genres SET name='Deep Techno' WHERE name='Dub Techno'", []).unwrap();
        let renamed = BTreeMap::from([("Dub Techno".to_string(), "Deep Techno".to_string())]);
        assert!(!record_changes(&c, before, &renamed, true).unwrap());
        assert_eq!(list(&c).unwrap()["Deep Techno"].id, id);
        assert_eq!(list(&c).unwrap()["Deep Techno"].status, "ready");
        let before = names(&c).unwrap();
        c.execute("DELETE FROM genres WHERE name='Deep Techno'", []).unwrap();
        record_changes(&c, before, &no_renames, true).unwrap();
        assert!(list(&c).unwrap().is_empty());
    }
}
