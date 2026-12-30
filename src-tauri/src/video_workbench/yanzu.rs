use super::{Channel, VideoWorkbenchJob, remote_video_error, remote_video_status};
use crate::{
    canvas_nodes::video_reference,
    image_client::api_prefix,
    media_storage::{MediaUploader, public_image_url},
};
use crate::{
    error::{AppError, AppResult},
    providers::Provider,
};
use reqwest::blocking::{Client, RequestBuilder, multipart};
use serde_json::{Value, json};
use std::{path::Path};

// A running job stays with the submitting credential even if the active key changes.
pub(crate) fn bind_key(
    conn: &rusqlite::Connection,
    provider: &Provider,
    job: &VideoWorkbenchJob,
) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE video_workbench_jobs SET params_json = json_set(params_json, '$.yanzuBase', ?1, '$.yanzuKeyId', ?2)
         WHERE id = ?3 AND status = 'queued' AND attempts = ?4",
        rusqlite::params![provider.base_url, provider.active_key_id(), job.id, job.attempts],
    )?;
    if changed == 0 {
        return Err(AppError::State("视频提交已取消".into()));
    }
    Ok(())
}

pub(crate) fn poll_key(provider: &Provider, job: &VideoWorkbenchJob) -> AppResult<String> {
    let channel = Channel::from_base(&provider.base_url)
        .filter(|_| job.params["yanzuBase"] == provider.base_url)
        .ok_or_else(|| AppError::Invalid("请恢复提交视频时使用的彦祖请求地址".into()))?;
    match job.params["yanzuKeyId"].as_str() {
        Some(id) => crate::secrets::read_key_for(&provider.id, id).ok(),
        None => crate::secrets::read_key(&provider.id)
            .ok()
            .or_else(|| channel.env_key()),
    }
    .ok_or_else(|| AppError::Invalid("无法读取提交视频时使用的彦祖密钥".into()))
}

fn request_id(job: &VideoWorkbenchJob) -> Result<&str, String> {
    job.params["yanzuRequestId"]
        .as_str()
        .filter(|id| uuid::Uuid::parse_str(id).is_ok())
        .ok_or_else(|| "缺少彦祖视频请求号，请新建视频任务".into())
}

fn video_id(value: &Value) -> Option<String> {
    value["id"]
        .as_str()
        .or_else(|| value["data"]["id"].as_str())
        .filter(|s| super::valid_video_id(s))
        .map(str::to_owned)
}

fn reference_urls(
    job: &VideoWorkbenchJob,
    prefix: &str,
    uploader: Option<&MediaUploader>,
    check: super::ImageCheck<'_>,
) -> Result<Vec<Value>, String> {
    let mut refs = Vec::new();
    let (mut images, mut videos, mut audio) = (0, 0, 0);
    for path in &job.image_paths {
        let path = Path::new(path);
        let mime = video_reference(path).map_err(|e| e.to_string())?.mime;
        let kind = mime.split('/').next().unwrap_or_default();
        match kind {
            "image" => images += 1,
            "video" => videos += 1,
            _ => audio += 1,
        }
        if uploader.is_some_and(|u| !u.supports_reference(mime)) {
            return Err("6789 临时图床不支持此格式，请使用 PNG、JPEG、WebP、MP4、MOV、WebM、MP3、WAV 或 M4A".into());
        }
        refs.push((path, mime, kind));
    }
    let seconds = job.params["duration"].as_u64().unwrap_or(5);
    let (max_images, max_videos, max_audio, total) = match job.model.as_str() {
        "M-HappyWan" => (50, 0, 10, 50),
        "M-MiniMax-H3" => (
            if seconds <= 8 {
                8
            } else if seconds <= 15 {
                7
            } else {
                9
            },
            3,
            3,
            12,
        ),
        "M-Seedance-2.5-Flash-480p-Full" => (10, 5, 5, 20),
        "seedance-2.6-deal" => (30, 0, 10, 40),
        "seedance-2.6-flash-deal-T" => (10, 0, 5, 15),
        m if m.ends_with("-Full") => (30, 10, 10, 30),
        _ => (30, 0, 10, 30),
    };
    if images > max_images || videos > max_videos || audio > max_audio || refs.len() > total {
        return Err(format!(
            "当前型号最多支持 {max_images} 张图片、{max_videos} 段视频和 {max_audio} 段音频，合计不超过 {total} 项"
        ));
    }
    if job.model == "M-HappyWan" && audio > 0 && images == 0 {
        return Err("HappyWan 使用音频时需要同时提供参考图".into());
    }
    let mut image_index = 0;
    refs.into_iter()
        .map(|(path, mime, kind)| {
            let url = match uploader {
                Some(u) => u.upload_file(path, mime, false).map_err(|e| e.to_string())?,
                None if !prefix.trim().is_empty() => {
                    let name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .ok_or("无法读取参考素材文件名")?;
                    public_image_url(prefix, name).map_err(|e| e.to_string())?
                }
                None => return Err("彦祖视频参考素材需要 HTTPS 链接，请选择图床或配置自有公网地址".into()),
            };
            if !reqwest::Url::parse(&url).is_ok_and(|url| url.scheme() == "https") {
                return Err("彦祖视频参考素材必须使用 HTTPS 链接".into());
            }
            if kind == "image" {
                check(&url, image_index)?;
                image_index += 1;
            }
            Ok(json!({ "type": kind, "url": url }))
        })
        .collect()
}

