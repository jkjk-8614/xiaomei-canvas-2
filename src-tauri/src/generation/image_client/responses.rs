use super::*;

fn item_from_data_or_url(raw: &str) -> Option<ImageItem> {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '<' | '>' | ')' | ']'));
    if let Some(rest) = trimmed.strip_prefix("data:image/")
        && let Some((subtype, b64_part)) = rest.split_once(";base64,")
    {
        let cleaned: String = b64_part.chars().filter(|c| !c.is_whitespace()).collect();
        if !cleaned.is_empty() {
            return Some(ImageItem {
                b64_json: Some(cleaned),
                url: None,
                fallback_url: None,
                mime_type: Some(format!("image/{subtype}")),
            });
        }
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(ImageItem {
            b64_json: None,
            url: Some(trimmed.to_string()),
            fallback_url: None,
            mime_type: None,
        });
    }
    None
}

fn extract_images_from_text(text: &str, out: &mut Vec<ImageItem>) {
    let mut cursor = text;
    while let Some(pos) = cursor.find("data:image/") {
        let rest = &cursor[pos..];
        let Some(marker) = rest.find(";base64,") else {
            cursor = &rest["data:image/".len()..];
            continue;
        };
        let b64_start = marker + ";base64,".len();
        let after = &rest[b64_start..];
        let end = after
            .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '\r' | '\n')))
            .unwrap_or(after.len());
        let cleaned: String = after[..end].chars().filter(|c| !c.is_whitespace()).collect();
        if !cleaned.is_empty() {
            out.push(ImageItem {
                b64_json: Some(cleaned),
                url: None,
                fallback_url: None,
                mime_type: None,
            });
        }
        cursor = &after[end..];
    }

    let mut md_cursor = text;
    while let Some(start) = md_cursor.find("![") {
        let rest = &md_cursor[start + 2..];
        let Some(mid) = rest.find("](") else {
            break;
        };
        let url_part = &rest[mid + 2..];
        let Some(end) = url_part.find(')') else {
            break;
        };
        let candidate = url_part[..end].trim();
        if !candidate.starts_with("data:image/")
            && let Some(item) = item_from_data_or_url(candidate)
        {
            out.push(item);
        }
        md_cursor = &url_part[end + 1..];
    }

    if out.is_empty() {
        for token in text.split_whitespace() {
            if let Some(item) = item_from_data_or_url(token) {
                out.push(item);
            }
        }
    }
}

fn gemini_part_mime(part: &serde_json::Value) -> Option<String> {
    part.get("mimeType").or_else(|| part.get("mime_type"))
        .and_then(|mime| mime.as_str()).map(str::to_owned)
}

pub(super) fn layer_request_id(raw: &str) -> Option<String> {
    let id: String = raw.trim_start().chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(128).collect();
    (!id.is_empty()).then_some(id)
}

pub(super) fn layer_error_is_503(text: &str) -> bool {
    text.contains("status_code=503") || text.contains("generation service temporarily unavailable")
}

pub(super) fn layer_unavailable(detail: &str) -> String {
    let mut message = "平台生成服务暂不可用（503）。请切换生图平台或稍后再试，重试前先核对平台任务记录。".to_string();
    if let Some(id) = ["request id:", "request_id:", "request_id="].iter()
        .find_map(|key| detail.split_once(key).and_then(|(_, s)| layer_request_id(s)))
    {
        message.push_str(&format!(" 请求编号 {id}"));
    }
    message
}

const INCOMPLETE_LAYERS: &str = "分层响应不完整，请先查看平台任务记录，避免重复扣费。";

fn append_layer_chunk(chunk: &serde_json::Value, items: &mut Vec<ImageItem>) -> Result<(), String> {
    if let Some(error) = chunk.get("error").filter(|v| !v.is_null()) {
        let detail = error["message"].as_str().or_else(|| error.as_str()).unwrap_or("");
        let code = &error["code"];
        if code == 503 || code == "503" || layer_error_is_503(detail) {
            return Err(layer_unavailable(detail));
        }
        let code = code.as_u64().unwrap_or_default();
        return Err(format!("分层流返回错误（{code}），请先查看平台任务记录，避免重复扣费。"));
    }
    for candidate in chunk["candidates"].as_array().into_iter().flatten() {
        if let Some(reason) = candidate["finishReason"].as_str()
            && reason != "STOP"
        {
            return Err(format!("分层输出提前结束（{reason}）"));
        }
    }
    collect_gemini_images(chunk, items, true);
    Ok(())
}

pub(super) fn read_layer_events(mut reader: impl std::io::BufRead) -> Result<Vec<ImageItem>, String> {
    let mut items = Vec::new();
    let mut event = String::new();
    let mut line = String::new();
    loop {
        line.clear();
        let eof = reader.read_line(&mut line).map_err(|_| INCOMPLETE_LAYERS)? == 0;
        let line = line.trim_end_matches(['\r', '\n']);
        if let Some(data) = line.strip_prefix("data:") {
            event.push_str(data.trim_start());
            event.push('\n');
        } else if line.is_empty() && !event.is_empty() {
            if event.trim() == "[DONE]" {
                break;
            }
            let chunk = serde_json::from_str(&event).map_err(|_| {
                if layer_error_is_503(&event) { layer_unavailable(&event) }
                else { INCOMPLETE_LAYERS.to_string() }
            })?;
            append_layer_chunk(&chunk, &mut items)?;
            event.clear();
        }
        if eof { break; }
    }
    if items.is_empty() { Err(INCOMPLETE_LAYERS.into()) } else { Ok(items) }
}

