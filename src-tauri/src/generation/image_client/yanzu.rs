use super::*;
use reqwest::blocking::RequestBuilder;
use std::io::Read;

fn request(
    client: &Client,
    base: &str,
    key: &str,
    req: &UnifiedImageRequest<'_>,
    id: &str,
) -> Result<RequestBuilder, String> {
    let post = if is_gemini_image_model(req.model) {
        client
            .post(gemini_generate_content_endpoint(base, req.model))
            .header("x-goog-api-key", key)
            .json(&build_gemini_payload(req, true))
    } else {
        let post = client.post(endpoint(base, req.kind)).bearer_auth(key);
        let quality = req.quality.filter(|_| supports_openai_quality(req.model));
        match req.kind {
            TaskKind::Text2Image => {
                let mut body = build_generation_payload(req.model, req.prompt, req.size, quality, Some(1));
                body["response_format"] = "url".into();
                post.json(&body)
            }
            TaskKind::Image2Image => {
                let field = if req.references.len() > 1 {
                    "image[]"
                } else {
                    "image"
                };
                post.multipart(build_unified_edit_form(req, req.size, quality, Some(1), field)?)
            }
            TaskKind::Video => return Err("视频任务不能使用图片接口".into()),
        }
    };
    Ok(post.header("Idempotency-Key", id))
}

// Resolve a duplicate receipt only against the original API base, never a response-supplied host.
fn original_id(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    if value["code"] != "LOOKUP_ORIGINAL_REQUEST" {
        return None;
    }
    let id = value["result_url"]
        .as_str()
        .and_then(|s| s.strip_prefix("/v1/images/results/"))
        .or_else(|| value["request_id"].as_str())?;
    layer_request_id(id).filter(|parsed| parsed == id)
}

pub(super) fn generate(
    client: &Client,
    base: &str,
    key: &str,
    req: &UnifiedImageRequest<'_>,
    task_id: &str,
    offset: usize,
) -> Result<Vec<ImageItem>, String> {
    let mut items = Vec::new();
    let parse = |text: &str| parse_gemini_images(text, false);
    // One image per operation. Retrying a persisted task reuses the same IDs.
    for index in offset..offset + req.count {
        let id = format!("{task_id}-{index}");
        let response = request(client, base, key, req, &id)?.send();
        let receipt = response
            .as_ref()
            .ok()
            .and_then(|r| r.headers().get("X-Oneapi-Request-Id")?.to_str().ok())
            .and_then(layer_request_id);
        let result = read_image_response(response, false, parse).or_else(|error| {
            let original = match error.status {
                Some(409) => original_id(&error.raw_body),
                None => receipt,
                _ => None,
            };
            let Some(original) = original else {
                return Err(error);
            };
            let url = format!("{}/images/results/{original}", api_prefix(base));
            read_image_response(client.get(url).bearer_auth(key).send(), false, parse)
        });
        let mut next = result.map_err(|error| format!("{}（彦祖请求号 {id}）", error.message))?;
        items.append(&mut next);
        if items.len() >= req.count {
            break;
        }
    }
    Ok(items)
}

fn download(raw: &str) -> Result<Vec<u8>, String> {
    const MAX: u64 = 128 * 1024 * 1024;
    let url = reqwest::Url::parse(raw)
        .ok()
        .filter(|url| url.scheme() == "https" && crate::commerce_browser::is_public_fetch_url(url, None))
        .ok_or("图片地址必须是公网 HTTPS 链接")?;
    let client = crate::network::blocking()
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "初始化图片下载失败")?;
    let response = client.get(url).send().map_err(|_| "下载图片失败")?;
    if !response.status().is_success() {
        return Err(format!("下载图片返回 HTTP {}", response.status()));
    }
    let mut bytes = Vec::new();
    response
        .take(MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "读取图片失败")?;
    if bytes.len() > MAX as usize {
        return Err("图片超过 128 MiB".into());
    }
    image::load_from_memory(&bytes).map_err(|_| "返回的图片无法解码")?;
    Ok(bytes)
}

pub(super) fn image_bytes(item: &ImageItem) -> Result<Vec<u8>, String> {
    resolve_image(item, download)
}

