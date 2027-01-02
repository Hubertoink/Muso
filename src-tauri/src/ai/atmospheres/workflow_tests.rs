use super::*;
use std::io::{BufRead, BufReader, Cursor, Read, Write};
use std::net::{TcpListener, TcpStream};

// Exercise the real request bodies, pixel decoding, review and publish path without API billing.
fn read_request(stream: &TcpStream) -> Option<Value> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    if reader.read_line(&mut line).unwrap() == 0 {
        return None;
    }
    let path = line.split_whitespace().nth(1).unwrap().to_owned();
    let mut size = None;
    loop {
        line.clear();
        reader.read_line(&mut line).unwrap();
        if line == "\r\n" {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("content-length") {
                size = Some(value.trim().parse::<usize>().unwrap());
            }
        }
    }
    let mut bytes = vec![0; size.unwrap()];
    reader.read_exact(&mut bytes).unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    if path.starts_with("/images/") {
        assert_eq!(path, if body.get("images").is_some() { "/images/edits" } else { "/images/generations" });
    }
    Some(body)
}

#[test]
fn genre_sleeves_request_abstract_art_and_save_a_monochrome_print() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let body = read_request(&stream).unwrap();
        assert_eq!(body["size"], "1024x1024");
        assert_eq!(body["n"], 1);
        let prompt = body["prompt"].as_str().unwrap();
        for text in ["nonfigurative", "No people", "Dub Techno", "Electronic"] { assert!(prompt.contains(text)); }
        let mut color = Cursor::new(Vec::new());
        image::RgbImage::from_pixel(32, 48, image::Rgb([123, 65, 20])).write_to(&mut color, image::ImageFormat::Png).unwrap();
        let encoded = base64::engine::general_purpose::STANDARD.encode(color.into_inner());
        let reply = json!({"data":[{"b64_json":encoded}]}).to_string();
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).unwrap();
    });
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let genre = crate::genres::Genre { name: "Dub Techno".into(), parent: Some("Electronic".into()) };
    let bytes = tauri::async_runtime::block_on(genre_print_at(&client, "test", &base, &genre)).unwrap();
    let image = image::load_from_memory_with_format(&bytes, image::ImageFormat::Jpeg).unwrap();
    assert_eq!((image.width(), image.height()), (512, 512));
    assert_eq!(image.color(), image::ColorType::L8);
    server.join().unwrap();
}

/// Each verdict is (near_duplicate, grounded, craft_ok). An empty `expected` means the set must fail.
fn run_case(with_cover: bool, allow_repaint: bool, verdicts: &[(bool, bool, bool)], expected_paints: usize, expected: &[&str]) {
    run_styled_case(with_cover, allow_repaint, verdicts, expected_paints, expected, None, PersonaChoice::Off, ImageSettings::default());
}

fn run_styled_case(with_cover: bool, allow_repaint: bool, verdicts: &[(bool, bool, bool)], expected_paints: usize, expected: &[&str], style: Option<Preset>, persona: PersonaChoice, images: ImageSettings) {
    run_artwork_case(with_cover, allow_repaint, verdicts, expected_paints, expected, style, persona, images, false);
}

