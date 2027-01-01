use super::*;

#[test]
fn four_images_start_before_any_response_and_each_request_asks_for_one() {
    verify_parallel_requests(false);
    verify_parallel_requests(true);
}

fn verify_parallel_requests(with_reference: bool) {
    use std::{io::Write, net::TcpListener};
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        listener.set_nonblocking(true).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        let mut pending = Vec::new();
        while pending.len() < 4 {
            assert!(std::time::Instant::now() < deadline, "expected four concurrent requests");
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(std::time::Duration::from_millis(5));
                continue;
            };
            stream.set_nonblocking(false).unwrap();
            let (_, body) = read_http_request(&mut stream);
            if with_reference {
                assert!(body.contains("name=\"n\"\r\n\r\n1\r\n"));
                assert!(body.contains(r#"name="image""#));
            } else {
                assert_eq!(serde_json::from_str::<serde_json::Value>(&body).unwrap()["n"], 1);
            }
            pending.push(stream);
        }
        for mut stream in pending {
            let response = r#"{"data":[{"b64_json":"dGVzdA=="}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
        }
    });
    let dir = std::env::temp_dir().join(format!("xm-fill-{}", uuid::Uuid::new_v4()));
    let mut task = sample_task(serde_json::json!({"n":4}));
    task.model = "gpt-image-2".into();
    if with_reference {
        std::fs::create_dir_all(&dir).unwrap();
        let reference = dir.join("ref.png");
        image::RgbImage::new(16, 16).save(&reference).unwrap();
        task.kind = TaskKind::Image2Image;
        task.reference_paths.push(reference.to_string_lossy().into_owned());
    }
    let mut visible = Vec::new();
    let paths = execute_streaming(&url, "mock", &task, &dir, |paths| {
        assert!(paths.starts_with(&visible));
        assert_eq!(paths.len(), visible.len() + 1);
        visible = paths.to_vec();
    }).unwrap();
    assert_eq!(paths, visible);
    let mut paths = paths;
    paths.sort();
    server.join().unwrap();
    assert_eq!(paths.len(), 4);
    for (i, path) in paths.iter().enumerate() {
        assert!(path.ends_with(&format!("t1-{i}.png")));
        assert_eq!(std::fs::read(path).unwrap(), b"test");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn first_slot_can_wait_for_a_later_preview() {
    let (ready, wait) = std::sync::mpsc::channel();
    let wait = std::sync::Mutex::new(wait);
    let output = parallel_images(4, |slot| {
        if slot == 0 {
            wait.lock().unwrap().recv_timeout(std::time::Duration::from_secs(3))
                .map_err(|_| "preview blocked".to_string())?;
        }
        Ok(vec![slot])
    }, |paths| {
        if paths.len() == 3 { ready.send(()).unwrap(); }
    }).unwrap();
    assert_eq!(output.len(), 4);
    assert_eq!(output[3], 0);
}

#[test]
fn partial_parallel_failure_preserves_successful_slots_without_resubmitting() {
    let result = parallel_images(4, |slot| {
        if slot == 1 { Err("offline".into()) } else { Ok(vec![slot]) }
    }, |_| {}).unwrap();
    let mut result = result;
    result.sort();
    assert_eq!(result, [0, 2, 3]);
    assert_eq!(parallel_images::<usize>(4, |_| Err("offline".into()), |_| {}).unwrap_err(), "offline");
}

#[test]
fn gemini_retries_two_references_only_once_after_413() {
    use std::{io::Write, net::TcpListener};

    let mut png = std::io::Cursor::new(Vec::new());
    image::RgbImage::new(4096, 128)
        .write_to(&mut png, image::ImageFormat::Png).unwrap();
    let mut bytes = png.into_inner();
    bytes.resize(100_000, 0);
    let reference = ReferenceImage { bytes, file_name: "a.png".into(), mime: "image/png" };
    let req = UnifiedImageRequest {
        model: "gemini-nano-banana-3", prompt: "保留梯子", kind: TaskKind::Image2Image,
        size: Some("1536x1024"), gemini_image_size: None, quality: None,
        output_format: None, count: 1, references: vec![reference.clone(), reference], mask: None,
    };
    for reject_again in [false, true] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut bodies = Vec::new();
            for attempt in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                bodies.push(read_http_request(&mut stream).1);
                let (status, body) = if attempt == 0 || reject_again {
                    ("413 Too Large", "")
                } else {
                    ("200 OK", r#"{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"YWJj"}}]}}]}"#)
                };
                write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            bodies
        });
        let result = request_gemini_once(&Client::new(), &url, "test", &req, true, true);
        if reject_again {
            assert_eq!(result.err().unwrap().status, Some(413));
        } else {
            assert!(result.is_ok());
        }
        let bodies = server.join().unwrap();
        assert!(bodies[1].len() < bodies[0].len() / 2);
        let retry: serde_json::Value = serde_json::from_str(&bodies[1]).unwrap();
        assert_eq!(retry["generationConfig"], build_gemini_payload(&req, true)["generationConfig"]);
        let parts = &retry["contents"][0]["parts"];
        assert_eq!(parts[2]["text"], req.prompt);
        for i in 0..2 {
            let data = &parts[i]["inlineData"];
            assert_eq!(data["mimeType"], "image/jpeg");
            let decoded = base64::engine::general_purpose::STANDARD.decode(data["data"].as_str().unwrap()).unwrap();
            assert_eq!(image::load_from_memory(&decoded).unwrap().to_rgb8().dimensions(), (2048, 64));
            assert_eq!(req.references[i].bytes.len(), 100_000);
        }
    }
}

