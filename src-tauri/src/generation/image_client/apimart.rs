use super::*;
use serde_json::{Value, json};
use std::time::Instant;

// https://apimart.ai/model/nano-banana-3
pub(super) fn supports(base: &str, model: &str) -> bool {
    is_nano_banana_3(model)
        && reqwest::Url::parse(base.trim())
            .is_ok_and(|url| matches!(url.host_str(), Some("api.apimart.ai" | "apimart.ai")))
}

fn payload(req: &UnifiedImageRequest<'_>) -> Result<Value, String> {
    let (ratio, resolution) = infer_image_config(req.size, req.model, true)
        .unwrap_or_else(|| ("auto".into(), "1K".into()));
    let resolution = req.gemini_image_size.unwrap_or(&resolution);
    let limit = if resolution == "8K" { 1 } else { 4 };
    if req.count > limit {
        return Err(format!(
            "APIMart Nano Banana 3 在 {resolution} 下每次最多生成 {limit} 张图片"
        ));
    }
    let mut body = json!({
        "model": "gemini-nano-banana-3", "prompt": req.prompt,
        "size": ratio, "resolution": resolution, "n": req.count
    });
    if !req.references.is_empty() {
        if req.references.len() > 14 {
            return Err("APIMart Nano Banana 3 最多支持 14 张参考图".into());
        }
        body["image_urls"] = Value::Array(
            req.references
                .iter()
                .map(|r| {
                    let data = base64::engine::general_purpose::STANDARD.encode(&r.bytes);
                    Value::String(format!("data:{};base64,{data}", r.mime))
                })
                .collect(),
        );
    }
    Ok(body)
}

fn read(response: reqwest::blocking::Response) -> Result<Value, String> {
    let status = response.status();
    let text = response
        .text()
        .map_err(|e| image_network_error("读取 APIMart 响应", e))?;
    if !status.is_success() {
        return Err(format_api_error(status.as_u16(), &text));
    }
    let value: Value = serde_json::from_str(&text).map_err(|_| "APIMart 响应格式异常")?;
    if !value["error"].is_null() || value["data"].is_null() {
        return Err(api_error_message(&text).unwrap_or_else(|| "APIMart 未返回任务数据".into()));
    }
    Ok(value)
}

fn result(task: &Value) -> Result<Option<Vec<ImageItem>>, String> {
    match task["status"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "submitted" | "pending" | "queued" | "processing" | "running" | "in_progress" => Ok(None),
        "cancelled" | "canceled" => Err("平台已取消任务".into()),
        "failed" => {
            Err(api_error_message(&task.to_string()).unwrap_or_else(|| "平台生图失败".into()))
        }
        "completed" => {
            let mut items = Vec::new();
            for image in task["result"]["images"].as_array().into_iter().flatten() {
                let urls = &image["url"];
                let url = urls
                    .as_str()
                    .or_else(|| urls[0].as_str())
                    .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
                    .ok_or("任务已完成，但图片链接无效")?;
                items.push(ImageItem {
                    url: Some(url.into()),
                    b64_json: None,
                    mime_type: None,
                    fallback_url: None,
                });
            }
            if items.is_empty() {
                return Err("任务已完成，但平台未返回图片".into());
            }
            Ok(Some(items))
        }
        _ => Err("无法识别平台任务状态，请查看平台任务记录".into()),
    }
}

