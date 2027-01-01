use super::*;
use crate::tasks::TaskStatus;

#[test]
fn reference_headers_do_not_default_to_png() {
    assert_eq!(reference_mime(b"\0\0\0\x18ftypmp42"), None);
    assert_eq!(reference_mime(b"ID3"), None);
    assert_eq!(reference_mime(b"\x89PNG\r\n\x1a\n"), Some("image/png"));
}

#[test]
fn image_timeout_depends_on_resolution_and_output_format() {
    let mut req = UnifiedImageRequest {
        model: "gemini-nano-banana-3", prompt: "test", kind: TaskKind::Text2Image,
        size: Some("2480x3312"), gemini_image_size: None, quality: None,
        output_format: None, count: 1, references: vec![], mask: None,
    };
    assert_eq!(image_request_timeout(&req).as_secs(), 600);
    req.gemini_image_size = Some("8K");
    assert_eq!(image_request_timeout(&req).as_secs(), 900);
    req.gemini_image_size = None;
    req.size = Some("8192x8192");
    assert_eq!(image_request_timeout(&req).as_secs(), 900);
    req.output_format = Some(ImageOutputFormat::LayeredSvg);
    assert_eq!(image_request_timeout(&req).as_secs(), 300);
}

#[test]
fn image_request_timeout_uses_a_chinese_reason() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!(
        "http://{}/images/generations",
        listener.local_addr().unwrap()
    );
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(50))
        .build()
        .unwrap();
    let Err(error) = read_image_response(client.post(url).send(), false, response_image_items) else {
        panic!("image request to an unresponsive listener should time out");
    };
    assert_eq!(error.message, "发送生图请求超时，请稍后重试。");
    assert!(!error.retryable_fallback);
}

fn sample_task(params: serde_json::Value) -> Task {
    Task {
        id: "t1".into(),
        kind: TaskKind::Text2Image,
        status: TaskStatus::Running,
        provider_id: "p1".into(),
        model: "gpt-image-1".into(),
        prompt: "一只猫".into(),
        params,
        reference_paths: vec![],
        result_paths: vec![],
        svg_paths: vec![],
        error: None,
        remote_id: None,
        attempts: 1,
        created_at: 0,
        updated_at: 0,
        started_at: Some(0),
        canvas_log_hidden: false,
        transfer_details: None,
    }
}

#[test]
fn builds_endpoints() {
    assert_eq!(
        endpoint("https://api.example.com", TaskKind::Text2Image),
        "https://api.example.com/v1/images/generations"
    );
    assert_eq!(
        endpoint("https://api.example.com/v1/", TaskKind::Image2Image),
        "https://api.example.com/v1/images/edits"
    );
    assert_eq!(
        models_endpoint("https://api.example.com/"),
        "https://api.example.com/v1/models"
    );
    assert_eq!(
        models_endpoint("https://api.example.com/v1"),
        "https://api.example.com/v1/models"
    );
    assert_eq!(
        models_endpoint("https://api.example.com/compatible-mode/v1/"),
        "https://api.example.com/compatible-mode/v1/models"
    );
}