// The street fixture isolates photographic and spatial failures from the
// existing duplicate, grounding and craft verdicts.
fn run_artwork_case(with_cover: bool, allow_repaint: bool, verdicts: &[(bool, bool, bool)], expected_paints: usize, expected: &[&str], style: Option<Preset>, persona: PersonaChoice, images: ImageSettings, street: bool) {
    let subject = if street { "A broad street below a pale sky, with small pedestrians" } else { "A framed close portrait with swept-back hair surrounded by oranges and dark leaves" };
    let artbook = with_cover && matches!(images.influence, Influence::Cover | Influence::Inspired);
    let photo = style.map_or(street, |p| matches!(p.key, "urbanphoto" | "landscapephoto"));
    let pause_persona = with_cover && images.influence == Influence::Cover;
    let direct = pause_persona && style.is_none();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let base = format!("http://{addr}");
    let mut reviews = verdicts.to_vec().into_iter();
    let (requested, saved, api_size) = match images.resolution {
        Resolution::FullHd => ((1920, 1088), (1920, 1080), "1920x1088"),
        Resolution::UltraHd => ((3840, 2160), (3840, 2160), "3840x2160"),
    };
    let server = std::thread::spawn(move || {
        let mut jpeg = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(requested.0, requested.1).write_to(&mut jpeg, image::ImageFormat::Jpeg).unwrap();
        let encoded = base64::engine::general_purpose::STANDARD.encode(jpeg.into_inner());
        let mut steps = Vec::new();
        let mut qualities = Vec::new();
        loop {
            let (mut stream, _) = listener.accept().unwrap();
            let Some(body) = read_request(&stream) else { break };
            let stage =
                body.pointer("/response_format/json_schema/name").and_then(Value::as_str).unwrap_or("paint");
            steps.push(stage.to_owned());
            let model = match images.model {
                ImageModel::Flare => "gpt-image-2.6-flare",
                ImageModel::Sunburst => "gpt-image-2.6-sunburst",
            };
            assert_eq!(body["model"], if stage == "paint" { model } else { "gpt-6.2-sol" });
            let parts = &body["messages"][1]["content"];
            let expected_artist = match persona {
                _ if pause_persona => None,
                PersonaChoice::Assigned(artist) => Some(artist),
                PersonaChoice::MatchMusic if stage != "album_scenes" => Some(personas::by_name("Mangaka").unwrap()),
                _ => None,
            };
            if let Some(artist) = expected_artist {
                let brief = if stage == "album_scenes" { artist.planning_brief(style.is_some()) } else { artist.commission() };
                let request = match stage {
                    "paint" => &body["prompt"],
                    "image_review" => &parts[0]["text"],
                    _ => &parts[1]["text"],
                };
                assert!(request.as_str().unwrap().contains(&brief), "Artist commission missing at {stage}");
            }
            let response = match stage {
                "album_scenes" => {
                    let sends_cover = with_cover && (style.is_none() || images.influence != Influence::Research);
                    assert_eq!(parts.as_array().unwrap().iter().any(|v| v["type"] == "image_url"), sends_cover);
                    assert!(parts[0]["text"].as_str().unwrap().contains("Die zwei Achsen"));
                    assert!(!parts[0]["text"].as_str().unwrap().contains("## Anwendung an den drei Pilotplatten"));
                    let input: Value = serde_json::from_str(parts[1]["text"].as_str().unwrap()).unwrap();
                    assert_eq!(input["visual_direction"], images.influence.direction(sends_cover.then_some(&Value::Null)));
                    if street {
                        assert_eq!(input["preferred_sources"], json!(["A2"]));
                    }
                    let history = input.pointer("/medium/technique_history");
                    assert_eq!(input.get("artist_commission").is_some(), !pause_persona && matches!(persona, PersonaChoice::Assigned(_)));
                    let matching = !pause_persona && matches!(persona, PersonaChoice::MatchMusic);
                    assert_eq!(input.get("artist_roster").is_some(), matching);
                    let field = body.pointer("/response_format/json_schema/schema/properties/artist_persona");
                    assert_eq!(field.is_some(), matching);
                    if matching {
                        let names = input["artist_roster"].as_array().unwrap().iter().map(|p| &p["name"]).collect::<Vec<_>>();
                        assert_eq!(field.unwrap()["enum"], json!(names));
                        assert!(names.contains(&&json!("Mangaka")));
                    }
                    if let Some(p) = style {
                        assert_eq!(input["medium"]["supplied"]["surface"], p.surface);
                        assert!(history.is_none());
                    } else if direct {
                        assert_eq!(input["medium"], json!({"source":"original artwork"}));
                        assert!(body.pointer("/response_format/json_schema/schema/properties/cover_language").is_some());
                    } else {
                        assert_eq!(input["medium"]["catalogue"].as_array().unwrap().len(), 22);
                        assert!(input["medium"]["catalogue"][0]["surface"].is_string());
                        let history = history.unwrap();
                        assert_eq!(history["recent_choices_newest_first"][0]["style_name"], "Pigment Monotype");
                        assert_eq!(history["frequent_techniques"][0], json!({"technique":"monotype","series":2}));
                    }
                    let mut plan = json!({"album_mood":"Tense","album_portrait":"Alternating marks","style_features":"Crisp lines and matte shadows",
                        "style_reason":"Documented printing","style_name":"Monotype","technique":"monotype","style_direction":"Layered ink",
                        "scenes":[tests::fixture_scene("First scene"),tests::fixture_scene("Second scene"),tests::fixture_scene("Third scene")]});
                    if matching { plan["artist_persona"] = json!("Mangaka"); }
                    assert_eq!(body.pointer("/response_format/json_schema/schema/properties/cover_subject").is_some(), artbook);
                    assert_eq!(body.pointer("/response_format/json_schema/schema/properties/scenes/items/properties/variation").is_some(), artbook);
                    if artbook {
                        assert!(body["messages"][0]["content"].as_str().unwrap().contains(PLAN_ARTBOOK));
                        plan["cover_subject"] = json!(subject);
                        plan["artwork"] = json!({"photograph":street,"people":if street {"incidental"} else {"principal"}});
                        for (i, focus) in ["The same sitter in profile", "A cluster of fruit", "A distant grove"].iter().enumerate() {
                            plan["scenes"][i]["variation"] = json!({
                                "focus":focus,"main_subject":i == 0,
                                "changes":[{"axis":"viewpoint","direction":(["Low angle","Overhead","Eye level"][i])},
                                    {"axis":"placement","direction":"Offset to the right"},
                                    {"axis":"depth","direction":"Leaves overlap the foreground"}]
                            });
                        }
                    }
                    if direct {
                        plan["cover_language"] = json!({"process":"Dry ink","light_and_colour":"Strong light",
                            "composition":"Opposing diagonals","visual_world":"Period dress"});
                    }
                    if street {
                        plan["technique"] = json!("photography");
                        plan["style_direction"] = json!("Overcast street photograph");
                        plan["cover_language"] = json!({"process":"Natural exposure","light_and_colour":"Overcast daylight",
                            "composition":"Large sky","visual_world":"Urban street"});
                        for s in plan["scenes"].as_array_mut().unwrap() {
                            s["variation"]["focus"] = json!("Buildings at the corner");
                            s["variation"]["changes"][2]["direction"] = json!("Foreground pavement and distant windows");
                        }
                        plan["scenes"][1]["variation"]["focus"] = json!("A hand gripping a latch");
                    }
                    plan
                }
                "scene_review" => {
                    assert_eq!(parts.as_array().unwrap().iter().any(|p| p["type"] == "image_url"), with_cover);
                    let input: Value = serde_json::from_str(parts[1]["text"].as_str().unwrap()).unwrap();
                    assert_eq!(input["surface"], style.map_or(CUSTOM_SURFACE, |p| p.surface));
                    assert_eq!(input["draft"]["cover_subject"].as_str(), artbook.then_some(subject));
                    assert_eq!(input["visual_direction"], images.influence.direction(with_cover.then_some(&Value::Null)));
                    let edits = [3, 1, 2].map(|i| {
                        let mut edit = json!({"scene_number":i,"visible_detail":"Spacing between marks",
                        "restaged_interaction":street && i == 3,
                        "emotional_reading":"The narrowing gap builds tension.","visual_prompt":format!("Scene {i}")});
                        if artbook { edit["confirmed_changes"] = json!(["viewpoint","placement","depth"]); }
                        edit
                    });
                    json!({"scenes":edits})
                }
                "paint" => {
                    assert_eq!(body["size"], api_size);
                    let prompt = body["prompt"].as_str().unwrap();
                    assert!(!prompt.contains(subject));
                    assert_eq!(prompt.contains(PHOTOGRAPH), photo);
                    let simplified = street && (prompt.contains("Render only scene 3 ") ||
                        (prompt.contains("Render only scene 2 ") && body["quality"] == "high"));
                    if street {
                        assert!(prompt.contains(INCIDENTAL));
                        if simplified {
                            assert!(!prompt.contains("gripping a latch") && !prompt.contains("narrow doorway"));
                        }
                        if body["quality"] == "high" {
                            assert!(prompt.contains(if simplified { "Omit the failed physical interaction" } else { "Reshoot with natural lens" }));
                        }
                    } else if artbook {
                        assert!(prompt.contains("Leaves overlap the foreground"));
                        if !direct && body["quality"] == "high" {
                            assert!(prompt.contains("Recompose from a blank frame"));
                        }
                        if prompt.contains("Render only scene 2 ") {
                            assert!(prompt.contains("A cluster of fruit") && prompt.contains("Overhead"));
                            assert!(!prompt.contains("same person's likeness") && !prompt.contains("same sitter"));
                        }
                    }
                    assert!(!prompt.contains("Any people remain anonymous"));
                    if direct {
                        assert_eq!(prompt.contains("same person's likeness"), !street && prompt.contains("Render only scene 1 "));
                        let cover = image_part(&DynamicImage::new_rgb8(32, 32)).unwrap();
                        assert_eq!(body["images"], json!([{"image_url":cover["image_url"]["url"]}]));
                        assert!(!prompt.contains("Opposing diagonals") && prompt.contains(if street { "Urban street" } else { "Period dress" }));
                        assert!(!prompt.contains("Series descriptions") && !prompt.contains("data:image"));
                    } else {
                        assert!(body.get("images").is_none());
                        assert_eq!(prompt.contains("Series descriptions"), !artbook);
                        if !artbook {
                            for i in 1..=3 { assert!(prompt.contains(&format!("\n{i}. "))); }
                        }
                    }
                    if pause_persona { assert!(!prompt.contains("commissioned for")); }
                    assert!(prompt.contains("Render only scene "));
                    if !simplified {
                        assert!(prompt.contains("Composition: Two figures stand shoulder to shoulder inside a narrow doorway."));
                        assert!(prompt.contains("Emotional reading: The narrowing gap builds tension."));
                        assert!(prompt.contains("Essential visible detail: Spacing between marks"));
                    }
                    assert!(prompt.contains("Required visual features: Crisp lines and matte shadows"));
                    assert!(prompt.contains("Mood: restrained. Light: low side light. Palette: ochre, slate."));
                    assert!(prompt.contains(style.map_or(CUSTOM_SURFACE, |p| p.surface)));
                    assert!(prompt.contains(style.map_or(if street { "Overcast street photograph" } else { "Layered ink" }, |p| p.look)));
                    qualities.push(body["quality"].as_str().unwrap().to_owned());
                    json!({"data":[{"b64_json":encoded}]})
                }
                "image_review" => {
                    let parts = parts.as_array().unwrap();
                    assert_eq!(
                        parts.iter().filter(|p| p["type"] == "image_url").count(),
                        1 + usize::from(with_cover)
                    );
                    assert!(parts[parts.len() - 2]["text"].as_str().unwrap().starts_with("B · NEW RENDER"));
                    let input: Value = serde_json::from_str(parts[0]["text"].as_str().unwrap()).unwrap();
                    assert_eq!(input["surface"], style.map_or(CUSTOM_SURFACE, |p| p.surface));
                    assert_eq!(input["visual_direction"], images.influence.direction(with_cover.then_some(&Value::Null)));
                    assert_eq!(input["visible_detail"], if street && qualities.len() == 4 { "Revised scene" } else { "Spacing between marks" });
                    assert_eq!(body.pointer("/response_format/json_schema/schema/properties/photographic_match").is_some(), photo);
                    assert!(body.pointer("/response_format/json_schema/schema/properties/physically_coherent").is_some());
                    assert_eq!(input["anchor"], "credits");
                    assert_eq!(input["cited_sources"], json!([]));
                    assert_eq!(input["target"] == "Revised scene", qualities.last().unwrap() == "high");
                    if input["target"] == "Scene 1" {
                        assert_eq!(input["previous_scenes"], json!([]));
                    }
                    if images.influence == Influence::Cover && input["target"] == "Scene 3" {
                        assert_eq!(input["previous_scenes"], json!(["Foreground silhouette", "Foreground silhouette"]));
                    }
                    let (duplicate, grounded, craft) = reviews.next().expect("review budget exceeded");
                    assert_eq!(body.pointer("/response_format/json_schema/schema/properties/cover_subject_matches").is_some(), artbook);
                    assert_eq!(body.pointer("/response_format/json_schema/schema/properties/visible_changes").is_some(), artbook);
                    if artbook {
                        if input["target"] == "Scene 2" {
                            let brief: Value = serde_json::from_str(parts[1]["text"].as_str().unwrap()).unwrap();
                            assert_eq!(brief["variation"]["main_subject"], false);
                        }
                        assert!(parts.iter().any(|part| part["text"].as_str().is_some_and(|s| s.contains(subject))));
                    }
                    assert_eq!(body.pointer("/response_format/json_schema/schema/properties/cover_staging_matches").is_some(), direct);
                    let mut review = json!({"physically_coherent":!street || input["target"] != "Scene 2",
                        "physical_evidence":"Hand on opposite side of glass","near_duplicate":duplicate && !artbook,"grounded":grounded,"mood_matches":true,"craft_ok":craft,"explicit_violation":!craft,
                        "new_subject":"Foreground silhouette","style_matches":true,"style_evidence":"Matte shadows",
                        "visible_musical_detail":"Spacing","repeats_scene":false,
                        "reason":"Visual audit","replacement":"Revised scene"});
                    if street && input["target"] == "Scene 1" {
                        review["style_evidence"] = json!("Brush strokes on the buildings");
                    }
                    if photo {
                        review["photographic_match"] = json!(!street || input["target"] != "Scene 1");
                    }
                    if artbook {
                        review["cover_subject_matches"] = json!(true);
                        // Too few real changes must trigger a repaint even when the
                        // model did not flag the result as a duplicate.
                        review["visible_changes"] = if duplicate && !direct {
                            json!(["viewpoint","depth"])
                        } else { json!(["viewpoint","placement","depth"]) };
                    }
                    if direct {
                        review["cover_process_matches"] = json!(true);
                        review["cover_staging_matches"] = json!(!duplicate);
                    }
                    review
                }
                _ => panic!("Unexpected stage {stage}"),
            };
            let reply = if stage == "paint" {
                response
            } else {
                json!({"choices":[{"message":{"content":response.to_string()}}]})
            }
            .to_string();
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                reply.len()
            )
            .unwrap();
        }
        assert!(reviews.next().is_none());
        (steps, qualities)
    });
    let temp = tempfile::tempdir().unwrap();
    let api = AtmosphereApi {
        client: reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(10)).build().unwrap(),
        key: "test",
        base: &base,
        images,
    };
    let mut refs = VisualInputs::default();
    let db = crate::db::open(&temp.path().join("library.db")).unwrap();
    for name in ["Tonal Monotype", "Pigment Monotype"] {
        crate::style_history::record(&db, name, name, None, false).unwrap();
    }
    refs.style_history = crate::style_history::StyleHistory::load(&db).unwrap();
    if with_cover {
        refs.cover = Some(image_part(&DynamicImage::new_rgb8(32, 32)).unwrap());
    }
    let mut prompts = Vec::new();
    let mut saved_reviews = Vec::new();
    let mut evidence = json!({"tracks":["a","b","c"]});
    if street {
        // A release can have research without a useful musical description.
        evidence["research"] = json!({"anchors":[
            {"id":"A1","kind":"era","claim":"Independent release"},
            {"id":"A2","kind":"production","claim":"Produced by the group"},
            {"id":"A3","kind":"reception","claim":"Reviewed on release"}
        ]});
    }
    let result = tauri::async_runtime::block_on(generate_set(
        &api,
        "Test",
        &evidence,
        &refs,
        temp.path(),
        style,
        3,
        allow_repaint,
        persona,
        |_, message, rendering| {
            assert_eq!(rendering, matches!(message, "Generating image" | "Refining image"));
        },
        |files, medium, technique, prompt, review| {
            assert_eq!(technique, if street { "photography" } else { "monotype" });
            assert_eq!(medium, style.map_or("Monotype", |p| p.label));
            assert_eq!(files.len(), saved_reviews.len() + 1);
            assert_eq!(review.reason.is_some(), !review.allowed);
            saved_reviews.push(review.clone());
            assert_eq!(image::image_dimensions(temp.path().join(files.last().unwrap())).unwrap(), saved);
            if review.allowed { prompts.push(prompt.to_owned()); }
            Ok(())
        },
    ));
    drop(TcpStream::connect(addr).unwrap());
    let (stages, qualities) = server.join().unwrap();
    assert_eq!(qualities.len(), expected_paints);
    // Only repaints after a failed review use the more expensive quality.
    assert_eq!(qualities.iter().filter(|q| q.as_str() == "high").count(), expected_paints - 3);
    assert_eq!(stages[0..2], ["album_scenes", "scene_review"]);
    assert_eq!(result.unwrap().len(), expected_paints);
    assert_eq!(temp.path().join("atmos").read_dir().unwrap().count(), expected_paints);
    assert_eq!(saved_reviews.iter().filter(|r| r.repaint).count(), expected_paints - 3);
    if street {
        assert_eq!(saved_reviews[0].reason.as_deref(), Some("Brush strokes on the buildings"));
        assert_eq!(saved_reviews[2].reason.as_deref(), Some("Hand on opposite side of glass"));
    }
    assert_eq!(prompts.len(), expected.len());
    for (prompt, scene) in prompts.iter().zip(expected) {
        assert!(prompt.split("Keep the other scenes out of this frame. ").nth(1).unwrap().starts_with(scene), "{prompt} should contain {scene}");
    }
}