pub(super) fn extract_layer_response(body: &str) -> Result<Vec<ImageItem>, String> {
    let body = body.trim_start();
    if body.starts_with('{') {
        return extract_gemini_images(body);
    }
    if body.starts_with('[') {
        let chunks: Vec<serde_json::Value> = serde_json::from_str(body).map_err(|_| INCOMPLETE_LAYERS)?;
        let mut items = Vec::new();
        for chunk in &chunks {
            append_layer_chunk(chunk, &mut items)?;
        }
        return Ok(items);
    }
    if body.starts_with("status_code=503") {
        return Err(layer_unavailable(body));
    }
    read_layer_events(Cursor::new(body))
}

pub(super) fn extract_gemini_images(body: &str) -> Result<Vec<ImageItem>, String> {
    parse_gemini_images(body, true)
}

pub(super) fn parse_gemini_images(body: &str, include_text: bool) -> Result<Vec<ImageItem>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;

    if value.get("data").and_then(|d| d.as_array()).is_some()
        && let Ok(items) = response_image_items(body)
    {
        return Ok(items);
    }

    let mut items = Vec::new();
    collect_gemini_images(&value, &mut items, include_text);
    if items.is_empty() {
        if let Some(reason) = value["candidates"][0]["finishReason"].as_str()
            && !reason.eq_ignore_ascii_case("STOP")
        {
            return Err(format!("模型未返回图片（finishReason: {reason}）"));
        }
        return Err("接口未返回任何图片".into());
    }
    Ok(items)
}

fn collect_gemini_images(value: &serde_json::Value, items: &mut Vec<ImageItem>, include_text: bool) {
    if let Some(candidates) = value.get("candidates").and_then(|v| v.as_array()) {
        for candidate in candidates {
            let Some(parts) = candidate
                .get("content")
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.as_array())
            else {
                continue;
            };
            for part in parts {
                if part.get("thought").and_then(|value| value.as_bool()) == Some(true) {
                    continue;
                }
                if let Some(inline) = part.get("inlineData").or_else(|| part.get("inline_data"))
                    && (include_text || gemini_part_mime(inline).is_none_or(|mime| mime.starts_with("image/")))
                    && let Some(data) = inline.get("data").and_then(|d| d.as_str())
                {
                    let cleaned: String = data.chars().filter(|c| !c.is_whitespace()).collect();
                    if !cleaned.is_empty() {
                        items.push(ImageItem {
                            b64_json: Some(cleaned),
                            url: None,
                            fallback_url: None,
                            mime_type: gemini_part_mime(inline),
                        });
                    }
                }
                if let Some(file_data) = part.get("fileData").or_else(|| part.get("file_data"))
                    && (include_text || gemini_part_mime(file_data).is_none_or(|mime| mime.starts_with("image/")))
                    && let Some(uri) = file_data
                        .get("fileUri")
                        .or_else(|| file_data.get("file_uri"))
                        .and_then(|u| u.as_str())
                    && let Some(mut item) = item_from_data_or_url(uri)
                {
                    item.mime_type = gemini_part_mime(file_data).or(item.mime_type);
                    item.fallback_url = file_data.get("fallbackUri").or_else(|| file_data.get("fallback_uri"))
                        .and_then(|value| value.as_str()).map(str::to_owned);
                    items.push(item);
                }
                if include_text && let Some(text) = part.get("text").and_then(|t| t.as_str()) {
                    extract_images_from_text(text, items);
                }
            }
        }
    }

}

pub(super) fn extract_chat_images(body: &str) -> Result<Vec<ImageItem>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;
    let mut items = Vec::new();

    if let Some(choices) = value.get("choices").and_then(|v| v.as_array()) {
        for choice in choices {
            let Some(message) = choice.get("message") else {
                continue;
            };
            if let Some(images) = message.get("images").and_then(|v| v.as_array()) {
                for entry in images {
                    if let Some(raw) = entry.as_str() {
                        if let Some(item) = item_from_data_or_url(raw) {
                            items.push(item);
                        }
                    } else if let Some(b64) = entry.get("b64_json").and_then(|v| v.as_str()) {
                        items.push(ImageItem {
                            b64_json: Some(b64.trim().to_string()),
                            url: None,
                            fallback_url: None,
                            mime_type: None,
                        });
                    } else if let Some(raw) = entry
                        .get("image_url")
                        .and_then(|v| v.get("url").or(Some(v)))
                        .and_then(|v| v.as_str())
                        .or_else(|| entry.get("url").and_then(|v| v.as_str()))
                        && let Some(item) = item_from_data_or_url(raw)
                    {
                        items.push(item);
                    }
                }
            }
            match message.get("content") {
                Some(serde_json::Value::String(text)) => extract_images_from_text(text, &mut items),
                Some(serde_json::Value::Array(parts)) => {
                    for part in parts {
                        if let Some(b64) = part.get("b64_json").and_then(|v| v.as_str()) {
                            items.push(ImageItem {
                                b64_json: Some(b64.trim().to_string()),
                                url: None,
                                fallback_url: None,
                                mime_type: None,
                            });
                        } else if let Some(raw) = part
                            .get("image_url")
                            .and_then(|v| v.get("url").or(Some(v)))
                            .and_then(|v| v.as_str())
                            .or_else(|| part.get("url").and_then(|v| v.as_str()))
                            && let Some(item) = item_from_data_or_url(raw)
                        {
                            items.push(item);
                        } else if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
                            extract_images_from_text(text, &mut items);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    if items.is_empty() {
        return Err("接口未返回任何图片".into());
    }
    Ok(items)
}
