use super::*;

pub(super) fn save_image_items(
    client: &Client,
    items: &[ImageItem],
    output_dir: &Path,
    task_id: &str,
    output_format: Option<ImageOutputFormat>,
    channel: Option<Channel>,
    offset: usize,
) -> Result<Vec<String>, String> {
    let mut saved = Vec::with_capacity(items.len());
    let outcome = (|| {
        for (idx, item) in items.iter().enumerate() {
            let result = if channel.is_some() { yanzu::image_bytes(item) } else { image_item_bytes(client, item) };
            let stage = if item.b64_json.is_some() { "解码内嵌图片" } else { "下载结果图" };
            transfer::mark(stage, result.as_ref().ok().map(Vec::len));
            let bytes = result?;
            let (index, extension) = if output_format == Some(ImageOutputFormat::LayeredSvg) {
                // Each response adds a PNG and SVG in that order. They share a filename stem.
                let extension = if item.mime_type.as_deref() == Some("image/svg+xml") { "svg" } else { "png" };
                (idx / 2, extension)
            } else if channel.is_some() && output_format.is_none() {
                let extension = match sniff_image_mime(&bytes, None) {
                    "image/jpeg" => "jpg",
                    "image/webp" => "webp",
                    "image/gif" => "gif",
                    _ => "png",
                };
                (idx, extension)
            } else {
                (idx, "png")
            };
            if extension == "png" && output_format.is_some() {
                let invalid = |err| format!("接口返回的 PNG 无法读取：{err}");
                let mut decoder = png::Decoder::new(Cursor::new(&bytes));
                decoder.set_transformations(png::Transformations::EXPAND);
                let mut reader = decoder.read_info().map_err(invalid)?;
                if output_format == Some(ImageOutputFormat::TransparentPng)
                    && !matches!(reader.output_color_type().0, png::ColorType::Rgba | png::ColorType::GrayscaleAlpha)
                {
                    return Err("接口返回的 PNG 没有透明通道。请确认当前 API 平台支持透明 PNG 输出".into());
                }
                // A valid header alone does not guarantee a usable preview. Avoid a full 8K buffer.
                while reader.next_row().map_err(invalid)?.is_some() {}
                reader.finish().map_err(invalid)?;
            }
            let index = offset + index;
            let target = output_dir.join(format!("{task_id}-{index}.{extension}"));
            if let Err(err) = std::fs::write(&target, bytes) {
                let _ = std::fs::remove_file(&target);
                return Err(format!("写入图片失败：{err}"));
            }
            transfer::mark("校验并写入文件", None);
            saved.push(target.to_string_lossy().into_owned());
        }
        Ok(())
    })();
    if let Err(error) = outcome {
        for path in saved {
            let _ = std::fs::remove_file(path);
        }
        return Err(error);
    }
    Ok(saved)
}

#[cfg(test)]
pub(super) fn save_response_images(
    client: &Client,
    body: &str,
    output_dir: &Path,
    task_id: &str,
) -> Result<Vec<String>, String> {
    let items = response_image_items(body)?;
    save_image_items(client, &items, output_dir, task_id, None, None, 0)
}

pub(super) fn response_image_items(body: &str) -> Result<Vec<ImageItem>, String> {
    let parsed: ImageResponse =
        serde_json::from_str(body).map_err(|e| format!("响应格式无法解析：{e}"))?;
    if parsed.data.is_empty() {
        return Err("接口未返回任何图片".into());
    }
    Ok(parsed.data)
}

pub(super) fn image_item_bytes(client: &Client, item: &ImageItem) -> Result<Vec<u8>, String> {
    if let Some(b64) = &item.b64_json {
        return base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("图片编码无效：{e}"));
    }
    let url = item.url.as_deref().ok_or("结果项缺少 b64_json 和 url")?;
    let response = client
        .get(url)
        .send()
        .map_err(|error| image_network_error("下载结果图", error))?;
    if !response.status().is_success() {
        return Err(format!("下载结果图返回 {}", response.status().as_u16()));
    }
    response.bytes()
        .map(|bytes| bytes.to_vec())
        .map_err(|error| image_network_error("读取结果图", error))
}