#[test]
fn every_painting_is_reviewed_and_repainted_at_most_once() {
    let ok = (false, true, true);
    // Two rejected scenes are still saved even when only the last one enters playback.
    run_case(false, false, &[(false, false, true), (false, false, true), ok], 3, &["Scene 3"]);
    run_case(false, false, &[(false, false, true), ok, ok], 3, &["Scene 2", "Scene 3"]);
    // A cover restaging is replaced by the revised scene.
    run_case(true, true, &[(true, true, true), ok, ok, ok], 4, &["Revised scene", "Scene 2", "Scene 3"]);
    // Both ungrounded versions are skipped; a later scene is repaired.
    run_case(false, true, &[(false, false, true), (false, false, true), ok, (false, true, false), ok], 5,
        &["Scene 2", "Revised scene"]);
    run_case(false, true, &[ok, ok, ok], 3, &["Scene 1", "Scene 2", "Scene 3"]);
}

#[test]
fn restagings_of_the_cover_are_retained_but_never_play_automatically() {
    let copy = (true, true, true);
    run_case(true, true, &[copy; 6], 6, &[]);
    run_case(false, true, &[(false, true, false); 6], 6, &[]);
}

#[test]
fn full_hd_crop_preserves_the_entire_width_and_centres_vertically() {
    use image::{GenericImage, GenericImageView, Rgba};
    let mut original = DynamicImage::new_rgb8(1920, 1088);
    original.put_pixel(0, 4, Rgba([12, 34, 56, 255]));
    original.put_pixel(1919, 1083, Rgba([56, 34, 12, 255]));
    let result = Resolution::FullHd.finish(original).unwrap();
    assert_eq!(result.dimensions(), (1920, 1080));
    assert_eq!(result.get_pixel(0, 0), Rgba([12, 34, 56, 255]));
    assert_eq!(result.get_pixel(1919, 1079), Rgba([56, 34, 12, 255]));
    assert!(Resolution::FullHd.finish(DynamicImage::new_rgb8(1536, 1024)).is_err());
    assert!(Resolution::UltraHd.finish(result).is_err());
}