#[test]
fn parses_and_classifies_model_catalog() {
    let models = parse_models(r#"{"data":[
        {"id":" gemini-3-pro-image-preview "},
        {"id":"gemini-3-pro-image-preview"},
        {"id":"gemini-nano-banana-3","supported_endpoint_types":["gemini"]},
        {"id":"nano-banana-3"},
        {"id":"claude-opus-5"},
        {"id":"provider/veo-3"},
        {"id":"text-embedding-3-small"},
        {"id":"gpt-custom","architecture":{"output_modalities":["text","image"]}},
        {"id":"vendor/custom","architecture":{"output_modalities":["audio"]}},
        {"id":"doubao-seedream-3-0-t2i"},
        {"id":"doubao-seedance-1-0-pro"},
        {"id":"jimeng-3.0"},
        {"id":"kuaishou-kling-v2"},
        {"id":"Magi2"},
        {"id":"Happywan"},
        {"id":"minimax-h3"},
        {"id":"muse-video"},
        {"id":"custom-art","supported_endpoint_types":["openai","image-generation"]},
        {"id":" "},
        {"id":"invalid,model"}
    ]}"#).unwrap();
    let actual: Vec<_> = models.iter().map(|model| (model.id.as_str(), &model.kind)).collect();
    assert_eq!(actual, vec![
        ("gemini-3-pro-image-preview", &ModelKind::Image),
        ("gemini-nano-banana-3", &ModelKind::Image),
        ("nano-banana-3", &ModelKind::Image),
        ("claude-opus-5", &ModelKind::Chat),
        ("provider/veo-3", &ModelKind::Video),
        ("text-embedding-3-small", &ModelKind::Other),
        ("gpt-custom", &ModelKind::Image),
        ("vendor/custom", &ModelKind::Other),
        ("doubao-seedream-3-0-t2i", &ModelKind::Image),
        ("doubao-seedance-1-0-pro", &ModelKind::Video),
        ("jimeng-3.0", &ModelKind::Image),
        ("kuaishou-kling-v2", &ModelKind::Video),
        ("Magi2", &ModelKind::Video),
        ("Happywan", &ModelKind::Video),
        ("minimax-h3", &ModelKind::Video),
        ("muse-video", &ModelKind::Video),
        ("custom-art", &ModelKind::Image),
    ]);
    assert!(parse_models(r#"{"data":[]}"#).unwrap().is_empty());
    assert!(parse_models(r#"{"error":{"message":"invalid token"}}"#).is_err());
    assert!(parse_models("<html>").is_err());
}

#[test]
fn requests_catalog_with_bearer_auth() {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut request = String::new();
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                break;
            }
            request.push_str(&line);
        }
        let body = r#"{"object":"list","data":[{"id":"gpt-image-1"}]}"#;
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        request
    });
    let result = fetch_models(&format!("http://{address}"), "test-key").unwrap();
    let request = server.join().unwrap().to_ascii_lowercase();
    assert!(request.starts_with("get /v1/models http/1.1\r\n"));
    assert!(request.contains("authorization: bearer test-key\r\n"));
    assert_eq!(result, vec![DiscoveredModel { specs: None, id: "gpt-image-1".into(), kind: ModelKind::Image }]);
}

#[test]
fn erase_sends_source_and_alpha_mask_as_separate_png_parts() {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let source = b"source-png-fixture".to_vec();
    let mask = b"mask-png-fixture".to_vec();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut headers = String::new();
        let mut length = 0;
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap();
            }
            headers.push_str(&line);
        }
        let mut received = vec![0; length];
        reader.read_exact(&mut received).unwrap();
        let payload = r#"{"data":[{"b64_json":"Zml4dHVyZS1yZXN1bHQ="}]}"#;
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{payload}", payload.len()).unwrap();
        (headers.to_ascii_lowercase(), String::from_utf8(received).unwrap())
    });

    let result = erase_marked_region(&format!("http://{address}"), "qa-key", "qa-image", source, mask).unwrap();
    let (headers, payload) = server.join().unwrap();
    assert!(headers.starts_with("post /v1/images/edits http/1.1\r\n"));
    assert!(headers.contains("authorization: bearer qa-key\r\n"));
    assert!(payload.contains("name=\"image\"; filename=\"source.png\"\r\nContent-Type: image/png\r\n\r\nsource-png-fixture"));
    assert!(payload.contains("name=\"mask\"; filename=\"mask.png\"\r\nContent-Type: image/png\r\n\r\nmask-png-fixture"));
    assert_eq!(result, b"fixture-result");
}

#[test]
fn builds_generation_body() {
    let t = sample_task(serde_json::json!({"size": "1024x1024", "n": 2, "extra": true}));
    let body = generation_body(&t);
    assert_eq!(body["model"], "gpt-image-1");
    assert_eq!(body["prompt"], "一只猫");
    assert_eq!(body["size"], "1024x1024");
    assert_eq!(body["n"], 2);
    assert!(body.get("extra").is_none());
}

