use super::*;

#[derive(Clone, Copy)]
enum SeedreamImageField {
    Image,
    Images,
}

#[derive(Clone)]
struct SeedreamVariant {
    size: Option<String>,
    image_field: SeedreamImageField,
}

fn build_seedream_payload(
    req: &UnifiedImageRequest<'_>,
    data_urls: &[String],
    variant: &SeedreamVariant,
) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("model".into(), serde_json::Value::String(req.model.to_owned()));
    map.insert("prompt".into(), serde_json::Value::String(req.prompt.to_owned()));
    if let Some(size) = &variant.size {
        map.insert("size".into(), serde_json::Value::String(size.clone()));
    }
    if !data_urls.is_empty() {
        match variant.image_field {
            SeedreamImageField::Image => {
                let value = if data_urls.len() == 1 {
                    serde_json::Value::String(data_urls[0].clone())
                } else {
                    serde_json::Value::Array(
                        data_urls
                            .iter()
                            .cloned()
                            .map(serde_json::Value::String)
                            .collect(),
                    )
                };
                map.insert("image".into(), value);
            }
            SeedreamImageField::Images => {
                map.insert(
                    "images".into(),
                    serde_json::Value::Array(
                        data_urls
                            .iter()
                            .cloned()
                            .map(serde_json::Value::String)
                            .collect(),
                    ),
                );
            }
        }
    }
    serde_json::Value::Object(map)
}

fn request_seedream_once(
    client: &Client,
    url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    data_urls: &[String],
    variant: &SeedreamVariant,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let payload = build_seedream_payload(req, data_urls, variant);
    let response = transfer::send(client, client.post(url).bearer_auth(api_key).json(&payload), "构建 Seedream 请求");
    read_image_response(response, false, response_image_items)
}

pub(super) fn request_seedream_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = endpoint(base_url, TaskKind::Text2Image);
    let b64 = base64::engine::general_purpose::STANDARD;
    let data_urls: Vec<String> = req
        .references
        .iter()
        .map(|r| format!("data:{};base64,{}", r.mime, b64.encode(&r.bytes)))
        .collect();

    let mut size_candidates: Vec<Option<String>> = Vec::new();
    if let Some(raw) = req.size.map(str::trim).filter(|s| !s.is_empty()) {
        size_candidates.push(Some(raw.to_string()));
        if let Some(clamped) = clamp_size_to_2k(raw) {
            size_candidates.push(Some(clamped));
            size_candidates.push(Some("2K".to_string()));
        }
    }
    size_candidates.push(None);

    let field_candidates: &[SeedreamImageField] = if data_urls.is_empty() {
        &[SeedreamImageField::Image]
    } else {
        &[SeedreamImageField::Image, SeedreamImageField::Images]
    };

    let mut variants = Vec::new();
    for &image_field in field_candidates {
        for size in &size_candidates {
            variants.push(SeedreamVariant {
                size: size.clone(),
                image_field,
            });
        }
    }

    let mut chosen: Option<SeedreamVariant> = None;
    let mut first_items: Option<Vec<ImageItem>> = None;
    let mut last_err: Option<ProtocolError> = None;

    for variant in variants {
        match request_seedream_once(client, &url, api_key, req, &data_urls, &variant) {
            Ok(items) => {
                chosen = Some(variant);
                first_items = Some(items);
                break;
            }
            Err(err) => {
                let can_retry_variant = err
                    .status
                    .is_some_and(|code| is_parameter_unsupported_error(code, &err.raw_body));
                if !can_retry_variant {
                    return Err(err);
                }
                last_err = Some(err);
            }
        }
    }

    let (Some(variant), Some(mut collected)) = (chosen, first_items) else {
        return Err(last_err.unwrap_or_else(|| {
            ProtocolError::transport("Seedream 生图接口调用失败".to_string())
        }));
    };

    while collected.len() < req.count {
        match request_seedream_once(client, &url, api_key, req, &data_urls, &variant) {
            Ok(mut more) if !more.is_empty() => collected.append(&mut more),
            _ => break,
        }
    }
    collected.truncate(req.count);
    Ok(collected)
}
