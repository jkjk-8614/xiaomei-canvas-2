use super::*;

#[test]
fn happywan_rejects_a_missing_last_frame_before_submission() {
    use std::io::Write;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (name, status, bytes) in [
            ("first.png", 206, &b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"[..]),
            ("last.png", 404, b"missing"),
            ("login.png", 200, b"<html>login</html>"),
        ] {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, _) = crate::image_client::tests::read_http_request(&mut stream);
            assert!(headers.starts_with(&format!("GET /{name} HTTP/")));
            assert!(!headers.to_lowercase().contains("authorization:"));
            assert!(headers.to_lowercase().contains("range: bytes=0-31"));
            write!(stream, "HTTP/1.1 {status} Status\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len()).unwrap();
            stream.write_all(bytes).unwrap();
        }
    });
    let conn = crate::db::open_in_memory().unwrap();
    let job = create_job(&conn, "video-preflight", CreateVideoJobInput {
        group_id: String::new(), group_name: "画布".into(),
        image_paths: vec!["first.png".into(), "last.png".into()],
        provider_id: "preset-6789api".into(), model: "Happywan".into(),
        prompt: "test".into(), params: serde_json::json!({"frameMode":"both","duration":10}),
    }).unwrap();
    let client = video_client().unwrap();
    let error = video_6789_request(
        &client, "https://www.6789api.top", "test", &job, "https://cdn.test", None,
        &|url, index| check_video_image(&client, &url.replace("https://cdn.test", &origin), index),
    ).unwrap_err();
    assert!(error.contains("第 2 张") && error.contains("HTTP 404"), "{error}");
    assert!(!SubmitError::from(error).retryable);
    let html = check_video_image(&client, &format!("{origin}/login.png"), 0).unwrap_err();
    assert!(html.contains("未返回图片"));
    server.join().unwrap();
}