#[test]
fn nano_banana_image2image_routes_to_gemini_generate_content() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let (headers, body) = read_http_request(&mut stream);
        let payload = r#"{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"Z2VtaW5pLXJldG91Y2g="}}]}}]}"#;
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{payload}", payload.len()).unwrap();
        (headers, body)
    });

    let dir = std::env::temp_dir().join(format!("xm-gemini-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let ref_path = dir.join("frame.png");
    let mut png_bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    png_bytes.extend_from_slice(b"ref-body");
    std::fs::write(&ref_path, &png_bytes).unwrap();

    let mut task = sample_task(serde_json::json!({"size": "10880x6120", "n": 1}));
    task.kind = TaskKind::Image2Image;
    task.model = "gemini-nano-banana-3".into();
    task.prompt = "将背景改成纯白并精修相框".into();
    task.reference_paths = vec![ref_path.to_string_lossy().into_owned()];

    let out = execute(&format!("http://{address}/v1"), "k-6789", &task, &dir).unwrap();
    let (headers, body) = server.join().unwrap();
    let headers_lower = headers.to_ascii_lowercase();
    assert!(headers_lower.starts_with("post /v1beta/models/gemini-nano-banana-3:generatecontent http/1.1\r\n"));
    assert!(headers_lower.contains("authorization: bearer k-6789\r\n"));
    assert!(headers_lower.contains("x-goog-api-key: k-6789\r\n"));

    let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(parsed["generationConfig"]["imageConfig"]["aspectRatio"], "16:9");
    assert_eq!(parsed["generationConfig"]["imageConfig"]["imageSize"], "8K");
    assert_eq!(parsed["contents"][0]["parts"][0]["inlineData"]["mimeType"], "image/png");
    assert_eq!(parsed["contents"][0]["parts"][1]["text"], "将背景改成纯白并精修相框");

    assert_eq!(out.len(), 1);
    assert_eq!(std::fs::read(&out[0]).unwrap(), b"gemini-retouch");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn nano_banana_8k_reports_size_rejection_without_downgrading() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for expected_path in ["/v1beta/models/gemini-nano-banana-3:generateContent", "/v1/images/generations"] {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut stream);
            assert!(headers.starts_with(&format!("POST {expected_path} ")));
            let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
            if expected_path.ends_with(":generateContent") {
                assert_eq!(parsed["generationConfig"]["imageConfig"]["imageSize"], "8K");
            } else {
                assert_eq!(parsed["size"], "8192x8192");
            }
            let error = r#"{"error":{"message":"unsupported size: imageSize 8K"}}"#;
            write!(stream, "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{error}", error.len()).unwrap();
        }
    });

    let req = UnifiedImageRequest {
        model: "gemini-nano-banana-3", prompt: "test", kind: TaskKind::Text2Image,
        size: Some("8192x8192"), gemini_image_size: None, quality: None, output_format: None, count: 1, references: vec![], mask: None,
    };
    let base = format!("http://{address}");
    let outcome = execute_with_protocol_fallback(&image_request_client(&req, &base).unwrap(), &base, "test-key", req);
    assert_eq!(outcome.err().as_deref(), Some("接口返回 400：unsupported size: imageSize 8K"));
    server.join().unwrap();
}

