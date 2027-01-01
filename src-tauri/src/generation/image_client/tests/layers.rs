use super::*;

#[test]
fn native_decomposition_overrides_default_timeout_without_retrying() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let client = Client::builder().no_proxy().build().unwrap();
    let request = native_layer_request(&client, &url, "test");
    assert_eq!(request.try_clone().unwrap().build().unwrap().timeout(), Some(&Duration::from_secs(1800)));
    let response = request.timeout(Duration::from_millis(50)).send();
    let Err(error) = read_image_response_with_context(response, true, extract_gemini_images, true) else {
        panic!("expected a timeout");
    };
    assert!(error.message.contains("原生分层请求超时"));
    assert!(!error.retryable_fallback);
}

#[test]
fn native_decomposition_reports_service_failure_and_request_id() {
    use std::io::Write;
    for (status, kind, body, expected) in [
        ("503 Unavailable", "text/plain", "generation service temporarily unavailable", "header-123"),
        ("200 OK", "application/json", r#"{"error":{"message":"status_code=503, generation service temporarily unavailable (request id: test_503)"}}"#, "test_503"),
        ("200 OK", "application/json", r#"{"error":{"code":503,"message":"Unavailable"}}"#, "header-123"),
        ("200 OK", "text/event-stream", "data: {\"error\":{\"code\":503,\"message\":\"(request id: stream-42)\"}}\n\n", "stream-42"),
    ] {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            read_http_request(&mut socket);
            write!(socket, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nX-Request-Id: header-123\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        });
        let error = decompose_canvas_image(&format!("http://{address}"), "test",
            "gemini-nano-banana-3", vec![9], None, "2K", true).unwrap_err();
        server.join().unwrap();
        assert!(error.contains("暂不可用（503）") && error.ends_with(expected), "{error}");
    }
}

#[test]
fn native_decomposition_stream_handles_keepalives_errors_and_disconnects() {
    use std::io::Write;
    use std::net::TcpListener;
    for mode in ["stream", "disconnect", "gateway", "unsupported", "truncated", "stream_error"] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut socket);
            assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:streamGenerateContent?alt=sse "));
            assert!(body.contains("1K") && body.contains("into 3 individually"));
            match mode {
                "disconnect" => return,
                "gateway" => return write!(socket, "HTTP/1.1 524 Timeout\r\nContent-Length: 0\r\n\r\n").unwrap(),
                "unsupported" => return write!(socket, "HTTP/1.1 404 Missing\r\nContent-Length: 0\r\n\r\n").unwrap(),
                _ => (),
            }
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: ping\r\n\r\ndata: {{}}\r\n\r\n").unwrap();
            for data in ["AA==", "AQ==", "Ag=="] {
                let chunk = serde_json::json!({"candidates":[{"content":{"parts":[
                    {"thought":true,"inlineData":{"data":"ignored"}},
                    {"inlineData":{"mimeType":"image/png","data":data}}
                ]}}]});
                write!(socket, "data: {chunk}\r\n\r\n").unwrap();
            }
            let end = match mode {
                "truncated" => "{",
                "stream_error" => r#"{"error":{"code":504}}"#,
                _ => "[DONE]",
            };
            write!(socket, "data: {end}\n\n").unwrap();
        });
        let result = decompose_canvas_image(&format!("http://{address}/v1"), "test",
            "gemini-nano-banana-3", vec![9], Some(3), "1K", true);
        server.join().unwrap();
        match mode {
            "stream" => assert_eq!(result.unwrap(), vec![vec![0], vec![1], vec![2]]),
            "gateway" => assert!(result.unwrap_err().contains("524")),
            "unsupported" => assert!(result.unwrap_err().contains("普通接收")),
            "stream_error" => assert!(result.unwrap_err().contains("504")),
            _ => {
                let message = result.unwrap_err();
                assert!(message.contains("重复扣费"), "{mode}: {message}");
            }
        }
    }
}

#[test]
fn native_decomposition_uses_one_request_and_keeps_all_layers() {
    use std::io::Write;
    use std::net::TcpListener;
    use serde_json::json;

    for n in [1u8, 2, 3, 4, 5, 6, 7] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut stream);
            assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
            let request: serde_json::Value = serde_json::from_str(&body).unwrap();
            assert_eq!(request["contents"][0]["parts"][0]["inlineData"]["data"], "CQ==");
            assert!(body.contains("into 3 to 6 individually"));
            assert_eq!(request["generationConfig"]["thinkingConfig"],
                json!({"thinkingLevel": "HIGH", "includeThoughts": false}));
            let config = &request["generationConfig"]["imageConfig"];
            assert_eq!(config["imageOutputOptions"]["mimeType"], "image/png");
            assert_eq!(config["imageSize"], "2K");
            assert!(config.get("background").is_none() && config.get("task").is_none());
            let mut parts = vec![json!({"thought":true,"inlineData":{"data":"ignored"}})];
            for i in 0..n {
                let data = base64::engine::general_purpose::STANDARD.encode([i]);
                parts.push(json!({"inlineData":{"mimeType":"image/png","data":data}}));
            }
            let body = json!({"candidates":[{"content":{"parts":parts}}]}).to_string();
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        });
        let result = decompose_canvas_image(&format!("http://{address}"), "test",
            "gemini-nano-banana-3", vec![9], None, "2K", false);
        server.join().unwrap();
        if !(3..=6).contains(&n) {
            assert!(result.unwrap_err().contains("原生多图层"));
        } else {
            assert_eq!(result.unwrap(), (0..n).map(|i| vec![i]).collect::<Vec<_>>());
        }
    }
}

