use super::*;

pub(super) fn build_gemini_payload(req: &UnifiedImageRequest<'_>, include_image_config: bool) -> serde_json::Value {
    let b64 = base64::engine::general_purpose::STANDARD;
    let mut parts = Vec::with_capacity(req.references.len() + 2);
    for reference in &req.references {
        parts.push(serde_json::json!({
            "inlineData": {
                "mimeType": reference.mime,
                "data": b64.encode(&reference.bytes),
            }
        }));
    }
    if let Some(mask) = &req.mask {
        parts.push(serde_json::json!({
            "inlineData": {
                "mimeType": "image/png",
                "data": b64.encode(mask),
            }
        }));
    }
    parts.push(serde_json::json!({ "text": req.prompt }));

    let mut generation_config = serde_json::Map::new();
    generation_config.insert(
        "responseModalities".into(),
        serde_json::json!(["TEXT", "IMAGE"]),
    );
    let mut image_config = serde_json::Map::new();
    if include_image_config && let Some((aspect_ratio, image_size)) = infer_gemini_image_config(req.size, req.model) {
        image_config.insert("aspectRatio".into(), aspect_ratio.into());
        let image_size = req.gemini_image_size.unwrap_or(&image_size);
        if image_size != "auto" {
            image_config.insert("imageSize".into(), image_size.into());
        }
    }
    match req.output_format {
        Some(ImageOutputFormat::TransparentPng) => {
            image_config.insert("background".into(), "TRANSPARENT".into());
        }
        Some(ImageOutputFormat::LayeredSvg) => {
            image_config.insert("task".into(), "SVG_LAYERING".into());
        }
        None => {}
    }
    if !image_config.is_empty() {
        generation_config.insert("imageConfig".into(), serde_json::Value::Object(image_config));
    }

    serde_json::json!({
        "contents": [{
            "role": "user",
            "parts": parts,
        }],
        "generationConfig": serde_json::Value::Object(generation_config),
    })
}

pub(super) fn request_gemini_once(
    client: &Client,
    url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    include_image_config: bool,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let send = |request: &UnifiedImageRequest<'_>| {
        let payload = build_gemini_payload(request, include_image_config);
        let builder = gemini_request(client, url, api_key).json(&payload);
        drop(payload);
        let response = transfer::send(client, builder, "构建 Gemini 请求");
        read_image_response(response, gemini_preferred, extract_gemini_images)
    };
    match send(req) {
        Err(err) if err.status == Some(413) && !req.references.is_empty() && req.mask.is_none() => {
            // Leave room for base64 and JSON. Only shrink copies after an explicit rejection.
            let total = req.references.iter().map(|r| r.bytes.len()).sum::<usize>();
            let budget = (total / 2).min(2800 * 1024);
            let mut retry = req.clone();
            if budget == 0 || fit_reference_upload(&mut retry.references, budget, Some(2048)).is_err() {
                return Err(err);
            }
            send(&retry)
        }
        result => result,
    }
}

pub(super) fn gemini_request(client: &Client, url: &str, api_key: &str) -> reqwest::blocking::RequestBuilder {
    let request = client.post(url).header("x-goog-api-key", api_key);
    if reqwest::Url::parse(url).is_ok_and(|url| url.host_str() == Some("generativelanguage.googleapis.com")) {
        request
    } else {
        request.bearer_auth(api_key)
    }
}

pub(super) fn request_gemini_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = gemini_generate_content_endpoint(base_url, req.model);
    let mut use_image_config = image_dimensions(req.size).is_some();
    let first = match request_gemini_once(client, &url, api_key, req, use_image_config, gemini_preferred) {
        Ok(items) => items,
        Err(err) if use_image_config && !req.requests_8k() && should_retry_gemini_without_image_config(&err) => {
            use_image_config = false;
            request_gemini_once(client, &url, api_key, req, false, gemini_preferred)?
        }
        Err(err) => return Err(err),
    };

    let mut collected = first;
    while collected.len() < req.count {
        match request_gemini_once(client, &url, api_key, req, use_image_config, gemini_preferred) {
            Ok(mut more) if !more.is_empty() => collected.append(&mut more),
            _ => break,
        }
    }
    collected.truncate(req.count);
    Ok(collected)
}

pub(super) fn request_gemini_native_outputs(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    format: ImageOutputFormat,
) -> Result<Vec<ImageItem>, String> {
    let url = gemini_generate_content_endpoint(base_url, req.model);
    let mut collected = Vec::new();
    for _ in 0..req.count {
        let items = request_gemini_once(client, &url, api_key, req, true, true).map_err(|err| err.message)?;
        let mut png = None;
        let mut svg = None;
        for item in items {
            match item.mime_type.as_deref() {
                Some("image/png") if png.is_none() => png = Some(item),
                Some("image/svg+xml") if svg.is_none() => svg = Some(item),
                _ => {}
            }
        }
        if format == ImageOutputFormat::LayeredSvg && svg.is_none() {
            return Err("接口未返回分层 SVG。请确认当前 API 平台支持 Nano Banana 3 的分层 SVG 输出".into());
        }
        let png = png.ok_or("接口未返回 PNG。请确认当前 API 平台支持所选的输出格式")?;
        collected.push(png);
        if format == ImageOutputFormat::LayeredSvg {
            collected.extend(svg);
        }
    }
    Ok(collected)
}