#[test]
fn falls_back_from_openai_images_400_to_gemini_generate_content() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let mut seen_paths = Vec::new();
        for step in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, _body) = read_http_request(&mut stream);
            let first_line = headers.lines().next().unwrap_or("").to_string();
            seen_paths.push(first_line);
            if step == 0 {
                let err_body = r#"{"error":{"message":"not supported model for image generation, use an Imagen or configured Gemini image model"}}"#;
                write!(stream, "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{err_body}", err_body.len()).unwrap();
            } else {
                let ok_body = r#"{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"ZmFsbGJhY2stb2s="}}]}}]}"#;
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{ok_body}", ok_body.len()).unwrap();
            }
        }
        seen_paths
    });

    let dir = std::env::temp_dir().join(format!("xm-fb-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let ref_path = dir.join("input.png");
    image::RgbaImage::new(1, 1).save(&ref_path).unwrap();

    let mut task = sample_task(serde_json::json!({"size": "2048x2048", "n": 1}));
    task.kind = TaskKind::Image2Image;
    task.model = "custom-proxy-art-v2".into();
    task.reference_paths = vec![ref_path.to_string_lossy().into_owned()];

    let out = execute(&format!("http://{address}"), "k-proxy", &task, &dir).unwrap();
    let paths = server.join().unwrap();
    assert!(paths[0].starts_with("POST /v1/images/edits "));
    assert!(paths[1].starts_with("POST /v1beta/models/custom-proxy-art-v2:generateContent "));
    assert_eq!(std::fs::read(&out[0]).unwrap(), b"fallback-ok");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn falls_back_to_chat_completions_markdown_image() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let mut routes = Vec::new();
        for step in 0..3 {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, _body) = read_http_request(&mut stream);
            routes.push(headers.lines().next().unwrap_or("").to_string());
            if step < 2 {
                let body = r#"{"error":{"message":"not supported model for image generation"}}"#;
                write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            } else {
                let body = r#"{"choices":[{"message":{"content":"已完成精修\n![result](data:image/png;base64,Y2hhdC1pbWFnZQ==)"}}]}"#;
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        }
        routes
    });

    let dir = std::env::temp_dir().join(format!("xm-chat-img-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut task = sample_task(serde_json::json!({"size": "1024x1024", "n": 1}));
    task.model = "nano-banana-2".into();

    let out = execute(&format!("http://{address}"), "k-chat", &task, &dir).unwrap();
    let routes = server.join().unwrap();
    assert!(routes[0].starts_with("POST /v1beta/models/nano-banana-2:generateContent "));
    assert!(routes[1].starts_with("POST /v1/images/generations "));
    assert!(routes[2].starts_with("POST /v1/chat/completions "));
    assert_eq!(std::fs::read(&out[0]).unwrap(), b"chat-image");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn caps_reference_uploads_for_6789_gpt_image_edits() {
    let mut task = sample_task(serde_json::json!({}));
    task.model = "gpt-image-2-medium".into();
    assert_eq!(reference_upload_limit("https://www.6789api.top", &task), None);

    task.kind = TaskKind::Image2Image;
    assert_eq!(
        reference_upload_limit("https://www.6789api.top/v1/", &task),
        Some(20 * 1024 * 1024)
    );
    assert_eq!(reference_upload_limit("https://images.example", &task), None);
    task.model = "seedream-5.5".into();
    assert_eq!(reference_upload_limit("https://www.6789api.top", &task), None);
}

#[test]
fn fits_oversized_gpt_image_2_dimensions_for_6789() {
    let provider = "https://www.6789api.top/v1";
    let model = "gpt-image-2-medium";
    assert_eq!(
        fit_6789_gpt_image_2_size(provider, model, Some("3840x3840")).as_deref(),
        Some("2880x2880"),
    );
    assert_eq!(fit_6789_gpt_image_2_size(provider, model, Some("2160x3840")), None);
    assert_eq!(fit_6789_gpt_image_2_size(provider, model, Some("auto")), None);
    assert_eq!(fit_6789_gpt_image_2_size(provider, "gpt-image-1", Some("2304x4096")), None);
    assert_eq!(fit_6789_gpt_image_2_size("https://images.example", model, Some("2304x4096")), None);
}

#[test]
fn gpt_image_2_6789_sends_4k_portrait_and_preserves_accepted_error() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for (status, response) in [
            ("200 OK", r#"{"data":[{"b64_json":"aW1hZ2U="}]}"#),
            ("202 Accepted", r#"{"error":{"message":"生成服务返回 HTTP 502 错误响应","type":"openai_error","code":"bad_response_status_code"}}"#),
            ("202 Accepted", r#"{"data":[{"b64_json":"aW1hZ2U="}]}"#),
            ("200 OK", r#"{"error":{"message":"生成服务返回 HTTP 502 错误响应"}}"#),
        ] {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut stream);
            assert!(headers.starts_with("POST /v1/images/edits "));
            assert!(body.contains("name=\"size\"\r\n\r\n2160x3840\r\n"));
            assert!(body.contains("name=\"quality\"\r\n\r\nhigh\r\n"));
            assert_eq!(body.matches("name=\"image\";").count(), 2);
            write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
        }
    });

    let client = Client::builder()
        .no_proxy()
        .resolve("www.6789api.top", address)
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    let base_url = format!("http://www.6789api.top:{}", address.port());
    let request = || UnifiedImageRequest {
        model: "gpt-image-2-medium",
        prompt: "test",
        kind: TaskKind::Image2Image,
        size: Some("2304x4096"),
        gemini_image_size: None,
        quality: Some("high"),
        output_format: None,
        count: 1,
        references: ["product.png", "reference.png"].map(|file_name| ReferenceImage {
            bytes: b"test-image".to_vec(),
            file_name: file_name.to_owned(),
            mime: "image/png",
        }).into(),
        mask: None,
    };

    for status in [202, 200] {
        let images = execute_with_protocol_fallback(&client, &base_url, "test-key", request()).unwrap();
        assert_eq!(image_item_bytes(&client, &images[0]).unwrap(), b"image");
        let error = execute_with_protocol_fallback(&client, &base_url, "test-key", request()).err();
        assert_eq!(error.unwrap(), format!("接口返回 {status}：生成服务返回 HTTP 502 错误响应"));
    }
    server.join().unwrap();
}

#[test]
fn compresses_large_references_in_order_without_changing_their_dimensions() {
    use image::ImageEncoder;

    let mut rng = 0x729b_e68du32;
    let image = image::RgbImage::from_fn(256, 256, |_, _| {
        rng ^= rng << 13;
        rng ^= rng >> 17;
        rng ^= rng << 5;
        let [r, g, b, _] = rng.to_le_bytes();
        image::Rgb([r, g, b])
    });
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(image.as_raw(), 256, 256, image::ExtendedColorType::Rgb8)
        .unwrap();
    let png_reference = |name: &str| ReferenceImage {
        bytes: png.clone(),
        file_name: name.into(),
        mime: "image/png",
    };
    let small = b"already within the budget";
    let mut references = [
        png_reference("first.png"),
        ReferenceImage {
            bytes: small.to_vec(),
            file_name: "small.png".into(),
            mime: "image/png",
        },
        png_reference("last.png"),
    ];
    let limit = 100_000;
    fit_reference_upload(&mut references, limit, None).unwrap();

    assert!(references.iter().map(|item| item.bytes.len()).sum::<usize>() <= limit);
    assert_eq!(references[1].file_name, "small.png");
    assert_eq!(references[1].bytes, small);
    for (reference, name) in [(&references[0], "first.jpg"), (&references[2], "last.jpg")] {
        assert_eq!(reference.file_name, name);
        assert_eq!(reference.mime, "image/jpeg");
        let decoded = image::load_from_memory(&reference.bytes).unwrap();
        assert_eq!((decoded.width(), decoded.height()), image.dimensions());
    }
}

#[test]
fn gpt_image_preserves_the_images_endpoint_error() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let (headers, _) = read_http_request(&mut stream);
        assert!(headers.starts_with("POST /v1/images/edits "));
        let body = r#"{"error":{"message":"model not found"}}"#;
        write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
    });

    let dir = std::env::temp_dir().join(format!("xm-gpt-image-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let reference = dir.join("input.png");
    image::RgbaImage::new(1, 1).save(&reference).unwrap();
    let mut task = sample_task(serde_json::json!({"size": "2160x3840", "n": 1}));
    task.kind = TaskKind::Image2Image;
    task.model = "gpt-image-2-medium".into();
    task.reference_paths = vec![reference.to_string_lossy().into_owned()];

    let result = execute(&format!("http://{address}"), "test-key", &task, &dir);
    server.join().unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(result.unwrap_err(), "接口返回 404：model not found");
}

#[test]
fn auth_401_does_not_trigger_fallback_requests() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let (_headers, _body) = read_http_request(&mut stream);
        let body = r#"{"error":{"message":"invalid api key"}}"#;
        write!(stream, "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
    });

    let dir = std::env::temp_dir().join(format!("xm-401-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut task = sample_task(serde_json::json!({"size": "1024x1024", "n": 1}));
    task.model = "nano-banana-2.1".into();

    let err = execute(&format!("http://{address}"), "bad-key", &task, &dir).unwrap_err();
    server.join().unwrap();
    assert_eq!(err, "接口返回 401：invalid api key");
    let _ = std::fs::remove_dir_all(&dir);
}
