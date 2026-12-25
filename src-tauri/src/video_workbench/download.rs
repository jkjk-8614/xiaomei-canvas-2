use super::*;

pub(super) fn download_video_file(
    client: &reqwest::blocking::Client,
    url: &str,
    output_dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<String, String> {
    let resp = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("下载成片失败：{e}"))?;
    save_video_response(resp, output_dir, job)
}

pub(crate) fn validate_video_response(resp: &reqwest::blocking::Response) -> Result<(), String> {
    let mime = resp.headers().get("content-type").and_then(|v| v.to_str().ok())
        .unwrap_or_default().to_ascii_lowercase();
    if !resp.status().is_success() || resp.content_length() == Some(0)
        || mime.starts_with("text/") || mime.contains("json") || mime.contains("xml") || mime.starts_with("image/")
    {
        return Err("下载结果为空或不是视频，请重新查询原任务".into());
    }
    Ok(())
}

pub(super) fn save_video_response(
    mut resp: reqwest::blocking::Response,
    output_dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<String, String> {
    validate_video_response(&resp)?;
    std::fs::create_dir_all(output_dir).map_err(|e| format!("创建视频输出目录失败：{e}"))?;
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let extension = if content_type.starts_with("video/webm") {
        "webm"
    } else {
        "mp4"
    };
    let path = output_dir.join(format!("video_{}_{}.{extension}", job.id, job.attempts));
    let mut file = std::fs::File::create(&path).map_err(|e| format!("写入成片失败：{e}"))?;
    let copied = resp.copy_to(&mut file);
    drop(file);
    if !matches!(copied, Ok(1..)) {
        let err = copied.err().map(|e| e.without_url().to_string()).unwrap_or_else(|| "视频文件为空".into());
        let _ = std::fs::remove_file(&path);
        return Err(format!("保存成片失败：{err}"));
    }
    if !content_type.starts_with("video/") {
        let mut head = [0u8; 64];
        if let Ok(mut check) = std::fs::File::open(&path)
            && let Ok(n) = check.read(&mut head)
        {
            let trimmed = String::from_utf8_lossy(&head[..n]).trim_start().to_ascii_lowercase();
            if trimmed.starts_with("<!doctype")
                || trimmed.starts_with("<html")
                || trimmed.starts_with("<?xml")
                || trimmed.starts_with("{\"error")
                || trimmed.starts_with("{\"code\"")
                || trimmed.starts_with("{\"message\"")
            {
                let _ = std::fs::remove_file(&path);
                return Err("下载结果不是有效视频，请重新查询原任务".into());
            }
        }
    }
    Ok(path.to_string_lossy().into_owned())
}