fn resolve_image(
    item: &ImageItem,
    mut fetch: impl FnMut(&str) -> Result<Vec<u8>, String>,
) -> Result<Vec<u8>, String> {
    if let Some(data) = item.b64_json.as_deref().filter(|s| !s.trim().is_empty()) {
        return base64::engine::general_purpose::STANDARD
            .decode(data.trim())
            .map_err(|_| "图片编码无效".into());
    }
    let url = item.url.as_deref().ok_or("结果项缺少图片链接或内嵌图片")?;
    fetch(url).or_else(|error| match item.fallback_url.as_deref() {
        Some(backup) if backup != url => fetch(backup),
        _ => Err(error),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const BASE: &str = "https://api.yanzuai.xyz/v1";

    fn example(model: &str) -> UnifiedImageRequest<'_> {
        UnifiedImageRequest {
            model,
            prompt: "test",
            kind: TaskKind::Text2Image,
            size: Some("1024x1024"),
            gemini_image_size: None,
            quality: Some("medium"),
            output_format: None,
            count: 1,
            references: Vec::new(),
            mask: None,
        }
    }

    #[test]
    fn catalog_preserves_exact_ids_and_modalities() {
        assert_eq!(models_endpoint(BASE), "https://api.yanzuai.xyz/v1/models");
        assert_eq!(
            models_endpoint("https://api.yanzuai.xyz/personal/v1"),
            "https://api.yanzuai.xyz/personal/v1/models"
        );
        assert_eq!(
            crate::chat_client::chat_endpoint(BASE),
            "https://api.yanzuai.xyz/v1/chat/completions"
        );
        let catalog = parse_models(
            r#"{"data":[{"id":"M-HappyWan"},{"id":"M-MiniMax-H3"},
            {"id":"yanzu-minimax-h3"},{"id":"seedance-2.6-flash-deal-T"},{"id":"M-Seedance-2.5-480p-Full"},
            {"id":"Seedream-5-pro"},{"id":"nano-banana-2.1"},{"id":"gpt-6.2-astra-ultrafast"}]}"#,
        )
        .unwrap();
        assert_eq!(catalog[3].id, "seedance-2.6-flash-deal-T");
        use ModelKind::*;
        assert_eq!(
            catalog.iter().map(|m| m.kind).collect::<Vec<_>>(),
            [Video, Video, Video, Video, Video, Image, Image, Chat]
        );
    }

    #[test]
    fn routes_images_and_native_gemini_without_cross_protocol_retries() {
        let client = Client::new();
        assert_eq!(
            infer_gemini_image_config(Some("8192x8192"), "nano-banana-3"),
            Some(("1:1".into(), "8K".into()))
        );
        for model in [
            "Seedream-5.5",
            "gpt-image-2.6-flare",
            "nano-banana-2.1",
            "gemini-3-pro-image-preview",
        ] {
            let built = request(&client, BASE, "test-key", &example(model), "unique-id")
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(built.headers()["idempotency-key"], "unique-id");
            let body: Value = serde_json::from_slice(built.body().unwrap().as_bytes().unwrap()).unwrap();
            if model.contains("banana") || model.starts_with("gemini") {
                assert_eq!(
                    built.url().path(),
                    format!("/v1beta/models/{model}:generateContent")
                );
                assert_eq!(built.headers()["x-goog-api-key"], "test-key");
                assert!(built.headers().get("authorization").is_none());
                assert_eq!(body["generationConfig"]["imageConfig"]["imageSize"], "1K");
            } else {
                assert_eq!(built.url().path(), "/v1/images/generations");
                assert_eq!(built.headers()["authorization"], "Bearer test-key");
                assert_eq!(body["model"], model);
                assert_eq!(body["n"], 1);
                assert_eq!(body["response_format"], "url");
                assert_eq!(body.get("quality").is_some(), model.starts_with("gpt-"));
            }
        }
    }

    #[test]
    fn seedream_edits_keep_order_and_field_name() {
        let mut req = example("Seedream-5.5");
        req.kind = TaskKind::Image2Image;
        for (index, name) in ["left.jpg", "right.jpg"].iter().enumerate() {
            req.references.push(ReferenceImage {
                bytes: vec![65],
                file_name: name.to_string(),
                mime: "image/jpeg",
            });
            let mut built = request(&Client::new(), BASE, "test-key", &req, "unique-id")
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(built.url().path(), "/v1/images/edits");
            let body = std::str::from_utf8(built.body_mut().as_mut().unwrap().buffer().unwrap()).unwrap();
            assert!(!body.contains("quality"));
            if index == 0 {
                assert!(body.contains("name=\"image\""));
            } else {
                assert_eq!(body.matches("name=\"image[]\"").count(), 2);
                assert!(body.find("left.jpg").unwrap() < body.find("right.jpg").unwrap());
            }
        }
    }

    #[test]
    fn reads_fallback_per_item_and_ignores_thoughts_and_text_links() {
        let items = parse_gemini_images(
            r#"{"candidates":[{"content":{"parts":[
            {"thought":true,"inlineData":{"data":"YQ=="}},{"text":"![fake](https://bad.test/a.png)"},
            {"fileData":{"mimeType":"audio/mpeg","fileUri":"https://img.test/skip"}},
            {"fileData":{"fileUri":"https://img.test/a","fallbackUri":"https://img.test/b"}},
            {"file_data":{"file_uri":"https://img.test/c","fallback_uri":"https://img.test/d"}},
            {"inline_data":{"data":"Yg=="}}]}}]}"#,
            false,
        )
        .unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].fallback_url.as_deref(), Some("https://img.test/b"));
        assert_eq!(items[1].fallback_url.as_deref(), Some("https://img.test/d"));
        let mut urls = Vec::new();
        let bytes = resolve_image(&items[0], |url| {
            urls.push(url.to_owned());
            if url.ends_with("/a") {
                Err("expired".into())
            } else {
                Ok(vec![1])
            }
        })
        .unwrap();
        assert_eq!(urls, ["https://img.test/a", "https://img.test/b"]);
        assert_eq!(bytes, vec![1]);
        resolve_image(&items[1], |url| {
            assert_eq!(url, "https://img.test/c");
            Ok(vec![2])
        })
        .unwrap();
        assert_eq!(image_bytes(&items[2]).unwrap(), b"b");
        let data = response_image_items(
            r#"{"data":[{"url":"http://127.0.0.1","fallback_url":"https://localhost/a"}]}"#,
        )
        .unwrap();
        assert!(image_bytes(&data[0]).is_err());
        assert_eq!(
            original_id(r#"{"code":"LOOKUP_ORIGINAL_REQUEST","result_url":"/v1/images/results/abc-123"}"#)
                .as_deref(),
            Some("abc-123")
        );
        assert_eq!(
            original_id(r#"{"code":"LOOKUP_ORIGINAL_REQUEST","result_url":"https://other.test/abc"}"#),
            None
        );
    }

    #[test]
    fn duplicate_image_submission_recovers_original_with_a_get() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (expected, status, body) in [
                (
                    "POST /v1/images/generations ",
                    409,
                    r#"{"code":"LOOKUP_ORIGINAL_REQUEST","result_url":"/v1/images/results/original-001"}"#,
                ),
                (
                    "GET /v1/images/results/original-001 ",
                    200,
                    r#"{"data":[{"b64_json":"YQ=="}]}"#,
                ),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, _) = crate::image_client::tests::read_http_request(&mut stream);
                assert!(headers.starts_with(expected));
                let lower = headers.to_lowercase();
                assert!(lower.contains("authorization: bearer test-key"));
                if expected.starts_with("POST") {
                    assert!(lower.contains("idempotency-key: test-task-0"));
                }
                write!(
                    stream,
                    "HTTP/1.1 {status} Status\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        let client = Client::builder().no_proxy().build().unwrap();
        let items = generate(&client, &base, "test-key", &example("Seedream-5.5"), "test-task", 0).unwrap();
        assert_eq!(image_bytes(&items[0]).unwrap(), b"a");
        server.join().unwrap();
    }
}