#[test]
fn every_render_has_the_full_ordered_series_and_one_target() {
    let scene: Scene = serde_json::from_value(tests::fixture_scene("Ochre strata")).unwrap();
    let look = Look { reference_url: None, photographic: false, people: None, cover_subject: None, medium: "Ink".into(), surface: "Matte", portrait: "Ochre".into() };
    for count in 3..=5 {
        let series: Vec<_> = (1..=count).map(|n| format!("Composition {n}")).collect();
        for index in 0..count {
            let prompt = render_prompt(&series, index, &scene, &look);
            let (outline, instruction) = prompt.split_once("Render only scene ").unwrap();
            let descriptions: Vec<_> = outline.lines().skip(1).filter(|s| !s.is_empty()).collect();
            assert_eq!(descriptions.len(), count);
            for (i, description) in descriptions.iter().enumerate() {
                assert_eq!(*description, format!("{}. {}", i + 1, series[i]));
            }
            assert!(instruction.starts_with(&format!("{} as one widescreen", index + 1)));
        }
    }
}

#[test]
fn manual_style_applies_its_look_and_surface_even_when_the_planner_proposes_another_medium() {
    let artist = resolve_persona(Some("Editorial illustrator"), false).unwrap();
    run_styled_case(true, false, &[(false, true, true); 3], 3, &["Scene 1", "Scene 2", "Scene 3"], preset("landscapephoto"), artist, ImageSettings::default());
}

