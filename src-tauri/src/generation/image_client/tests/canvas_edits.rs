use super::*;

#[test]
fn expansion_keeps_continuous_model_output_when_the_subject_moves() {
    use std::{fs, io::Write, net::TcpListener};
    use image::{Rgba, RgbaImage};

    let dir = std::env::temp_dir().join(format!("xm-expand-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("source.png");
    // A sloping sleeve crosses both vertical joins. The model moved it by six pixels.
    let pixel = |x: u32, y: u32| {
        if (x / 4 + 10..x / 4 + 36).contains(&y) { Rgba([33, 40, 50, 255u8]) }
        else { Rgba([232, 233, 234, 255]) }
    };
    let source = RgbaImage::from_fn(100, 120, |x, y| pixel(x + 36, y + 6));
    source.save(&path).unwrap();
    let generated = RgbaImage::from_fn(160, 120, pixel);
    let mut png = Cursor::new(Vec::new());
    generated.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let result = base64::engine::general_purpose::STANDARD.encode(png.into_inner());

    for model in ["seedream-5.5", "gemini-nano-banana-3"] {
        let gemini = is_gemini_image_model(model);
        let response = if gemini {
            serde_json::json!({"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":result}}]}}]})
        } else {
            serde_json::json!({"data":[{"b64_json":result}]})
        }.to_string();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_http_request(&mut stream);
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
            request
        });
        let mut task = sample_task(serde_json::json!({
            "size": "160x120", "canvasExpansion": {
                "margins": {"left":36, "right":24, "top":0, "bottom":0}, "resolution":160
            }
        }));
        task.kind = TaskKind::Image2Image;
        task.model = model.into();
        task.reference_paths.push(path.to_string_lossy().into_owned());
        let files = crate::canvas_nodes::run_expansion_task(
            &format!("http://{address}"), "test-key", &task, &dir,
        ).unwrap();
        let (headers, body) = server.join().unwrap();
        let body: serde_json::Value = serde_json::from_str(&body).unwrap();
        let reference = if gemini {
            assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
            assert_eq!(body["generationConfig"]["imageConfig"]["aspectRatio"], "4:3");
            let parts = body["contents"][0]["parts"].as_array().unwrap();
            assert_eq!(parts.len(), 2);
            parts[0]["inlineData"]["data"].as_str().unwrap()
        } else {
            assert!(headers.starts_with("POST /v1/images/generations "));
            assert_eq!(body["size"], "160x120");
            assert!(body.get("mask").is_none());
            assert!(body["prompt"].as_str().unwrap().contains("左侧补 36、右侧补 24、上方补 0、下方补 0"));
            body["image"].as_str().unwrap().strip_prefix("data:image/png;base64,").unwrap()
        };
        let bytes = base64::engine::general_purpose::STANDARD.decode(reference).unwrap();
        let padded = image::load_from_memory(&bytes).unwrap().into_rgba8();
        assert_eq!(padded.dimensions(), (160, 120));
        assert_eq!(padded.get_pixel(35, 0)[3], 0);
        assert_eq!(padded.get_pixel(136, 119)[3], 0);
        assert_eq!(image::imageops::crop_imm(&padded, 36, 0, 100, 120).to_image(), source);
        assert_eq!(image::open(&files[0]).unwrap().into_rgba8(), generated);
        fs::remove_file(&files[0]).unwrap();
    }
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn smart_edit_sends_adaptive_ratio_and_resolution_to_gemini() {
    use std::fs;
    use std::io::Write;
    use std::net::TcpListener;

    let working_dir = std::env::temp_dir().join(format!("xm-smart-edit-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&working_dir).unwrap();
    let source = working_dir.join("source.png");
    image::RgbImage::new(160, 120).save(&source).unwrap();
    let mut generated = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(image::RgbImage::new(240, 320))
        .write_to(&mut generated, image::ImageFormat::Png).unwrap();
    let response = serde_json::json!({"candidates": [{"content": {"parts": [{"inlineData": {
        "mimeType": "image/png", "data": base64::engine::general_purpose::STANDARD.encode(generated.into_inner()),
    }}]}}]}).to_string();

    for (size, resolution, expected_ratio, expected_size, expected_dimensions) in [
        ("3312x2480", Some("4K"), "4:3", serde_json::json!("4K"), (3312, 2480)),
        ("2880x2880", Some("4K"), "1:1", serde_json::json!("4K"), (2880, 2880)),
        ("auto", None, "4:3", serde_json::Value::Null, (320, 240)),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let response = response.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (headers, body) = read_http_request(&mut stream);
            assert!(headers.starts_with("POST /v1beta/models/gemini-nano-banana-3:generateContent "));
            let body: serde_json::Value = serde_json::from_str(&body).unwrap();
            let config = &body["generationConfig"]["imageConfig"];
            assert_eq!(config["aspectRatio"], expected_ratio);
            assert_eq!(config["imageSize"], expected_size);
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
        });

        let mut task = sample_task(serde_json::json!({
            "size": size, "canvasSmartEdit": { "regions": [], "resolution": resolution },
        }));
        task.kind = TaskKind::Image2Image;
        task.model = "gemini-nano-banana-3".into();
        task.reference_paths.push(source.to_string_lossy().into_owned());
        let result = crate::canvas_nodes::run_smart_edit_task(
            &format!("http://{address}"), "test-key", &task, &working_dir,
        ).unwrap();
        assert_eq!(image::image_dimensions(&result[0]).unwrap(), expected_dimensions);
        fs::remove_file(&result[0]).unwrap();
        server.join().unwrap();
    }
    fs::remove_file(source).unwrap();
    fs::remove_dir(working_dir).unwrap();
}