#[test]
fn saves_base64_and_formats_errors() {
    let dir = std::env::temp_dir().join(format!("xm-img-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let client = Client::new();
    let raw = r#"{"data":[{"b64_json":"aGVsbG8="}]}"#;
    let out = save_response_images(&client, raw, &dir, "t9").unwrap();
    assert_eq!(out.len(), 1);
    assert_eq!(std::fs::read(&out[0]).unwrap(), b"hello");
    let _ = std::fs::remove_dir_all(&dir);

    let err = format_api_error(401, r#"{"error":{"message":"bad key"}}"#);
    assert_eq!(err, "接口返回 401：bad key");
}

#[test]
fn forbidden_html_does_not_show_page_source() {
    let message = format_api_error(403, " \n<!DOCTYPE html><title>网站防火墙</title>");
    assert!(message.contains("403") && !message.contains('<'));
    assert_eq!(format_api_error(403, r#"{"message":"模型未授权"}"#), "接口返回 403：模型未授权");
}

#[test]
fn pending_and_error_responses_do_not_resubmit_an_image_request() {
    let queued = r#"{"id":"task_mock","status":"queued"}"#;
    let pending = ProtocolError::parse(202, "接口未返回任何图片".into(), queued.into());
    assert!(pending.message.contains("查看原任务状态"));
    assert!(!pending.retryable_fallback);

    for body in [r#"{"error":"上游服务不可用"}"#, r#"{"message":"上游服务不可用"}"#] {
        let error = ProtocolError::parse(200, "接口未返回任何图片".into(), body.into());
        assert_eq!(error.message, "接口返回 200：上游服务不可用");
        assert!(!error.retryable_fallback);
    }
}

#[test]
fn builds_gemini_endpoints_and_image_configs() {
    assert_eq!(
        gemini_generate_content_endpoint("https://www.6789api.top", "nano-banana-2.1"),
        "https://www.6789api.top/v1beta/models/nano-banana-2.1:generateContent"
    );
    assert_eq!(
        gemini_generate_content_endpoint("https://www.6789api.top/v1/", "nano-banana-2.1"),
        "https://www.6789api.top/v1beta/models/nano-banana-2.1:generateContent"
    );
    assert_eq!(
        gemini_generate_content_endpoint("https://generativelanguage.googleapis.com/v1beta", "models/gemini-2.5-flash-image"),
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"
    );
    let google_url = gemini_generate_content_endpoint(
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "gemini-nano-banana-3",
    );
    assert_eq!(
        google_url,
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent",
    );
    let google_request = gemini_request(&Client::new(), &google_url, "key").build().unwrap();
    assert_eq!(google_request.headers()["x-goog-api-key"], "key");
    assert!(!google_request.headers().contains_key("authorization"));
    assert_eq!(
        gemini_generate_content_endpoint("https://proxy.example.com/custom/v1", "gemini-3-pro-image-preview"),
        "https://proxy.example.com/custom/v1beta/models/gemini-3-pro-image-preview:generateContent"
    );
    assert!(is_gemini_image_model("nano-banana-2.1"));
    assert!(is_gemini_image_model("gemini-3.1-flash-image-preview"));
    assert!(!is_gemini_image_model("gpt-image-2"));
    assert!(!is_gemini_image_model("doubao-seedream-3-0-t2i"));

    assert_eq!(infer_gemini_image_config(Some("4096x4096"), "nano-banana-2.1"), Some(("1:1".into(), "4K".into())));
    assert_eq!(infer_gemini_image_config(Some("2048x1152"), "nano-banana-2.1"), Some(("16:9".into(), "2K".into())));
    assert_eq!(infer_gemini_image_config(Some("1024x1536"), "nano-banana-2.1"), Some(("2:3".into(), "1K".into())));
    let model = "models/gemini-nano-banana-3";
    assert_eq!(infer_gemini_image_config(Some("8192x8192"), model), Some(("1:1".into(), "8K".into())));
    assert_eq!(infer_gemini_image_config(Some("2816x22528"), model), Some(("1:8".into(), "8K".into())));
    assert_eq!(infer_gemini_image_config(Some("1408x11264"), model), Some(("9:16".into(), "4K".into())));
    assert_eq!(infer_gemini_image_config(Some("8192x8192"), "nano-banana-2.1"), Some(("1:1".into(), "4K".into())));
}

pub(crate) fn read_http_request(stream: &mut std::net::TcpStream) -> (String, String) {
    use std::io::{BufRead, BufReader, Read};
    stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut reader = BufReader::new(stream);
    let mut headers = String::new();
    let mut length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
            break;
        }
        if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = value.trim().parse().unwrap_or(0);
        }
        headers.push_str(&line);
    }
    let mut body = vec![0u8; length];
    if length > 0 {
        reader.read_exact(&mut body).unwrap();
    }
    (headers, String::from_utf8_lossy(&body).into_owned())
}

mod canvas_edits;
mod layers;
mod protocols;
#[test]
fn seedream_multi_ref_uses_generations_json_and_recovers_from_4k_and_multi_count() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let mut seen_sizes = Vec::new();
        for step in 0..4 {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut stream);
            let first_line = headers.lines().next().unwrap_or("");
            assert!(
                first_line.starts_with("POST /v1/images/generations "),
                "unexpected route: {first_line}"
            );
            let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
            assert_eq!(parsed["model"], "seedream-5.5");
            assert!(parsed.get("quality").is_none(), "seedream must not receive quality");
            assert!(parsed.get("n").is_none(), "seedream must not receive n > 1");
            let refs = parsed["image"].as_array().expect("4 reference images array");
            assert_eq!(refs.len(), 4);
            assert!(refs[0].as_str().unwrap().starts_with("data:image/png;base64,"));

            let size = parsed["size"].as_str().unwrap_or("").to_string();
            seen_sizes.push(size.clone());
            if size == "4096x4096" {
                let err_body = r#"{"error":{"message":"请求参数不受支持。"}}"#;
                write!(
                    stream,
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{err_body}",
                    err_body.len()
                )
                .unwrap();
            } else {
                let b64 = base64::engine::general_purpose::STANDARD
                    .encode(format!("seedream-img-{step}").as_bytes());
                let ok_body = format!(r#"{{"data":[{{"b64_json":"{b64}"}}]}}"#);
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{ok_body}",
                    ok_body.len()
                )
                .unwrap();
            }
        }
        seen_sizes
    });

    let dir = std::env::temp_dir().join(format!("xm-seedream-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let png_bytes: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
    let mut ref_paths = Vec::new();
    for idx in 1..=4 {
        let p = dir.join(format!("ref-{idx}.png"));
        std::fs::write(&p, png_bytes).unwrap();
        ref_paths.push(p.to_string_lossy().into_owned());
    }

    let mut task = sample_task(serde_json::json!({
        "size": "4096x4096",
        "n": 2,
        "quality": "auto"
    }));
    task.kind = TaskKind::Image2Image;
    task.model = "seedream-5.5".into();
    task.reference_paths = ref_paths;

    let out = execute(&format!("http://{address}"), "k-seedream", &task, &dir).unwrap();
    let seen_sizes = server.join().unwrap();
    assert_eq!(seen_sizes.iter().filter(|s| *s == "4096x4096").count(), 2);
    assert_eq!(seen_sizes.iter().filter(|s| *s == "2048x2048").count(), 2);
    assert_eq!(out.len(), 2);
    let first = std::fs::read(&out[0]).unwrap();
    let second = std::fs::read(&out[1]).unwrap();
    assert_ne!(first, second);
    assert!(first.starts_with(b"seedream-img-") && second.starts_with(b"seedream-img-"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn clamps_4k_sizes_to_2k_and_filters_quality_by_model() {
    assert_eq!(clamp_size_to_2k("4096x4096").as_deref(), Some("2048x2048"));
    assert_eq!(clamp_size_to_2k("2048x2048"), None);
    assert_eq!(clamp_size_to_2k("1024x1024"), None);
    assert!(is_seedream_model("seedream-5.5"));
    assert!(is_seedream_model("doubao/doubao-seedream-4-5"));
    assert!(!is_seedream_model("gpt-image-2"));
    assert!(supports_openai_quality("gpt-image-2"));
    assert!(!supports_openai_quality("seedream-5.5"));
}

#[test]
fn gemini_transfer_records_one_post_and_separates_slow_body() {
    use std::io::Write;
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let (headers, body) = read_http_request(&mut stream);
        assert!(headers.starts_with("POST "));
        let payload: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(payload["contents"][0]["parts"][0]["inlineData"]["data"].as_str().unwrap().len(), 4 * 1024 * 1024);
        let data = base64::engine::general_purpose::STANDARD.encode(vec![42u8; 3 * 1024 * 1024]);
        let reply = serde_json::json!({"candidates":[{"content":{"parts":[{"inlineData":{"data":data}}]}}]}).to_string();
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", reply.len()).unwrap();
        stream.flush().unwrap();
        std::thread::sleep(Duration::from_millis(180));
        stream.write_all(reply.as_bytes()).unwrap();
        (body.len(), reply.len())
    });
    let dir = std::env::temp_dir().join(format!("xm-transfer-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let input = dir.join("private-reference.png");
    let mut payload = vec![37u8; 3 * 1024 * 1024];
    payload[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
    std::fs::write(&input, payload).unwrap();
    let mut task = sample_task(serde_json::json!({"n":1}));
    task.kind = TaskKind::Image2Image;
    task.model = "gemini-nano-banana-3".into();
    task.reference_paths.push(input.to_string_lossy().into_owned());
    let recording = transfer::Recording::start();
    let paths = execute(&format!("http://{address}"), "secret-fixture", &task, &dir).unwrap();
    let details = recording.finish().unwrap();
    let (sent, received) = server.join().unwrap();
    println!("POST {sent} bytes, response {received} bytes\n{details}");
    assert_eq!(paths.len(), 1);
    assert_eq!(std::fs::read(&paths[0]).unwrap(), vec![42u8; 3 * 1024 * 1024]);
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(details.matches("构建 Gemini 请求").count(), 1);
    assert_eq!(details.matches("4.00 MiB").count(), 2);
    assert!(details.contains("解码内嵌图片") && !details.contains("下载结果图"));
    assert!(!details.contains("secret-fixture") && !details.contains(&task.prompt) && !details.contains("private-reference"));
}

#[test]
fn gemini_url_result_measures_download_without_forwarding_credentials() {
    use std::io::Write;
    use std::net::TcpListener;
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for step in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, _) = read_http_request(&mut stream);
            let reply = if step == 0 {
                assert!(headers.starts_with("POST "));
                serde_json::json!({"candidates":[{"content":{"parts":[{"fileData":{
                    "fileUri":format!("http://{address}/image?private")
                }}]}}]}).to_string()
            } else {
                assert!(headers.starts_with("GET /image?private "));
                assert!(!headers.contains("secret-fixture"));
                "image bytes".to_string()
            };
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).unwrap();
        }
    });
    let dir = std::env::temp_dir().join(format!("xm-transfer-{}", uuid::Uuid::new_v4()));
    let mut task = sample_task(serde_json::json!({}));
    task.model = "gemini-nano-banana-3".into();
    let recording = transfer::Recording::start();
    let paths = execute(&format!("http://{address}"), "secret-fixture", &task, &dir).unwrap();
    let details = recording.finish().unwrap();
    server.join().unwrap();
    assert_eq!(std::fs::read(&paths[0]).unwrap(), b"image bytes");
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(details.matches("下载结果图").count(), 1);
    assert!(!details.contains("private") && !details.contains("解码内嵌图片"));
}