#[test]
fn street_photo_rejects_painted_surfaces_and_impossible_contact_even_with_good_craft() {
    let images = ImageSettings { influence: Influence::Cover, ..Default::default() };
    run_artwork_case(true, true, &[(false, true, true); 5], 5,
        &["Revised scene", "Revised scene", "Scene 3"], None, PersonaChoice::Off, images, true);
}

#[test]
fn cover_style_repaints_staging_drift_with_the_same_reference_and_no_persona() {
    let ok = (false, true, true);
    let images = serde_json::from_value(json!({"model":"sunburst","resolution":"4k","influence":"cover"})).unwrap();
    run_styled_case(true, true, &[(true, true, true), ok, ok, ok], 4,
        &["Revised scene", "Scene 2", "Scene 3"], None, resolve_persona(Some("music"), false).unwrap(), images);
}

#[test]
fn cover_inspired_keeps_the_artist_through_a_repaint() {
    let ok = (false, true, true);
    let images = ImageSettings { influence: Influence::Inspired, ..Default::default() };
    run_styled_case(true, true, &[(true, true, true), ok, ok, ok], 4,
        &["Revised scene", "Scene 2", "Scene 3"], None, PersonaChoice::MatchMusic, images);
}

#[test]
fn cover_style_overrides_an_explicit_scenographer_only_with_an_artwork() {
    let images = ImageSettings { influence: Influence::Cover, ..Default::default() };
    for with_cover in [true, false] {
        run_styled_case(with_cover, false, &[(false, true, true); 3], 3, &["Scene 1", "Scene 2", "Scene 3"],
            None, resolve_persona(Some("Scenographer"), false).unwrap(), images);
    }
}

#[test]
fn music_matched_artist_uses_the_listeners_preset() {
    run_styled_case(false, false, &[(false, true, true); 3], 3, &["Scene 1", "Scene 2", "Scene 3"],
        preset("urbanphoto"), PersonaChoice::MatchMusic, ImageSettings::default());
}

#[test]
fn cover_influence_keeps_manual_material_and_falls_back_when_art_is_missing() {
    let images = ImageSettings { influence: Influence::Cover, ..Default::default() };
    for (with_cover, style) in [(true, preset("bauhaus")), (false, None)] {
        run_styled_case(with_cover, false, &[(false, true, true); 3], 3, &["Scene 1", "Scene 2", "Scene 3"],
            style, PersonaChoice::MatchMusic, images);
    }
}
