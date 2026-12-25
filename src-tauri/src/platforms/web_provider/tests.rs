use super::*;

#[test]
fn flow_login_recovery_is_scoped_to_google_challenges() {
    let url = |s| Url::parse(s).unwrap();
    assert!(is_flow_challenge(&url("https://accounts.google.com/v3/signin/challenge/dp")));
    for other in [
        "https://accounts.google.com/v3/signin/challenge/pwd",
        "https://accounts.google.com/signin?next=/challenge/dp",
        "https://accounts.google.com.example/challenge/dp",
        "https://flow.google.com/challenge/dp",
        "http://accounts.google.com/challenge/dp",
    ] {
        assert!(!is_flow_challenge(&url(other)));
    }
    let redirect = url("https://accounts.youtube.com/accounts/SetSID");
    assert!(!Site::Flow.allowed(&redirect, None));
    assert!(blocked_login_redirect(Site::Flow, &redirect));
    assert!(!blocked_login_redirect(Site::Doubao, &redirect));
    assert!(!blocked_login_redirect(Site::Flow, &url("https://example.org/")));
}

#[test]
fn platform_boundaries() {
    assert_ne!(Site::Flow.directory(), Site::Doubao.directory());
    assert!(!browser::main_page(
        &Url::parse(Site::Flow.home()).unwrap(),
        None
    ));
    assert!(browser::main_page(
        &Url::parse("http://tauri.localhost/").unwrap(),
        None
    ));
    for site in [Site::Flow, Site::Doubao] {
        assert_ne!(site.label(), "main");
        assert_ne!(site.directory(), "commerce-profile");
        let home = Url::parse(site.home()).unwrap();
        assert!(site.allowed(&home, None));
        assert!(!site.allowed(&home, Some(&home)));
        for bad in [
            "http://www.doubao.com",
            "https://www.doubao.com.attacker.invalid",
            "https://flow.google.com:8443",
            "https://accounts.google.com@evil.example",
            "https://ipc.localhost",
            "https://tauri.localhost",
            "https://127.0.0.1",
            "file:///C:/test",
            "javascript:void(0)",
        ] {
            assert!(!site.allowed(&Url::parse(bad).unwrap(), None), "{bad}");
        }
    }
    assert!(!Site::Flow.allowed(&Url::parse(Site::Doubao.home()).unwrap(), None));
    assert!(!Site::Doubao.allowed(&Url::parse(Site::Flow.home()).unwrap(), None));
}

#[test]
fn download_import_dedup_and_canvas() {
    let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir_all(&root).unwrap();
    let db = db::open_in_memory().unwrap();
    canvases::create(
        &db,
        "test",
        canvases::CanvasCreateInput {
            title: "Test".into(),
            folder_id: None,
            graph_json: None,
        },
    )
    .unwrap();
    let state = AppState::new(db, root.clone(), root.clone()).unwrap();
    let file = root.join("download.part");
    fs::write(&file, include_bytes!("../../../icons/icon.png")).unwrap();
    let asset = import(&state, Site::Flow, &file).unwrap();
    assert_eq!(asset.id, import(&state, Site::Flow, &file).unwrap().id);
    assert_ne!(asset.id, import(&state, Site::Doubao, &file).unwrap().id);
    assert!(send(&state, Site::Doubao, asset.id.clone(), "test".into()).is_err());
    send(&state, Site::Flow, asset.id, "test".into()).unwrap();
    let graph = canvases::get(&lock(&state).unwrap(), "test")
        .unwrap()
        .graph_json;
    let graph: serde_json::Value = serde_json::from_str(&graph).unwrap();
    assert_eq!(graph["nodes"][0]["data"]["path"], asset.path);
    for content in [
        b"<html>login page</html>".as_slice(),
        b"\x00\x00\x00\x18ftypisom\0\0\0\0",
    ] {
        fs::write(&file, content).unwrap();
        assert!(import(&state, Site::Flow, &file).is_err());
    }
    let bridge = root.join("XiaomeiCanvas").join("doubao");
    fs::create_dir_all(&bridge).unwrap();
    let png = include_bytes!("../../../icons/icon.png");
    fs::write(bridge.join(format!("{}.png", Uuid::new_v4())), png).unwrap();
    fs::write(bridge.join("ordinary.png"), png).unwrap();
    fs::write(bridge.join(format!("{}.crdownload", Uuid::new_v4())), png).unwrap();
    assert_eq!(receive(&state, Site::Flow, &root).unwrap(), (0, 0));
    assert_eq!(receive(&state, Site::Doubao, &root).unwrap(), (1, 0));
    assert_eq!(receive(&state, Site::Doubao, &root).unwrap(), (0, 0));
    fs::remove_dir_all(root).unwrap();
}

