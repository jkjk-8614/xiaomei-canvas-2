use super::*;

fn request_openai_images_once(
    client: &Client,
    url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    size_override: Option<&str>,
    include_quality: bool,
    count_override: Option<u64>,
    image_field_name: &'static str,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let quality = if include_quality && supports_openai_quality(req.model) {
        req.quality
    } else {
        None
    };
    let response = match req.kind {
        TaskKind::Video => return Err(ProtocolError::transport("视频任务不能使用图片接口".into())),
        TaskKind::Text2Image => {
            let body = build_generation_payload(
                req.model,
                req.prompt,
                size_override,
                quality,
                count_override,
            );
            transfer::send(client, client.post(url).bearer_auth(api_key).json(&body), "构建生图请求")
        }
        TaskKind::Image2Image => {
            let form = build_unified_edit_form(
                req,
                size_override,
                quality,
                count_override,
                image_field_name,
            )
            .map_err(ProtocolError::transport)?;
            transfer::send(client, client.post(url).bearer_auth(api_key).multipart(form), "构建编辑请求")
        }
    };
    read_image_response(response, gemini_preferred, response_image_items)
}

pub(super) fn request_openai_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let url = endpoint(base_url, req.kind);
    let initial_n = Some(req.count as u64);
    let first_attempt = request_openai_images_once(
        client,
        &url,
        api_key,
        req,
        req.size,
        true,
        initial_n,
        "image",
        gemini_preferred,
    );

    let err = match first_attempt {
        Ok(items) => return Ok(items),
        Err(err) => err,
    };

    let param_rejected = err
        .status
        .is_some_and(|code| is_parameter_unsupported_error(code, &err.raw_body));
    if !param_rejected {
        return Err(err);
    }

    // 参数受拒时自动精简重试：移除 quality、单张循环、必要时将超大 4K 降档至 2K 或尝试 image[] 字段
    let keep_size = req.requests_8k();
    let clamped_2k = if keep_size { None } else { req.size.and_then(clamp_size_to_2k) };
    let mut retries: Vec<(Option<&str>, Option<u64>, &'static str)> = Vec::new();
    if req.count > 1 || req.quality.is_some() {
        retries.push((req.size, None, "image"));
    }
    if let Some(ref c2k) = clamped_2k {
        retries.push((Some(c2k.as_str()), None, "image"));
    }
    if req.kind == TaskKind::Image2Image && req.references.len() > 1 {
        retries.push((clamped_2k.as_deref().or(req.size), None, "image[]"));
    }
    if req.size.is_some() && !keep_size {
        retries.push((None, None, "image"));
    }

    for (size_opt, n_opt, field_name) in retries {
        match request_openai_images_once(
            client,
            &url,
            api_key,
            req,
            size_opt,
            false,
            n_opt,
            field_name,
            gemini_preferred,
        ) {
            Ok(mut collected) => {
                while collected.len() < req.count {
                    match request_openai_images_once(
                        client,
                        &url,
                        api_key,
                        req,
                        size_opt,
                        false,
                        n_opt,
                        field_name,
                        gemini_preferred,
                    ) {
                        Ok(mut more) if !more.is_empty() => collected.append(&mut more),
                        _ => break,
                    }
                }
                collected.truncate(req.count);
                return Ok(collected);
            }
            Err(next_err) => {
                if !next_err
                    .status
                    .is_some_and(|code| is_parameter_unsupported_error(code, &next_err.raw_body))
                {
                    return Err(next_err);
                }
            }
        }
    }

    // 非 Seedream 但走图生图且无遮罩时，部分兼容中转站仍只支持 /v1/images/generations JSON 传 image 数组
    if !keep_size && req.kind == TaskKind::Image2Image && req.mask.is_none() && !is_seedream_model(req.model)
        && let Ok(items) = request_seedream_images(client, base_url, api_key, req)
    {
        return Ok(items);
    }

    Err(err)
}

pub(super) fn build_unified_edit_form(
    req: &UnifiedImageRequest<'_>,
    size_override: Option<&str>,
    quality_override: Option<&str>,
    count_override: Option<u64>,
    image_field_name: &'static str,
) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new()
        .text("model", req.model.to_owned())
        .text("prompt", req.prompt.to_owned());
    if let Some(size) = size_override {
        form = form.text("size", size.to_owned());
    }
    if let Some(quality) = quality_override {
        form = form.text("quality", quality.to_owned());
    }
    if let Some(n) = count_override
        && (n > 1 || req.mask.is_none())
    {
        form = form.text("n", n.to_string());
    }
    for reference in &req.references {
        let mime = if req.mask.is_some() {
            "image/png"
        } else {
            reference.mime
        };
        let part = multipart::Part::bytes(reference.bytes.clone())
            .file_name(reference.file_name.clone())
            .mime_str(mime)
            .map_err(|error| format!("无法封装编辑图片：{error}"))?;
        form = form.part(image_field_name, part);
    }
    if let Some(mask) = &req.mask {
        let mask_part = multipart::Part::bytes(mask.clone())
            .file_name("mask.png")
            .mime_str("image/png")
            .map_err(|error| format!("无法封装编辑图片：{error}"))?;
        form = form.part("mask", mask_part);
    }
    Ok(form)
}

pub(super) fn request_openai_chat_images(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &UnifiedImageRequest<'_>,
    gemini_preferred: bool,
) -> Result<Vec<ImageItem>, ProtocolError> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let url = format!("{}/chat/completions", api_prefix(base_url));
    let content = if req.references.is_empty() && req.mask.is_none() {
        serde_json::Value::String(req.prompt.to_owned())
    } else {
        let mut items = Vec::with_capacity(req.references.len() + 2);
        for reference in &req.references {
            let data_url = format!("data:{};base64,{}", reference.mime, b64.encode(&reference.bytes));
            items.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": data_url },
            }));
        }
        if let Some(mask) = &req.mask {
            let data_url = format!("data:image/png;base64,{}", b64.encode(mask));
            items.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": data_url },
            }));
        }
        items.push(serde_json::json!({ "type": "text", "text": req.prompt }));
        serde_json::Value::Array(items)
    };

    let payload = serde_json::json!({
        "model": req.model,
        "stream": false,
        "messages": [{
            "role": "user",
            "content": content,
        }],
    });

    let response = transfer::send(client, client.post(&url).bearer_auth(api_key).json(&payload), "构建对话生图请求");
    read_image_response(response, gemini_preferred, extract_chat_images)
}