fn request(
    channel: Channel,
    client: &Client,
    base: &str,
    key: &str,
    job: &VideoWorkbenchJob,
    prefix: &str,
    uploader: Option<&MediaUploader>,
    check: super::ImageCheck<'_>,
) -> Result<RequestBuilder, String> {
    let personal = channel == Channel::Personal;
    if personal != job.model.starts_with("yanzu-") {
        return Err("视频型号与密钥类型不匹配，请从对应的彦祖平台重新拉取模型".into());
    }
    let post = client
        .post(format!("{}/videos", api_prefix(base)))
        .bearer_auth(key)
        .header("Idempotency-Key", request_id(job)?);
    let seconds = job.params["duration"].as_u64().unwrap_or(5);
    let ratio = job.params["ratio"].as_str().unwrap_or("16:9");
    let resolution = job.params["resolution"].as_str().unwrap_or("720P");
    let frame_mode = job.params["frameMode"].as_str();
    if let Some(frame) = frame_mode {
        let allowed = match job.model.as_str() {
            "yanzu-minimax-h3" => (4..=15).contains(&seconds) && matches!(frame, "first" | "last" | "both"),
            "M-MiniMax-H3" => (2..=8).contains(&seconds) && matches!(frame, "last" | "both"),
            m if m == "M-HappyWan" || m.starts_with("M-Seedance-2.5-") => matches!(frame, "first" | "both"),
            _ => false,
        };
        if !allowed
            || job.image_paths.len() != if frame == "both" { 2 } else { 1 }
            || job
                .image_paths
                .iter()
                .any(|path| !video_reference(Path::new(path)).is_ok_and(|r| r.mime.starts_with("image/")))
        {
            return Err("请检查视频型号与首尾帧参考图".into());
        }
    }
    if personal {
        let max_seconds = if job.model == "yanzu-seedance-2.5" { 30 } else { 15 };
        if !(4..=max_seconds).contains(&seconds) {
            return Err(format!("{} 仅支持 4–{max_seconds} 秒时长", job.model));
        }
        let res = if job.model == "yanzu-minimax-h3" {
            let up = resolution.to_ascii_uppercase();
            if !matches!(up.as_str(), "768P" | "2K") {
                return Err("yanzu-minimax-h3 仅支持 768P 或 2K 清晰度".into());
            }
            up
        } else {
            let low = resolution.to_ascii_lowercase();
            if !matches!(low.as_str(), "480p" | "720p" | "1080p") {
                return Err(format!("{} 仅支持 480P、720P 或 1080P 清晰度", job.model));
            }
            low
        };
        let valid_ratio = if job.model == "yanzu-minimax-h3" {
            matches!(ratio, "16:9" | "9:16")
        } else {
            matches!(ratio, "16:9" | "9:16" | "auto")
        };
        if !valid_ratio {
            return Err(format!("{} 不支持画幅 {ratio}", job.model));
        }
        let seconds = seconds.to_string();
        if job.image_paths.is_empty() {
            return Ok(post.json(&json!({"model": job.model, "prompt": job.prompt,
                "seconds": seconds, "resolution": res, "ratio": ratio})));
        }
        let (max_images, max_videos, max_audio, total) = if job.model == "yanzu-minimax-h3" {
            (9, 3, 3, 12)
        } else {
            (30, 10, 10, 30)
        };
        let (mut images, mut videos, mut audio) = (0usize, 0usize, 0usize);
        let mut prepared = Vec::with_capacity(job.image_paths.len());
        for path in &job.image_paths {
            let mime = video_reference(Path::new(path)).map_err(|e| e.to_string())?.mime;
            match mime.split('/').next().unwrap_or_default() {
                "image" => images += 1,
                "video" => videos += 1,
                _ => audio += 1,
            }
            prepared.push((path, mime));
        }
        if images > max_images || videos > max_videos || audio > max_audio || prepared.len() > total {
            return Err(format!(
                "{} 最多支持 {max_images} 张图片、{max_videos} 段视频和 {max_audio} 段音频，合计不超过 {total} 项",
                job.model
            ));
        }
        let mut form = multipart::Form::new()
            .text("model", job.model.clone())
            .text("prompt", job.prompt.clone())
            .text("seconds", seconds)
            .text("resolution", res)
            .text("ratio", ratio.to_owned());
        for (index, (path, mime)) in prepared.into_iter().enumerate() {
            let file = multipart::Part::file(path)
                .map_err(|e| format!("无法读取视频素材：{e}"))?
                .mime_str(mime)
                .map_err(|e| e.to_string())?;
            let field = match (frame_mode, index) {
                (Some("first" | "both"), 0) => "first_frame",
                (Some("last" | "both"), _) => "last_frame",
                _ => "input_reference",
            };
            form = form.part(field, file);
        }
        return Ok(post.multipart(form));
    }
    let valid_standard_duration = match job.model.as_str() {
        "M-HappyWan" => (4..=45).contains(&seconds),
        "M-MiniMax-H3" => (2..=15).contains(&seconds) || matches!(seconds, 20 | 30),
        _ => (4..=30).contains(&seconds),
    };
    if !valid_standard_duration {
        return Err(format!("{} 不支持 {seconds} 秒时长，请调整后重试", job.model));
    }
    let valid_standard_ratio = match job.model.as_str() {
        "M-HappyWan" => matches!(ratio, "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "21:9"),
        "M-MiniMax-H3" if seconds > 8 => matches!(ratio, "16:9" | "9:16"),
        _ => matches!(ratio, "16:9" | "9:16" | "1:1" | "4:3" | "3:4"),
    };
    if !valid_standard_ratio {
        return Err(format!("{} 在 {seconds} 秒下不支持画幅 {ratio}", job.model));
    }
    let res_lower = resolution.to_ascii_lowercase();
    let valid_standard_res = match job.model.as_str() {
        "M-HappyWan" => matches!(res_lower.as_str(), "480p" | "720p" | "1080p"),
        "M-MiniMax-H3" => {
            if seconds > 15 {
                res_lower == "672p"
            } else {
                res_lower == "768p"
            }
        }
        m if m.to_ascii_lowercase().contains("480p") => res_lower == "480p",
        m if m.to_ascii_lowercase().contains("1080p") => res_lower == "1080p",
        _ => res_lower == "720p",
    };
    if !valid_standard_res {
        return Err(format!("{} 不支持 {resolution} 清晰度，请重新选择", job.model));
    }
    let mut body = json!({"model": job.model, "prompt": job.prompt, "seconds": seconds,
        "resolution": res_lower, "aspect_ratio": ratio});
    if let Some(frame) = frame_mode {
        body["frame_mode"] = frame.into();
    }
    if !job.image_paths.is_empty() {
        body["references"] = reference_urls(job, prefix, uploader, check)?.into();
    }
    Ok(post.json(&body))
}

pub(super) fn submit(
    channel: Channel,
    base: &str,
    key: &str,
    job: &VideoWorkbenchJob,
    prefix: &str,
    uploader: Option<&MediaUploader>,
) -> Result<String, String> {
    let client = super::video_client()?;
    let post = request(channel, &client, base, key, job, prefix, uploader,
        &|url, index| super::check_video_image(&client, url, index))?;
    // The server may have accepted the POST even if its response was lost.
    let response = match post.send() {
        Ok(response) => response,
        Err(e) if e.is_builder() || e.is_connect() => {
            return Err(format!("视频请求失败：{}", e.without_url()));
        }
        Err(_) => return Ok("yanzu:receipt".into()),
    };
    let status = response.status();
    let value = response.json::<Value>().unwrap_or_default();
    if status.is_server_error() || matches!(status.as_u16(), 408 | 409) {
        return Ok("yanzu:receipt".into());
    }
    if !status.is_success() || remote_video_status(&value) == "failed" {
        return Err(format!(
            "视频接口返回 HTTP {status}：{}",
            remote_video_error(&value)
        ));
    }
    Ok(video_id(&value).unwrap_or_else(|| "yanzu:receipt".into()))
}

pub(crate) fn receipt(
    channel: Channel,
    base: &str,
    key: &str,
    job: &VideoWorkbenchJob,
) -> Result<Option<String>, String> {
    let segment = if channel == Channel::Standard {
        "canvas/video-requests"
    } else {
        "video-requests"
    };
    let url = format!("{}/{segment}/{}", api_prefix(base), request_id(job)?);
    let response = super::video_client()?
        .get(url)
        .bearer_auth(key)
        .send()
        .map_err(|_| "查询彦祖视频回执失败")?;
    if response.status().as_u16() == 202 {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(format!(
            "视频回执暂不可用（HTTP {}），正在按原请求号 {} 查询",
            response.status(),
            request_id(job)?
        ));
    }
    let value = response.json().map_err(|_| "视频回执格式无效")?;
    Ok(video_id(&value))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::video_workbench::{CreateVideoJobInput, create_job, get_job, recover_interrupted};
    use std::io::Write;

    fn example(model: &str) -> VideoWorkbenchJob {
        let conn = crate::db::open_in_memory().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let job = create_job(
            &conn,
            &id,
            CreateVideoJobInput {
                group_id: String::new(),
                group_name: "画布".into(),
                image_paths: vec![],
                provider_id: "p".into(),
                model: model.into(),
                prompt: "test".into(),
                params: json!({"duration": 5, "resolution": "720P", "ratio": "9:16", "yanzuRequestId": id}),
            },
        )
        .unwrap();
        let mut provider = crate::providers::create(
            &conn,
            "p",
            crate::providers::ProviderInput {
                name: "彦祖".into(),
                base_url: "https://api.yanzuai.xyz/v1".into(),
                models: vec![model.into()],
                model_kinds: None,
            },
        )
        .unwrap();
        provider.keys.push(crate::providers::ProviderKey {
            id: "original".into(),
            label: "Key".into(),
            hint: "masked".into(),
            active: true,
            created_at: 0,
        });
        bind_key(&conn, &provider, &job).unwrap();
        recover_interrupted(&conn).unwrap();
        let recovered = get_job(&conn, &id).unwrap();
        assert_eq!(recovered.remote_id.as_deref(), Some("yanzu:receipt"));
        assert_eq!(recovered.params["yanzuKeyId"], "original");
        provider.base_url = "https://example.test/v1".into();
        assert!(poll_key(&provider, &recovered).is_err());
        job
    }

    #[test]
    fn standard_requires_public_references_and_personal_uses_local_files() {
        let client = super::super::video_client().unwrap();
        let mut job = example("M-HappyWan");
        job.image_paths = vec!["one.png".into(), "two.jpg".into()];
        job.params["frameMode"] = "both".into();
        let base = "https://api.yanzuai.xyz/v1";
        let standard = |prefix| request(Channel::Standard, &client, base, "test", &job, prefix, None, &|_, _| Ok(()));
        assert!(standard("").is_err());
        assert!(standard("http://cdn.test").is_err());
        let req = standard("https://cdn.test").unwrap().build().unwrap();
        assert_eq!(req.headers()["idempotency-key"], job.id);
        assert_eq!(req.url().path(), "/v1/videos");
        let body: Value = serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(body["model"], "M-HappyWan");
        assert_eq!(body["seconds"], 5);
        assert_eq!(body["aspect_ratio"], "9:16");
        assert_eq!(body["resolution"], "720p");
        assert_eq!(body["frame_mode"], "both");
        assert_eq!(
            body["references"][1],
            json!({"type":"image","url":"https://cdn.test/two.jpg"})
        );

        let base = "https://api.yanzuai.xyz/personal/v1";
        assert!(request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(())).is_err());
        let mut job = example("yanzu-seedance-2.5");
        let req = request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(()))
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(req.url().path(), "/personal/v1/videos");
        let body: Value = serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(body["seconds"], "5");
        assert_eq!(body["ratio"], "9:16");
        let file = std::env::temp_dir().join(format!("{}.jpg", job.id));
        std::fs::write(&file, b"file").unwrap();
        job.image_paths = vec![file.to_string_lossy().into_owned(); 2];
        let mut req = request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(()))
            .unwrap()
            .build()
            .unwrap();
        let body = std::str::from_utf8(req.body_mut().as_mut().unwrap().buffer().unwrap())
            .unwrap()
            .to_owned();
        drop(req);
        job.params["frameMode"] = "both".into();
        assert!(request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(())).is_err());
        job.model = "yanzu-minimax-h3".into();
        job.params["resolution"] = "768P".into();
        let mut frames = request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(())).unwrap().build().unwrap();
        let parts = std::str::from_utf8(frames.body_mut().as_mut().unwrap().buffer().unwrap()).unwrap();
        assert!(parts.contains("first_frame") && parts.contains("last_frame"));
        assert!(!parts.contains("input_reference"));
        drop(frames);
        job.params["frameMode"] = serde_json::Value::Null;
        job.image_paths = vec![file.to_string_lossy().into_owned(); 10];
        assert!(request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(())).is_err());
        job.image_paths = vec![file.to_string_lossy().into_owned(); 9];
        assert!(request(Channel::Personal, &client, base, "test", &job, "", None, &|_, _| Ok(())).is_ok());
        std::fs::remove_file(file).unwrap();
        // Standard channel rejects mismatched resolution or duration before sending.
        let mut bad_std = example("M-MiniMax-H3");
        bad_std.params["duration"] = 20.into();
        bad_std.params["resolution"] = "768P".into();
        bad_std.params["ratio"] = "16:9".into();
        assert!(request(Channel::Standard, &client, "https://api.yanzuai.xyz/v1", "test", &bad_std, "", None, &|_, _| Ok(())).is_err());
        bad_std.params["resolution"] = "672P".into();
        assert!(request(Channel::Standard, &client, "https://api.yanzuai.xyz/v1", "test", &bad_std, "", None, &|_, _| Ok(())).is_ok());
        assert_eq!(body.matches("name=\"input_reference\"").count(), 2);
    }

    #[test]
    fn lost_submission_uses_get_receipt_then_waits_for_completed_content() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let job = example("M-Seedance-2.5-720p");
        let dir = std::env::temp_dir().join(&job.id);
        let id = job.id.clone();
        let worker = std::thread::spawn(move || {
            for (path, status, body) in [
                ("POST /v1/videos".to_owned(), 502, "{}"),
                (
                    format!("GET /v1/canvas/video-requests/{id}"),
                    200,
                    r#"{"data":{"id":"v_123"}}"#,
                ),
                (
                    "GET /v1/videos/v_123".to_owned(),
                    200,
                    r#"{"status":"completed","video_available":false}"#,
                ),
                (
                    "GET /v1/videos/v_123".to_owned(),
                    200,
                    r#"{"status":"completed"}"#,
                ),
                ("GET /v1/videos/v_123/content".to_owned(), 200, "mp4"),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, _) = crate::image_client::tests::read_http_request(&mut stream);
                assert!(headers.starts_with(&format!("{path} HTTP/")));
                assert!(headers.to_lowercase().contains("authorization: bearer test"));
                write!(
                    stream,
                    "HTTP/1.1 {status} Status\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        assert_eq!(
            submit(Channel::Standard, &base, "test", &job, "", None).unwrap(),
            "yanzu:receipt"
        );
        let remote = receipt(Channel::Standard, &base, "test", &job).unwrap().unwrap();
        assert_eq!(remote, "v_123");
        assert_eq!(super::super::poll_video_content(&base, "test", &remote, &dir, &job).unwrap().0, "running");
        let (status, path, _) = super::super::poll_video_content(&base, "test", &remote, &dir, &job).unwrap();
        assert_eq!(status, "succeeded");
        assert_eq!(std::fs::read(path.unwrap()).unwrap(), b"mp4");
        std::fs::remove_dir_all(dir).unwrap();
        worker.join().unwrap();
    }
}