#[test]
fn video_content_waits_for_availability_and_downloads_the_original_task() {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (suffix, mime, body) in [
            ("", "application/json", r#"{"status":"completed","video_available":false}"#),
            ("", "application/json", r#"{"data":{"status":"succeeded"}}"#),
            ("/content", "video/webm", "test-content"),
            ("", "application/json", r#"{"status":"expired","fail_reason":"expired task"}"#),
        ] {
            let (mut stream, _) = listener.accept().unwrap();
            let headers: Vec<_> = BufReader::new(&stream).lines().map(Result::unwrap)
                .take_while(|line| !line.is_empty()).collect();
            assert_eq!(headers[0], format!("GET /v1/videos/task_1{suffix} HTTP/1.1"));
            assert!(headers.iter().any(|h| h.eq_ignore_ascii_case("authorization: Bearer test")));
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });
    let conn = crate::db::open_in_memory().unwrap();
    let job = create_job(&conn, "video-poll", CreateVideoJobInput {
        group_id: String::new(), group_name: "画布".into(), image_paths: vec![],
        provider_id: "preset-6789api".into(), model: "muse-video".into(),
        prompt: "test".into(), params: serde_json::json!({}),
    }).unwrap();
    let dir = std::env::temp_dir().join(format!("xm_vid_poll_{}", uuid::Uuid::new_v4()));
    let poll = || poll_video_content(&base, "test", "task_1", &dir, &job).unwrap();
    assert_eq!(poll(), ("running".into(), None, None));
    let (status, path, _) = poll();
    assert_eq!(status, "succeeded");
    let path = path.unwrap();
    assert!(path.ends_with(".webm"));
    assert_eq!(std::fs::read(&path).unwrap(), b"test-content");
    std::fs::remove_file(path).unwrap();
    std::fs::remove_dir(&dir).unwrap();
    assert_eq!(poll(), ("failed".into(), None, Some("expired task".into())));
    server.join().unwrap();
}

#[test]
fn video_content_follows_redirect_without_auth_and_rejects_html_body() {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let base = format!("http://{addr}");
    let server = std::thread::spawn(move || {
        // 1. Poll status -> completed
        let (mut s, _) = listener.accept().unwrap();
        let _h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
        let b = r#"{"status":"completed"}"#;
        write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", b.len()).unwrap();
        // 2. /content -> 302 redirect to /cdn/video.mp4
        let (mut s, _) = listener.accept().unwrap();
        let h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
        assert!(h[0].starts_with("GET /v1/videos/task_redir/content "));
        assert!(h.iter().any(|l| l.eq_ignore_ascii_case("authorization: Bearer secret-token")));
        write!(s, "HTTP/1.1 302 Found\r\nLocation: http://{addr}/cdn/video.mp4\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        // 3. /cdn/video.mp4 -> MUST NOT have Authorization header
        let (mut s, _) = listener.accept().unwrap();
        let h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
        assert!(h[0].starts_with("GET /cdn/video.mp4 "));
        assert!(!h.iter().any(|l| l.to_ascii_lowercase().starts_with("authorization:")));
        let mp4 = b"\x00\x00\x00\x18ftypmp42";
        write!(s, "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", mp4.len()).unwrap();
        s.write_all(mp4).unwrap();
        // 4. Poll status -> completed, /content returns application/octet-stream with HTML error body
        let (mut s, _) = listener.accept().unwrap();
        let _h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
        write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", b.len()).unwrap();
        let (mut s, _) = listener.accept().unwrap();
        let _h: Vec<_> = BufReader::new(&s).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
        let html = "<!DOCTYPE html><html><body>502 Bad Gateway</body></html>";
        write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len()).unwrap();
    });
    let conn = crate::db::open_in_memory().unwrap();
    let job = create_job(&conn, "video-redir", CreateVideoJobInput {
        group_id: String::new(), group_name: "画布".into(), image_paths: vec![],
        provider_id: "preset-6789api".into(), model: "Happywan".into(),
        prompt: "test".into(), params: serde_json::json!({}),
    }).unwrap();
    let dir = std::env::temp_dir().join(format!("xm_vid_redir_{}", uuid::Uuid::new_v4()));
    let (status, path, _) = poll_video_content(&base, "secret-token", "task_redir", &dir, &job).unwrap();
    assert_eq!(status, "succeeded");
    let saved = path.unwrap();
    assert_eq!(std::fs::read(&saved).unwrap(), b"\x00\x00\x00\x18ftypmp42");
    let err = poll_video_content(&base, "secret-token", "task_redir", &dir, &job).unwrap_err();
    assert!(err.contains("不是有效视频"));
    assert_eq!(std::fs::read(&saved).unwrap(), b"\x00\x00\x00\x18ftypmp42");
    let _ = std::fs::remove_dir_all(&dir);
    server.join().unwrap();

    assert_eq!(
        extract_video_url(&serde_json::json!({"data":{"video":{"url":"https://cdn.test/a.mp4"}}})).as_deref(),
        Some("https://cdn.test/a.mp4")
    );
    assert_eq!(
        extract_video_url(&serde_json::json!({"content":{"video_url":"https://cdn.test/b.mp4"}})).as_deref(),
        Some("https://cdn.test/b.mp4")
    );
    assert_eq!(
        remote_video_status(&serde_json::json!({"data":{"task_status":"SUCCEEDED"}})),
        "succeeded"
    );
}

#[test]
fn video_6789_model_payloads() {
    let base = "https://www.6789api.top";
    let client = reqwest::blocking::Client::new();
    let conn = crate::db::open_in_memory().unwrap();
    let mut job = create_job(&conn, "video-6789", CreateVideoJobInput {
        group_id: String::new(), group_name: "画布".into(),
        image_paths: vec!["one.png".into()], provider_id: "preset-6789api".into(),
        model: "minimax-h3".into(), prompt: "test".into(),
        params: serde_json::json!({"duration":8,"ratio":"3:4","resolution":"1080P"}),
    }).unwrap();
    let payload = |job: &VideoWorkbenchJob| -> Result<serde_json::Value, String> {
        assert!(uses_6789_videos(base, &job.model));
        assert!(!uses_6789_videos("https://example.org", &job.model));
        let request = video_6789_request(&client, base, "test", job, "https://cdn.test", None, &|_, _| Ok(()))?
            .build().unwrap();
        assert_eq!(request.url().as_str(), "https://www.6789api.top/v1/videos");
        Ok(serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap())
    };
    assert_eq!(payload(&job).unwrap(), serde_json::json!({
        "model":"minimax-h3","seconds":8,"size":"1248x1664","workflow_id":"multi-reference",
        "images":["https://cdn.test/one.png"],"prompt":"test"
    }));
    job.params["resolution"] = "4K".into();
    assert_eq!(payload(&job).unwrap()["workflow_id"], "cf-multi-reference");
    job.image_paths.clear();
    assert!(payload(&job).is_err());
    job.params["resolution"] = "768P".into();
    assert_eq!(payload(&job).unwrap()["workflow_id"], "text-to-video");
    job.image_paths.push("one.png".into());
    job.model = "muse-video".into();
    assert!(payload(&job).is_err());
    job.params["ratio"] = "16:9".into();
    job.params["resolution"] = "720P".into();
    assert_eq!(payload(&job).unwrap(), serde_json::json!({
        "model":"muse-video","seconds":8,"aspect_ratio":"16:9","resolution":"720p","n":1,
        "references":[{"type":"image","role":"reference","source":"https://cdn.test/one.png"}],"prompt":"test"
    }));
    let mut muse = job.clone();
    muse.model = "muse-video-2-稳定".into();
    muse.params = serde_json::json!({"duration":30,"resolution":"1080P","ratio":"3:2"});
    muse.image_paths.extend(["a.wav".into(), "b.mov".into(), "one.png".into()]);
    let result = payload(&muse).unwrap();
    assert_eq!(result["duration_seconds"], 30);
    assert_eq!(result["resolution"], "720p");
    assert!(result.get("seconds").is_none() && result.get("images").is_none());
    let inputs = &result["media_inputs"];
    assert_eq!(inputs[0], inputs[3]);
    assert_eq!(inputs[1]["role"], "audio_reference");
    assert_eq!(inputs[2]["url"], "https://cdn.test/b.mov");
    muse.params["frameMode"] = "both".into();
    assert!(payload(&muse).is_err());
    muse.image_paths.remove(2);
    let frames = payload(&muse).unwrap();
    assert_eq!(frames["media_inputs"][0]["role"], "first_frame");
    assert_eq!(frames["media_inputs"][2]["role"], "last_frame");
    muse.image_paths.clear();
    muse.params = serde_json::json!({});
    let text = payload(&muse).unwrap();
    assert_eq!(text["duration_seconds"], 10);
    assert_eq!(text["aspect_ratio"], "16:9");
    assert!(text.get("media_inputs").is_none());
    for invalid in [serde_json::json!(3), serde_json::json!(31), serde_json::json!(4.5)] {
        muse.params["duration"] = invalid;
        assert!(payload(&muse).is_err());
    }
    muse.params["duration"] = 4.into();
    assert_eq!(payload(&muse).unwrap()["duration_seconds"], 4);
    job.model = SEEDANCE_PER_SECOND.into();
    assert_eq!(payload(&job).unwrap(), serde_json::json!({
        "model":SEEDANCE_PER_SECOND,"seconds":8,"aspect_ratio":"16:9","resolution":"720p",
        "reference_images":["https://cdn.test/one.png"],"prompt":"test"
    }));
    let mut media = job.clone();
    media.image_paths.extend(["a.wav".into(), "b.mov".into(), "c.mp3".into()]);
    let mixed = payload(&media).unwrap();
    assert_eq!(mixed["reference_audios"], serde_json::json!(["https://cdn.test/a.wav","https://cdn.test/c.mp3"]));
    assert_eq!(mixed["reference_videos"][0], "https://cdn.test/b.mov");
    media.model = "Magi2".into();
    let magi = payload(&media).unwrap();
    assert_eq!(magi["images"][0], "https://cdn.test/one.png");
    assert_eq!(magi["videos"], mixed["reference_videos"]);
    assert_eq!(magi["audios"], mixed["reference_audios"]);
    media.image_paths = vec!["clip.mp4".into(); 6];
    assert!(payload(&media).is_err());
    media.model = "happywan".into();
    assert!(payload(&media).is_err());
    media.image_paths = vec!["a.png".into(), "b.mp3".into()];
    let happy = payload(&media).unwrap();
    assert_eq!(happy["model"], "Happywan");
    assert_eq!(happy["audios"][0], "https://cdn.test/b.mp3");
    assert!(happy.get("first_frame_image").is_none());
    media.params["frameMode"] = "both".into();
    assert!(payload(&media).is_err());
    media.image_paths[1] = "end.jpg".into();
    let frames = payload(&media).unwrap();
    assert_eq!(frames["first_frame_image"], "https://cdn.test/a.png");
    assert_eq!(frames["last_frame_image"], "https://cdn.test/end.jpg");
    assert!(frames.get("images").is_none() && frames.get("audios").is_none());
    media.image_paths.pop();
    assert!(payload(&media).is_err());
    media.params["frameMode"] = "last".into();
    assert!(payload(&media).is_err());
    media.params["frameMode"] = "first".into();
    let first = payload(&media).unwrap();
    assert_eq!(first["first_frame_image"], frames["first_frame_image"]);
    assert!(first.get("last_frame_image").is_none());
    media.params["frameMode"] = serde_json::Value::Null;
    media.image_paths = vec!["x.wav".into(); 11];
    assert!(payload(&media).is_err());
    media.image_paths = vec!["a.jpg".into(); 50];
    media.image_paths.push("x.wav".into());
    assert!(payload(&media).is_err());
    job.params["duration"] = 31.into();
    assert!(payload(&job).is_err());
    assert_eq!(video_poll_interval(base, &job.model), 20);
    assert!(!uses_6789_videos(base, "seedance2.5（满血版）"));
    assert!(uses_6789_videos("https://6789api.top", "Happywan"));
    assert!(uses_6789_videos("https://6789api.top/v1/", "happywan"));
    assert!(uses_6789_videos("https://6789api.top/v1", "magi2"));
    assert!(uses_6789_videos("https://www.6789api.top/v1", "MiniMax-H3"));
    assert!(!uses_6789_videos("http://6789api.top/v1", "Happywan"));
    assert!(!uses_6789_videos("https://6789api.top/other", "Happywan"));
}

#[test]
fn magi2_uses_public_images_seconds_and_a_distinct_request_per_attempt() {
    let base = "https://www.6789api.top/v1/";
    assert!(uses_6789_videos(base, "Magi2"));
    assert!(uses_6789_videos("https://www.6789api.top", "Magi2"));
    assert!(!uses_6789_videos("https://example.org", "Magi2"));
    assert!(!uses_6789_videos(base, "other"));
    let conn = crate::db::open_in_memory().unwrap();
    let mut job = create_job(&conn, "video-1", CreateVideoJobInput {
        group_id: String::new(), group_name: "画布".into(),
        image_paths: vec!["one.png".into()], provider_id: "preset-6789api".into(),
        model: "Magi2".into(), prompt: "test".into(),
        params: serde_json::json!({"duration":15,"ratio":"3:4","resolution":"720P"}),
    }).unwrap();
    let client = reqwest::blocking::Client::new();
    let request = |job: &VideoWorkbenchJob, prefix: &str| video_6789_request(&client, base, "test", job, prefix, None, &|_, _| Ok(()));
    assert!(request(&job, "").is_err());
    assert!(request(&job, "http://cdn.test").is_err());
    let req = request(&job, "https://cdn.test").unwrap().build().unwrap();
    assert_eq!(req.url().as_str(), "https://www.6789api.top/v1/videos");
    let body: serde_json::Value = serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap();
    assert_eq!(body, serde_json::json!({"model":"Magi2","seconds":15,"aspect_ratio":"3:4",
        "prompt":"test","images":["https://cdn.test/one.png"]}));
    assert!(uses_6789_videos(base, "Happywan"));
    assert!(!uses_6789_videos("https://example.org", "Happywan"));
    let mut happy = job.clone();
    happy.model = "Happywan".into();
    let req_happy = request(&happy, "https://cdn.test").unwrap().build().unwrap();
    assert_eq!(req_happy.url(), req.url());
    let payload: serde_json::Value = serde_json::from_slice(req_happy.body().unwrap().as_bytes().unwrap()).unwrap();
    assert_eq!(payload, serde_json::json!({"model":"Happywan","seconds":15,"aspect_ratio":"3:4",
        "resolution":"720p","prompt":"test","images":["https://cdn.test/one.png"]}));
    happy.params["duration"] = 46.into();
    assert!(request(&happy, "https://cdn.test").is_err());
    happy.params["duration"] = 45.into();
    assert!(request(&happy, "https://cdn.test").is_ok());
    happy.params["resolution"] = "4K".into();
    assert!(request(&happy, "https://cdn.test").is_err());
    job.image_paths.clear();
    job.attempts += 1;
    let text = request(&job, "").unwrap().build().unwrap();
    assert_ne!(req.headers()["idempotency-key"], text.headers()["idempotency-key"]);
    assert!(!std::str::from_utf8(text.body().unwrap().as_bytes().unwrap()).unwrap().contains("images"));
    job.params["duration"] = 3.into();
    assert!(request(&job, "").is_err());
}

#[test]
fn manages_video_job_history_without_asset_groups() {
    let conn = crate::db::open_in_memory().unwrap();
    let job1 = create_job(
        &conn,
        "j-1",
        CreateVideoJobInput {
            group_id: "g-1".into(),
            group_name: "水晶相框升级款".into(),
            image_paths: vec!["a.png".into()],
            provider_id: "p-1".into(),
            model: "seedance-2.5".into(),
            prompt: "多镜头实拍商品展示".into(),
            params: serde_json::json!({"duration": 10, "ratio": "9:16", "resolution": "720P"}),
        },
    )
    .unwrap();
    assert_eq!(job1.status, "queued");
    assert!(delete_job(&conn, "j-1").is_err());

    let (done, _) = update_job_state(
        &conn,
        &job1,
        "succeeded",
        Some("remote-99"),
        Some("out.mp4"),
        None,
        false,
    )
    .unwrap();
    assert_eq!(done.status, "succeeded");
    assert_eq!(done.result_path.as_deref(), Some("out.mp4"));

    let running = create_job(
        &conn,
        "j-2",
        CreateVideoJobInput {
            group_id: "g-1".into(),
            group_name: "运行中组".into(),
            image_paths: vec![],
            provider_id: "p-1".into(),
            model: "seedance-2.5".into(),
            prompt: "细节特写".into(),
            params: serde_json::json!({}),
        },
    )
    .unwrap();
    update_job_state(&conn, &running, "running", Some("remote-42"), None, None, false).unwrap();
    assert!(delete_job(&conn, "j-2").is_err());

    delete_job(&conn, "j-1").unwrap();
    let remaining = list_jobs(&conn).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, "j-2");
    cancel_job(&conn, "j-2").unwrap();
    delete_job(&conn, "j-2").unwrap();
    assert!(list_jobs(&conn).unwrap().is_empty());
}

#[test]
fn video_retry_is_bounded_and_late_responses_cannot_cross_attempts_or_cancellation() {
    let conn = crate::db::open_in_memory().unwrap();
    let first = create_job(&conn, "job", CreateVideoJobInput {
        group_id: "group".into(),
        group_name: "测试素材组".into(),
        image_paths: vec![],
        provider_id: "platform".into(),
        model: "video".into(),
        prompt: "测试镜头".into(),
        params: serde_json::json!({"autoRetry": true}),
    }).unwrap();
    let (running, _) = update_job_state(&conn, &first, "running", Some("first-id"), None, None, false).unwrap();
    let (second, submit) = update_job_state(&conn, &running, "failed", None, None, Some("失败"), true).unwrap();
    assert!(submit);
    assert_eq!((second.status.as_str(), second.attempts, second.remote_id.as_deref()), ("queued", 2, None));
    let (_, duplicate) = update_job_state(&conn, &running, "failed", None, None, Some("重复回写"), true).unwrap();
    assert!(!duplicate);
    let (running_again, _) = update_job_state(&conn, &second, "running", Some("second-id"), None, None, false).unwrap();
    let (late, _) = update_job_state(&conn, &running, "succeeded", None, Some("old.mp4"), None, false).unwrap();
    assert_eq!((late.status.as_str(), late.result_path, late.remote_id.as_deref()), ("running", None, Some("second-id")));
    let (failed, submit) = update_job_state(&conn, &running_again, "failed", None, None, Some("第二次失败"), true).unwrap();
    assert!(!submit);
    assert_eq!((failed.status.as_str(), failed.attempts), ("failed", 2));
    let third = retry_job(&conn, "job").unwrap();
    assert_eq!((third.status.as_str(), third.attempts, third.remote_id.as_deref()), ("queued", 3, None));
    cancel_job(&conn, "job").unwrap();
    let (late, _) = update_job_state(&conn, &third, "running", Some("third-id"), None, None, false).unwrap();
    assert_eq!((late.status.as_str(), late.remote_id), ("cancelled", None));
}

#[test]
fn missing_and_oversize_inline_references_fail_the_entire_request() {
    let dir = std::env::temp_dir().join(format!("xm_vid_ref_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let small = dir.join("small.png");
    let large = dir.join("large.png");
    std::fs::write(&small, b"small").unwrap();
    std::fs::File::create(&large).unwrap().set_len(MAX_INLINE_IMAGE_BYTES + 1).unwrap();
    let paths = |path: &Path| vec![small.to_string_lossy().into_owned(), path.to_string_lossy().into_owned()];
    assert!(video_image_references(&paths(&dir.join("missing.png")), "", None).unwrap_err().contains("missing.png"));
    assert!(video_image_references(&paths(&large), "", None).unwrap_err().contains("12 MiB"));
    assert!(
        video_image_references(&[dir.join("clip.mp4").to_string_lossy().into_owned()], "", None)
            .unwrap_err()
            .contains("仅支持图片参考素材")
    );
    assert_eq!(video_image_references(&paths(&large), "https://images.example", None).unwrap().len(), 2);
    let _ = std::fs::remove_dir_all(&dir);
}
