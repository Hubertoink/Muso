use super::*;

// Keep even declined examples for inspection, outside the user's published paintings.
pub(super) fn save_trial_plan(dir: &Path, plan: &ScenePlan) -> Result<(), String> {
    if dir.join("started").is_file() {
        std::fs::write(dir.join("plan.json"), serde_json::to_vec_pretty(plan).map_err(crate::err)?).map_err(crate::err)?;
    }
    Ok(())
}

pub(super) fn save_trial_scene(dir: &Path, n: usize, img: &DynamicImage, review: &ImageReview, prompt: &str) -> Result<(), String> {
    if dir.join("started").is_file() {
        crate::scanner::save_jpeg(img, img.width(), &dir.join(format!("scene-{n}.jpg"))).map_err(crate::err)?;
        std::fs::write(dir.join(format!("scene-{n}.json")), serde_json::to_vec_pretty(
            &json!({"review":review,"accepted":review.score(true)>0,"prompt":prompt})).map_err(crate::err)?).map_err(crate::err)?;
    }
    Ok(())
}

// Two separate, opt-in stages. Keep the library read-only and never rerun a paid series on retry.
#[test]
#[ignore = "paid cover trial, one MUSO_TRIAL_ALBUM at a time"]
fn live_cover_trial() -> Result<(), String> {
    let id = std::env::var("MUSO_TRIAL_ALBUM").map_err(crate::err)?;
    let stage = std::env::var("MUSO_TRIAL_STAGE").map_err(crate::err)?;
    let data = std::path::PathBuf::from(std::env::var("APPDATA").unwrap()).join("app.muso.player");
    let db = rusqlite::Connection::open_with_flags(data.join("muso.db"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(crate::err)?;
    crate::db::attach_album_view(&db).map_err(crate::err)?;
    if crate::db::get_setting(&db, "ai_enabled").map_err(crate::err)?.as_deref() == Some("0") {
        return Err(crate::ai::DISABLED.into());
    }
    let key = crate::configured_key(&db)?.ok_or("Missing API key")?;
    let album = crate::db::album(&db, &id).map_err(crate::err)?.ok_or("Unknown album")?;
    let tracks = crate::db::tracks(&db, &id).map_err(crate::err)?;
    let book = crate::genres::Book::load(&db).map_err(crate::err)?;
    let genre = crate::genres::Library::load(&db).map_err(crate::err)?.assigned(&book, &id);
    let parent_genre = genre.as_ref().and_then(|a| a.genre.as_ref())
        .and_then(|name| book.genres.iter().find(|g| g.name.eq_ignore_ascii_case(name)))
        .and_then(|g| g.parent.clone());
    let mut context = AlbumContext { genre, parent_genre,
        article: crate::db::note(&db, &id).map_err(crate::err)?, ..Default::default() };
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("../output/Cover-Trial").join(&id);
    std::fs::create_dir_all(&out).map_err(crate::err)?;
    let cover = album.cover_file.clone().unwrap_or_else(|| format!("{id}.jpg"));
    let art = data.join("art").join(&cover);
    let preview = image::open(&art).map_err(crate::err)?.thumbnail(640, 640);
    let brief = out.join("research.txt");
    if stage == "research" {
        if brief.exists() { return Ok(()); }
        std::fs::copy(&art, out.join("cover.jpg")).map_err(crate::err)?;
        context.research = tauri::async_runtime::block_on(research_album(&key, &album, &tracks, &context))?;
        return std::fs::write(brief, &context.research).map_err(crate::err);
    }
    if stage != "paint" { return Err("Choose research or paint.".into()); }
    context.research = std::fs::read_to_string(brief).map_err(crate::err)?;
    let refs = VisualInputs { cover: Some(image_part(&preview)?),
        style_history: crate::style_history::StyleHistory::load(&db).map_err(crate::err)?, ..Default::default() };
    let evidence = album_evidence(&album, &tracks, &context);
    let api = AtmosphereApi {
        client: reqwest::Client::builder().timeout(Duration::from_secs(300)).build().map_err(crate::err)?,
        key: &key, base: API, images: serde_json::from_value(json!({"influence":"cover"})).map_err(crate::err)?,
    };
    std::fs::File::create_new(out.join("started")).map_err(crate::err)?;
    tauri::async_runtime::block_on(generate_set(&api, &album.title, &evidence, &refs, &out, None, 3,
        false, PersonaChoice::MatchMusic, |step, msg, _| eprintln!("[{step}] {msg}"),
        |files, style, _, prompt, review| {
            if !review.allowed { return Ok(()); }
            std::fs::write(out.join(format!("accepted-{}.txt", files.len())), format!("{style}\n{prompt}")).map_err(crate::err)
        }))?;
    Ok(())
}

#[test]
#[ignore = "live OpenAI run"]
fn live_three_albums() {
    let data = std::path::PathBuf::from(std::env::var("APPDATA").unwrap()).join("app.muso.player");
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../output/Harness-Test/Neu-Harness");
    std::fs::create_dir_all(&out).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    std::fs::copy(data.join("muso.db"), tmp.path().join("muso.db")).unwrap();
    for side in ["muso.db-wal", "muso.db-shm"] {
        let _ = std::fs::copy(data.join(side), tmp.path().join(side));
    }
    let conn = crate::db::open(&tmp.path().join("muso.db")).unwrap();
    let key = crate::db::get_setting(&conn, "openai_key").unwrap().unwrap();
    let ids: Vec<String> = std::env::var("MUSO_LIVE_IDS").unwrap().split(',').map(str::to_owned).collect();
    for id in ids {
        let album = crate::db::album(&conn, &id).unwrap().unwrap();
        let tracks = crate::db::tracks(&conn, &id).unwrap();
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("art")).unwrap();
        let cover = album.cover_file.clone().unwrap_or_else(|| format!("{id}.jpg"));
        let _ = std::fs::copy(data.join("art").join(&cover), dir.path().join("art").join(&cover));
        let refs = crate::visual_context::References::load(&conn, &album).unwrap();
        let result = tauri::async_runtime::block_on(async {
            let mut context = AlbumContext::default();
            context.research = research_album(&key, &album, &tracks, &context).await?;
            std::fs::write(out.join(format!("{id}-research.txt")), &context.research).unwrap();
            let mut log = String::new();
            let files = generate(&key, &album, &tracks, dir.path(), &context, refs, None, 3, false, PersonaChoice::Off, ImageSettings::default(),
                |step, msg, _| eprintln!("[{}] {step} {msg}", album.title),
                |files, name, _, prompt, _| { log += &format!("== {} · {name}\n{prompt}\n\n", files.len()); Ok(()) }).await?;
            std::fs::write(out.join(format!("{id}-prompts.txt")), &log).unwrap();
            for (i, f) in files.iter().enumerate() {
                std::fs::copy(dir.path().join(f), out.join(format!("{id}-{}.jpg", i + 1))).unwrap();
            }
            Ok::<_, String>(files.len())
        });
        result.unwrap_or_else(|error| panic!("{}: {error}", album.title));
    }
}

#[test]
#[ignore = "live planning and scene review from cached research; set MUSO_LIVE_IDS"]
fn live_music_matched_plans() {
    let ids = std::env::var("MUSO_LIVE_IDS").unwrap();
    let data = std::path::PathBuf::from(std::env::var("APPDATA").unwrap()).join("app.muso.player");
    let tmp = tempfile::tempdir().unwrap();
    let snapshot = tmp.path().join("library.db");
    let source = rusqlite::Connection::open_with_flags(data.join("muso.db"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    source.execute("VACUUM INTO ?1", [snapshot.to_str().unwrap()]).unwrap();
    let db = crate::db::open(&snapshot).unwrap();
    let key = crate::openai_key(&db).unwrap().unwrap();
    let api = AtmosphereApi {
        client: reqwest::Client::builder().timeout(Duration::from_secs(300)).build().unwrap(),
        key: &key, base: API, images: ImageSettings::default(),
    };
    let book = crate::genres::Book::load(&db).unwrap();
    let library = crate::genres::Library::load(&db).unwrap();
    for id in ids.split(',') {
        let album = crate::db::album(&db, id).unwrap().unwrap();
        let tracks = crate::db::tracks(&db, id).unwrap();
        let genre = library.assigned(&book, id);
        let parent_genre = genre.as_ref().and_then(|a| a.genre.as_deref())
            .and_then(|name| book.genres.iter().find(|g| g.name.eq_ignore_ascii_case(name)))
            .and_then(|g| g.parent.clone());
        let context = AlbumContext { genre, parent_genre, article: crate::db::note(&db, id).unwrap(),
            research: crate::db::research(&db, id).unwrap().unwrap_or_default() };
        let evidence = album_evidence(&album, &tracks, &context);
        let refs = crate::visual_context::References::load(&db, &album).unwrap().content(&data);
        let (plan, _) = tauri::async_runtime::block_on(prepare_series(
            &api, &evidence, &refs, None, 3, PersonaChoice::MatchMusic, &prompt_names(&evidence),
            |_, message| eprintln!("{} · {message}", album.title),
        )).unwrap();
        println!("{} · {}\n{}\n{}", album.artist, album.title, plan.style_name, serde_json::to_string_pretty(&plan).unwrap());
    }
}