#[test]
fn nano_banana_native_outputs_keep_alpha_and_pair_svg_with_png() {
    use std::io::Write;
    use std::net::TcpListener;

    let mut png = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(1, 1, image::Rgba([24, 56, 78, 0])))
        .write_to(&mut png, image::ImageFormat::Png).unwrap();
    let png = png.into_inner();
    let mut opaque_png = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(1, 1, image::Rgb([24, 56, 78])))
        .write_to(&mut opaque_png, image::ImageFormat::Png).unwrap();
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><text>Poster</text></svg>"#;
    let b64 = base64::engine::general_purpose::STANDARD;
    let png_part = serde_json::json!({"inlineData": {"mimeType": "image/png", "data": b64.encode(&png)}});
    // Keep the header and IDAT length but cut the compressed pixels short.
    let idat = png.windows(4).position(|chunk| chunk == b"IDAT").unwrap();
    let truncated = serde_json::json!({"inlineData": {"mimeType": "image/png", "data": b64.encode(&png[..idat + 5])}});
    let opaque_part = serde_json::json!({"inlineData": {"mimeType": "image/png", "data": b64.encode(opaque_png.into_inner())}});
    let svg_part = serde_json::json!({"inlineData": {"mimeType": "image/svg+xml", "data": b64.encode(svg)}});
    let thought = serde_json::json!({"thought": true, "inlineData": {"mimeType": "image/png", "data": "ignored"}});

    for (format, parts, count, expected) in [
        ("transparent_png", vec![thought.clone(), png_part.clone()], 1, Ok(vec!["t-0.png"])),
        ("transparent_png", vec![truncated], 1, Err("PNG 无法读取")),
        ("layered_svg", vec![thought, svg_part, png_part.clone()], 2,
            Ok(vec!["t-0.png", "t-0.svg", "t-1.png", "t-1.svg"])),
        ("layered_svg", vec![png_part], 1, Err("未返回分层 SVG")),
        ("transparent_png", vec![opaque_part], 1, Err("没有透明通道")),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let response = serde_json::json!({"candidates": [{"content": {"parts": parts}}]}).to_string();
        let server = std::thread::spawn(move || {
            for _ in 0..count {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, body) = read_http_request(&mut stream);
                assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
                let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
                let config = &parsed["generationConfig"]["imageConfig"];
                if format == "transparent_png" {
                    assert_eq!(config["background"], "TRANSPARENT");
                } else {
                    assert_eq!(config["task"], "SVG_LAYERING");
                }
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{response}", response.len()).unwrap();
            }
        });

        let dir = std::env::temp_dir().join(format!("xm-native-{}", uuid::Uuid::new_v4()));
        let mut task = sample_task(serde_json::json!({"outputFormat": format, "n": count}));
        task.id = "t".into();
        task.model = "gemini-nano-banana-3".into();
        let result = execute(&format!("http://{address}"), "key", &task, &dir);
        server.join().unwrap();
        match expected {
            Err(message) => {
                assert!(result.unwrap_err().contains(message));
                assert!(std::fs::read_dir(&dir).unwrap().next().is_none());
            }
            Ok(files) => {
                let mut paths = result.unwrap();
                assert_eq!(paths.len(), files.len());
                if format == "layered_svg" {
                    // Workers publish in completion order. Verify each pair before sorting.
                    for pair in paths.chunks_exact(2) {
                        assert!(pair[0].ends_with(".png"));
                        assert_eq!(Path::new(&pair[0]).with_extension("svg"), Path::new(&pair[1]));
                    }
                    paths.sort();
                }
                for (path, file) in paths.iter().zip(files) {
                    assert_eq!(Path::new(path), dir.join(file));
                    let expected_bytes = if file.ends_with(".svg") { svg.as_slice() } else { png.as_slice() };
                    assert_eq!(std::fs::read(path).unwrap(), expected_bytes);
                    std::fs::remove_file(path).unwrap();
                }
            }
        }
        std::fs::remove_dir(dir).unwrap();
    }
}