#[cfg(all(windows, webview_probe))]
#[test]
#[ignore = "Requires desktop WebView2 and network, never signs in or submits a task"]
fn live_webview_probe() {
    use base64::Engine;
    let mut ctx = tauri::generate_context!();
    ctx.config_mut().app.windows.clear();
    let profile = Uuid::parse_str(&std::env::var("XIAOMEI_PROBE_PROFILE").unwrap()).unwrap();
    ctx.config_mut().identifier = format!("com.xiaomei.probe.{}", profile.simple());
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let state = AppState::new(db::open_in_memory().unwrap(), dir.clone(), dir.clone()).unwrap();
    let app = tauri::Builder::default()
        .any_thread()
        .invoke_handler(crate::main_webview_only(tauri::generate_handler![
            web_platforms
        ]))
        .manage(state)
        .build(ctx)
        .unwrap();
    let handle = app.handle().clone();
    let (tx, rx) = std::sync::mpsc::channel();
    let cleanup = dir.clone();
    std::thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            use crate::commerce_browser::eval_webview_json;
            use std::time::Duration;
            let check_video = std::env::var("XIAOMEI_PROBE_MEDIA").as_deref() == Ok("mp4");
            for site in [Site::Flow, Site::Doubao] {
                tauri::async_runtime::block_on(open_web_platform(handle.clone(), site)).unwrap();
            }
            assert!(
                tauri::async_runtime::block_on(clear_web_session(handle.clone(), Site::Flow))
                    .is_err()
            );
            let sample = dir.join("sample.mp4");
            fs::create_dir_all(&dir).unwrap();
            let result = std::process::Command::new("ffmpeg")
                .args([
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:s=32x32:d=0.2",
                    "-c:v",
                    "mpeg4",
                ])
                .arg(&sample)
                .status()
                .unwrap();
            assert!(result.success());
            let video =
                base64::engine::general_purpose::STANDARD.encode(fs::read(&sample).unwrap());
            std::thread::sleep(Duration::from_secs(10));
            for site in [Site::Flow, Site::Doubao] {
                let view = handle.get_webview(&site.label()).unwrap();
                let flags=tauri::async_runtime::block_on(eval_webview_json(view.clone(),r#"({ready:document.readyState,content:document.body.innerText.length>20,login:/登录|Sign in|Log in/i.test(document.body.innerText),error:!!document.querySelector('#main-frame-error'),host:location.hostname})"#)).unwrap();
                println!("{site:?} landing {flags}");
                let report: serde_json::Value = serde_json::from_str(&flags).unwrap();
                assert_eq!(report["error"], false);
                assert_eq!(report["content"], true);
                assert!(site.allowed(&view.url().unwrap(), None));
                if site == Site::Flow {
                    use crate::{providers, tasks};
                    crate::google_flow::init(dir.clone());
                    // A pre-upgrade Edge choice must not start Node or an external browser.
                    fs::write(dir.join("flow-browser.json"), br#""edge""#).unwrap();
                    fs::write(dir.join("flow-browser-v2.json"), br#""chrome""#).unwrap();
                    let db = db::open_in_memory().unwrap();
                    let transport = providers::Transport::Flow;
                    let (name, models) = crate::local_cli::profile(transport);
                    let provider = providers::enable_cli(&db, transport, name, models).unwrap();
                    let input = tasks::TaskInput {
                        provider_id: provider.id,
                        kind: if check_video { tasks::TaskKind::Video } else { tasks::TaskKind::Text2Image },
                        model: if check_video { "Omni 1.2 Flash" } else { "Nano Banana 3" }.into(),
                        prompt: "local test only".into(),
                        reference_paths: vec![],
                        params: if check_video { serde_json::json!({"video":{"mode":"ingredients","ratio":"16:9","duration":8,"resolution":"720P","count":1}}) } else { serde_json::json!({"n":1,"size":"1024x1024"}) },
                    };
                    tasks::create(&db, "embedded-test", input).unwrap();
                    let task = tasks::claim_next(&db, false, &[]).unwrap().unwrap();
                    let result = site.execute(&handle, &task, &dir, || false);
                    let paths=result.unwrap();
                    assert_eq!(paths.len(),1);
                    assert_eq!(Path::new(&paths[0]).parent().unwrap(),dir.join("embedded-test"));
                    let done = tasks::finish(&db, &task.id, Ok(paths)).unwrap();
                    assert_eq!(done.status,tasks::TaskStatus::Succeeded);
                    println!("Embedded Flow {:?} reached WebView without submitting", task.kind);
                }
                // Read only our synthetic marker, never credentials or site account data.
                let marker = format!("xm_test_{profile}");
                let storage = if check_video {
                    format!("localStorage.setItem('{marker}','{}');true", site.key())
                } else {
                    format!("localStorage.getItem('{marker}')==='{}'", site.key())
                };
                let retained =
                    tauri::async_runtime::block_on(eval_webview_json(view.clone(), &storage))
                        .unwrap();
                assert_eq!(retained, "true");
                println!(
                    "{site:?} isolated storage {} OK",
                    if check_video {
                        "write"
                    } else {
                        "after process restart"
                    }
                );
                view.eval("window.__wpTest='pending';if(window.__TAURI_INTERNALS__?.invoke){window.__TAURI_INTERNALS__.invoke('web_platforms').then(()=>window.__wpTest='exposed',()=>window.__wpTest='denied')}else{window.__wpTest='absent'}").unwrap();
                let png = base64::engine::general_purpose::STANDARD
                    .encode(include_bytes!("../../../icons/icon.png"));
                let script = format!(
                    "(()=>{{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob('{png}'),x=>x.charCodeAt(0))],{{type:'image/png'}}));a.download='probe.png';a.click()}})()"
                );
                if site != Site::Flow && check_video {
                    view.eval(
                        script
                            .replace(&png, &video)
                            .replace("image/png", "video/mp4")
                            .replace("probe.png", "probe.mp4"),
                    )
                    .unwrap();
                } else if site != Site::Flow {
                    view.eval(script).unwrap();
                }
                std::thread::sleep(Duration::from_millis(900));
                let result = tauri::async_runtime::block_on(eval_webview_json(
                    view.clone(),
                    "window.__wpTest",
                ))
                .unwrap();
                println!("{site:?} IPC result {result}");
                assert!(matches!(result.as_str(), "\"denied\"" | "\"absent\""));
            }
            std::thread::sleep(Duration::from_secs(5));
            for site in [Site::Flow, Site::Doubao] {
                let items = web_media(handle.state::<AppState>(), site).unwrap();
                println!("{site:?} synthetic downloads={}", items.len());
                assert_eq!(items.len(), 1);
                assert!(
                    items[0]
                        .path
                        .ends_with(if check_video { ".mp4" } else { ".png" })
                );
                if check_video {
                    let asset = &items[0];
                    assets::canvas_video_poster(Path::new(&asset.path)).unwrap();
                    let state = handle.state::<AppState>();
                    canvases::create(
                        &lock(&state).unwrap(),
                        site.key(),
                        canvases::CanvasCreateInput {
                            title: "Test".into(),
                            folder_id: None,
                            graph_json: None,
                        },
                    )
                    .unwrap();
                    send(&state, site, asset.id.clone(), site.key().into()).unwrap();
                }
            }
            if !check_video {
                // Only the disposable test profiles created with the random identifier above.
                let _main = tauri::window::WindowBuilder::new(&handle, "main")
                    .visible(false)
                    .build()
                    .unwrap();
                handle
                    .get_webview_window(&Site::Flow.label())
                    .unwrap()
                    .destroy()
                    .unwrap();
                for _ in 0..50 {
                    if handle.get_webview(&Site::Flow.label()).is_none() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                tauri::async_runtime::block_on(clear_web_session(handle.clone(), Site::Flow))
                    .unwrap();
                tauri::async_runtime::block_on(open_web_platform(handle.clone(), Site::Flow))
                    .unwrap();
                std::thread::sleep(Duration::from_secs(8));
                for site in [Site::Flow, Site::Doubao] {
                    let page = handle.get_webview(&site.label()).unwrap();
                    let query = format!(
                        "location.origin==='{}' && localStorage.getItem('xm_test_{profile}')==={}",
                        Url::parse(site.home())
                            .unwrap()
                            .origin()
                            .ascii_serialization(),
                        if site == Site::Flow {
                            "null"
                        } else {
                            "'doubao'"
                        }
                    );
                    let ok =
                        tauri::async_runtime::block_on(eval_webview_json(page, &query)).unwrap();
                    assert_eq!(ok, "true", "unexpected profile state for {site:?}");
                    assert_eq!(
                        web_media(handle.state::<AppState>(), site).unwrap().len(),
                        1
                    );
                }
                println!(
                    "Flow test storage cleared, Doubao test storage and downloaded media retained"
                );
            }
        }));
        let _ = tx.send(result.is_ok());
        handle.exit(0);
    });
    app.run_return(|_, _| {});
    assert!(rx.recv().unwrap());
    fs::remove_dir_all(cleanup).unwrap();
}
