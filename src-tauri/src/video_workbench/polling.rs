use super::*;

pub(super) fn valid_video_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}

pub(super) fn poll_video_content(
    base: &str,
    key: &str,
    id: &str,
    dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<(String, Option<String>, Option<String>), String> {
    if !valid_video_id(id) {
        return Err("视频任务编号无效".into());
    }
    let client = video_client()?;
    let endpoint = format!("{}/videos/{id}", crate::image_client::api_prefix(base));
    let value = client
        .get(&endpoint)
        .bearer_auth(key)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json::<serde_json::Value>())
        .map_err(|e| format!("查询视频进度失败：{}", e.without_url()))?;
    match remote_video_status(&value).as_str() {
        "completed" | "succeeded" | "success" if value["video_available"] == false || value["data"]["video_available"] == false => Ok(("running".into(), None, None)),
        "completed" | "succeeded" | "success" => {
            let content_url = format!("{endpoint}/content");
            let request = client.get(content_url).bearer_auth(key);
            let saved = receive_video(request, dir, &video_stem(job), &job.id)?;
            Ok(("succeeded".into(), Some(saved), None))
        }
        "failed" | "error" | "expired" => Ok(("failed".into(), None, Some(remote_video_error(&value)))),
        "cancelled" | "canceled" => Ok(("cancelled".into(), None, None)),
        _ => Ok(("running".into(), None, None)),
    }
}

pub fn poll_remote_video_job(
    base_url: &str,
    api_key: &str,
    job: &VideoWorkbenchJob,
    output_dir: &Path,
) -> Result<(String, Option<String>, Option<String>), String> {
    let Some(remote_id) = job.remote_id.as_deref() else {
        return Err("缺少远端任务编号，无法查询状态".into());
    };
    if Channel::from_base(base_url).is_some() || uses_6789_videos(base_url, &job.model) {
        return poll_video_content(base_url, api_key, remote_id, output_dir, job);
    }
    let base = base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{base}/videos/generations/{remote_id}")
    } else {
        format!("{base}/v1/videos/generations/{remote_id}")
    };

    let client = crate::network::blocking()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("初始化请求客户端失败：{e}"))?;

    let resp = client
        .get(&endpoint)
        .bearer_auth(api_key)
        .send()
        .map_err(|e| format!("查询视频进度失败：{e}"))?;
    let status = resp.status();
    let text = resp.text().unwrap_or_default();
    if !status.is_success() {
        let preview: String = text.chars().take(240).collect();
        return Err(format!("查询接口返回 HTTP {}：{}", status.as_u16(), preview));
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "查询接口返回了非 JSON 响应".to_string())?;
    let raw_state = remote_video_status(&parsed);

    if matches!(raw_state.as_str(), "succeeded" | "completed" | "success" | "done") {
        if let Some(url) = extract_video_url(&parsed) {
            let download_client = video_download_client()?;
            let saved = download_video_file(&download_client, &url, output_dir, job)?;
            return Ok(("succeeded".into(), Some(saved), None));
        }
        return Err("任务已结束但未返回视频下载地址".into());
    }
    if matches!(raw_state.as_str(), "failed" | "error") {
        return Ok(("failed".into(), None, Some(remote_video_error(&parsed))));
    }
    if matches!(raw_state.as_str(), "cancelled" | "canceled") {
        return Ok(("cancelled".into(), None, None));
    }
    Ok(("running".into(), None, None))
}

pub(super) fn remote_video_status(parsed: &serde_json::Value) -> String {
    parsed
        .get("status")
        .or_else(|| parsed.get("state"))
        .or_else(|| parsed.get("task_status"))
        .or_else(|| {
            parsed.get("data").and_then(|d| {
                d.get("status")
                    .or_else(|| d.get("state"))
                    .or_else(|| d.get("task_status"))
            })
        })
        .and_then(|v| v.as_str())
        .unwrap_or("running")
        .to_ascii_lowercase()
}

pub(super) fn remote_video_error(parsed: &serde_json::Value) -> String {
    parsed.get("error").or_else(|| parsed.get("data").and_then(|data| data.get("error")))
        .and_then(|v| v.as_str().or_else(|| v.get("message").and_then(|m| m.as_str()))
            .or_else(|| v.get("code").and_then(|c| c.as_str())))
        .or_else(|| ["/fail_reason", "/data/fail_reason", "/message", "/data/message"]
            .into_iter().find_map(|key| parsed.pointer(key)?.as_str()))
        .unwrap_or("上游视频生成失败")
        .to_string()
}

pub(super) fn extract_video_url(value: &serde_json::Value) -> Option<String> {
    let candidates = [
        value.get("video_url"),
        value.get("url"),
        value.get("video").and_then(|v| v.get("url")),
        value.get("output").and_then(|v| v.as_str().map(|_| v).or_else(|| v.get(0))),
        value.get("outputs").and_then(|v| v.get(0)),
        value.get("content").and_then(|c| c.get("video_url").or_else(|| c.get("url"))),
        value.get("result").and_then(|r| r.get("video_url").or_else(|| r.get("url"))),
        value.get("data").and_then(|d| {
            d.get("video_url")
                .or_else(|| d.get("url"))
                .or_else(|| d.get("video").and_then(|v| v.get("url")))
                .or_else(|| d.get("output").and_then(|o| o.as_str().map(|_| o).or_else(|| o.get(0))))
                .or_else(|| d.get("outputs").and_then(|o| o.get(0)))
        }),
        value
            .get("data")
            .and_then(|d| d.get(0))
            .and_then(|d| d.get("video_url").or_else(|| d.get("url"))),
    ];
    for item in candidates.into_iter().flatten() {
        if let Some(s) = item.as_str()
            && (s.starts_with("https://") || s.starts_with("http://"))
        {
            return Some(s.to_string());
        }
    }
    None
}