pub(super) fn generate(
    client: &Client,
    base: &str,
    key: &str,
    req: &UnifiedImageRequest<'_>,
) -> Result<Vec<ImageItem>, String> {
    let prefix = api_prefix(base);
    let response = client
        .post(format!("{prefix}/images/generations"))
        .bearer_auth(key)
        .json(&payload(req)?)
        .send()
        .map_err(|e| image_network_error("提交 APIMart 生图任务", e))?;
    let submission = read(response)?;
    let id = submission["data"][0]["task_id"]
        .as_str()
        .filter(|id| {
            !id.is_empty()
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
        .ok_or("APIMart 未返回有效任务编号，请先核对平台任务记录，避免重复扣费")?;
    // Once submitted, retry only the read-only status request.
    let deadline = Instant::now() + image_request_timeout(req);
    let url = format!("{prefix}/tasks/{id}");
    let context = |msg: String| format!("APIMart 任务 {id}：{msg}");
    let mut errors = 0;
    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let response = client
            .get(&url)
            .bearer_auth(key)
            .timeout(remaining.min(Duration::from_secs(30)))
            .send();
        let transient = match &response {
            Ok(r) => r.status().is_server_error() || r.status().as_u16() == 429,
            Err(_) => true,
        };
        if transient && errors < 3 {
            errors += 1;
        } else {
            let response = response.map_err(|e| context(image_network_error("查询任务", e)))?;
            let value = read(response).map_err(context)?;
            if let Some(items) = result(&value["data"]).map_err(context)? {
                return Ok(items);
            }
            errors = 0;
        }
        std::thread::sleep(
            Duration::from_secs(4).min(deadline.saturating_duration_since(Instant::now())),
        );
    }
    Err(context(
        "查询超时，平台可能仍在生成，请先查看任务记录，避免重复扣费".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image_client::tests::read_http_request;
    use std::{io::Write, net::TcpListener};

    fn request() -> UnifiedImageRequest<'static> {
        UnifiedImageRequest {
            model: "gemini-nano-banana-3",
            prompt: "test",
            kind: TaskKind::Text2Image,
            size: Some("2480x3312"),
            gemini_image_size: None,
            quality: None,
            output_format: None,
            count: 1,
            references: vec![],
            mask: None,
        }
    }

    #[test]
    fn scope_and_references() {
        let mut req = request();
        assert!(supports("https://api.apimart.ai/v1/", req.model));
        assert!(!supports("https://api.apimart.ai.example.org", req.model));
        assert!(!supports("https://api.apimart.ai", "gpt-image-2"));
        req.kind = TaskKind::Image2Image;
        req.references.push(ReferenceImage {
            bytes: vec![1],
            file_name: "a.png".into(),
            mime: "image/png",
        });
        req.size = Some("512x2048");
        let body = payload(&req).unwrap();
        assert_eq!(body["image_urls"][0], "data:image/png;base64,AQ==");
        assert_eq!(body["size"], "1:4");
        req.size = Some("8192x8192");
        req.count = 2;
        assert!(payload(&req).is_err());
    }

    #[test]
    fn terminal_states() {
        let failure = json!({"status":"failed","error":{"message":"limit reached"}});
        assert_eq!(result(&failure).err().unwrap(), "limit reached");
        for status in ["cancelled", "canceled", "completed", ""] {
            assert!(result(&json!({"status":status})).is_err());
        }
        let task = json!({"status":"completed","result":{"images":[{"url":["https://example.org/a"]},{"url":"https://example.org/b"}]}});
        assert_eq!(result(&task).unwrap().unwrap().len(), 2);
    }

    #[test]
    fn submits_once_polls_and_downloads_without_credentials() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let done = json!({"data":{"status":"completed","result":{"images":[{"url":[format!("http://{addr}/output.png")]}]}}});
            for (index, body) in [
                json!({"data":[{"status":"submitted","task_id":"task_123"}]}).to_string(),
                json!({"data":{"status":"processing"}}).to_string(),
                done.to_string(),
                "image bytes".into(),
            ]
            .into_iter()
            .enumerate()
            {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, data) = read_http_request(&mut stream);
                assert_eq!(
                    headers
                        .to_lowercase()
                        .contains("authorization: bearer test-key"),
                    index < 3
                );
                match index {
                    0 => {
                        assert!(headers.starts_with("POST /v1/images/generations "));
                        let payload: Value = serde_json::from_str(&data).unwrap();
                        assert_eq!(payload["size"], "3:4");
                        assert_eq!(payload["resolution"], "4K");
                        assert!(payload.get("image_urls").is_none());
                    }
                    1 | 2 => assert!(headers.starts_with("GET /v1/tasks/task_123 ")),
                    _ => assert!(headers.starts_with("GET /output.png ")),
                }
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        let client = Client::builder()
            .no_proxy()
            .resolve("api.apimart.ai", addr)
            .build()
            .unwrap();
        let items = execute_with_protocol_fallback(
            &client,
            &format!("http://api.apimart.ai:{}", addr.port()),
            "test-key",
            request(),
        )
        .unwrap();
        assert_eq!(
            image_item_bytes(&client, &items[0]).unwrap(),
            b"image bytes"
        );
        server.join().unwrap();
    }
}
