use super::*;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoMode {
    Text,
    Image,
    Reference,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInput {
    provider_id: String,
    mode: VideoMode,
    model: String,
    prompt: String,
    ratio: String,
    duration: u8,
    reference: Option<String>,
    #[serde(default)]
    references: Vec<String>,
    last_frame: Option<String>,
    #[serde(default)]
    upload_to_media_storage: bool,
    #[serde(default)]
    reference_source: crate::media_storage::VideoSource,
}

pub(super) fn runway(state: &AppState, provider_id: &str) -> AppResult<(Client, String)> {
    let (provider, key) = {
        let conn = state
            .0
            .db
            .lock()
            .map_err(|err| AppError::State(err.to_string()))?;
        let provider = providers::get(&conn, provider_id)?;
        let key = providers::read_active_key(&conn, provider_id)?
            .ok_or_else(|| failed("请先在 API 设置填写 Runway 密钥"))?;
        (provider, key)
    };
    if !matches!(
        provider.base_url.trim_end_matches('/'),
        "https://api.dev.runwayml.com" | "https://api.dev.runwayml.com/v1"
    ) {
        return Err(failed(
            "请在 API 设置添加地址为 https://api.dev.runwayml.com/v1 的视频平台",
        ));
    }
    let client = crate::network::blocking()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|err| failed(err.to_string()))?;
    Ok((client, key))
}

fn request_error(err: reqwest::Error) -> AppError {
    failed(format!(
        "连接视频服务失败，请检查网络后重试：{}",
        err.without_url()
    ))
}

fn runway_json(response: reqwest::blocking::Response) -> AppResult<Value> {
    let status = response.status();
    let value: Value = response.json().map_err(request_error)?;
    if status.is_success() {
        return Ok(value);
    }
    let message = value["error"]
        .as_str()
        .or(value["message"].as_str())
        .unwrap_or("检查模型和输入后重试");
    Err(failed(format!("Runway HTTP {status}：{message}")))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum VideoReferenceKind {
    Image,
    Video,
    Audio,
}

pub(crate) struct VideoReference<'a> {
    path: &'a Path,
    kind: VideoReferenceKind,
    pub(crate) mime: &'static str,
}

pub(crate) fn video_reference(path: &Path) -> AppResult<VideoReference<'_>> {
    use VideoReferenceKind::{Audio, Image, Video};
    let (kind, mime) = match extension(path).as_str() {
        "png" => (Image, "image/png"),
        "jpg" | "jpeg" => (Image, "image/jpeg"),
        "webp" => (Image, "image/webp"),
        "mp4" => (Video, "video/mp4"),
        "mov" => (Video, "video/quicktime"),
        "webm" => (Video, "video/webm"),
        "mkv" => (Video, "video/x-matroska"),
        "mp3" => (Audio, "audio/mpeg"),
        "wav" => (Audio, "audio/wav"),
        "m4a" => (Audio, "audio/mp4"),
        "aac" => (Audio, "audio/aac"),
        "flac" => (Audio, "audio/flac"),
        _ => return Err(failed(format!("此格式不能用作视频参考：{}", path.display()))),
    };
    Ok(VideoReference { path, kind, mime })
}

struct VideoRequest<'a> {
    route: &'static str,
    body: Value,
    primary: Option<(&'static str, VideoReference<'a>)>,
    references: Vec<VideoReference<'a>>,
    last_frame: Option<VideoReference<'a>>,
}

impl VideoRequest<'_> {
    fn attach_references(
        self,
        mut resolve: impl FnMut(&VideoReference<'_>) -> AppResult<String>,
    ) -> AppResult<Value> {
        let mut body = self.body;
        if let Some((field, reference)) = &self.primary {
            let first = resolve(reference)?;
            body[*field] = if let Some(last) = &self.last_frame {
                let last = if last.path == reference.path { first.clone() } else { resolve(last)? };
                json!([{"uri":first,"position":"first"}, {"uri":last,"position":"last"}])
            } else {
                json!(first)
            };
        } else if let Some(last) = &self.last_frame {
            body["promptImage"] = json!([{"uri": resolve(last)?, "position":"last"}]);
        }
        let (mut images, mut videos, mut audio) = (Vec::new(), Vec::new(), Vec::new());
        for reference in &self.references {
            let uri = resolve(reference)?;
            match reference.kind {
                VideoReferenceKind::Image => images.push(json!({"uri":uri})),
                VideoReferenceKind::Video => videos.push(json!({"uri":uri,"type":"video"})),
                VideoReferenceKind::Audio => audio.push(json!({"uri":uri,"type":"audio"})),
            }
        }
        for (name, references) in [("references", images), ("referenceVideos", videos), ("referenceAudio", audio)] {
            if !references.is_empty() {
                body[name] = Value::Array(references);
            }
        }
        Ok(body)
    }
}

fn video_request(input: &VideoInput) -> AppResult<VideoRequest<'_>> {
    if input.prompt.trim().is_empty() || input.model.trim().is_empty() {
        return Err(failed("请输入视频提示词并选择模型"));
    }
    let model = input.model.as_str();
    let lower = model.to_ascii_lowercase();
    let flash = matches!(lower.as_str(), "seedance2_5_flash" | "seedance2_fast" | "seedance2_mini");
    let seedance2_family = matches!(lower.as_str(), "seedance2" | "seedance2_fast" | "seedance2_mini");
    let happy = matches!(lower.as_str(), "happywan" | "happywan_prime");
    let veo = matches!(lower.as_str(), "veo3.1" | "veo3.1_fast");
    let gen4_turbo = lower == "gen4_turbo";
    let multimodal = happy || flash || matches!(lower.as_str(), "seedance2" | "seedance2_5" | "seedance2_6");
    let supports_keyframes = multimodal || veo;
    let limit = if happy { 25000 } else if multimodal { 15000 } else { 1000 };
    if input.prompt.trim().encode_utf16().count() > limit {
        return Err(failed(format!("提示词超过 {limit} 个字符")));
    }
    let supported = match input.ratio.as_str() {
        "1280:720" | "720:1280" => true,
        "854:480" | "480:854" => multimodal && lower != "seedance2_6",
        "1920:1080" | "1080:1920" => (multimodal && !flash) || veo,
        "3840:2160" | "2160:3840" => multimodal && !flash && lower != "happywan",
        _ => false,
    };
    if !supported {
        return Err(failed("请选择此模型支持的视频画幅"));
    }
    if veo {
        if !matches!(input.duration, 4 | 6 | 8) {
            return Err(failed("Veo 3.1 仅支持 4、6 或 8 秒时长"));
        }
    } else if gen4_turbo {
        if !matches!(input.duration, 5 | 10) {
            return Err(failed("Gen4 Turbo 仅支持 5 或 10 秒时长"));
        }
    } else {
        let durations = if happy { 2..=45 } else if multimodal { 4..=30 } else { 2..=10 };
        if !durations.contains(&input.duration) {
            return Err(failed(format!("请选择 {}–{} 秒时长", durations.start(), durations.end())));
        }
    }
    let api_ratio: &str = if lower == "happywan_prime" && matches!(input.ratio.as_str(), "3840:2160" | "2160:3840") {
        // HappyWan Prime 4K accepts explicit 3840:2160 for text/references, and auto_4k for vertical 4K, keyframes, and video edits.
        if input.ratio == "3840:2160" && matches!(input.mode, VideoMode::Text) {
            "3840:2160"
        } else {
            "auto_4k"
        }
    } else if seedance2_family {
        match input.ratio.as_str() {
            "854:480" => "864:496",
            "480:854" => "496:864",
            other => other,
        }
    } else {
        input.ratio.as_str()
    };
    let mut body = json!({"model":input.model, "promptText":input.prompt.trim(), "ratio":api_ratio, "duration":input.duration});
    let mut references = Vec::new();
    if !input.references.is_empty() {
        if !multimodal || !matches!(input.mode, VideoMode::Text) {
            return Err(failed("当前型号或模式不支持多素材参考"));
        }
        let mut seen = HashSet::new();
        for file in &input.references {
            if seen.insert(file) {
                references.push(video_reference(Path::new(file))?);
            }
        }
        for (kind, label, limit) in [
            (VideoReferenceKind::Image, "参考图片", if happy { 50 } else if flash { 10 } else { 30 }),
            (VideoReferenceKind::Video, "参考视频", if flash { 5 } else { 10 }),
            (VideoReferenceKind::Audio, "参考音频", if flash { 5 } else { 10 }),
        ] {
            if references.iter().filter(|reference| reference.kind == kind).count() > limit {
                return Err(failed(format!("{label}最多可选 {limit} 个文件")));
            }
        }
    }
    let primary_file = input.reference.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let last_frame_file = input.last_frame.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let (route, primary) = match input.mode {
        VideoMode::Text if gen4_turbo => return Err(failed("Gen4 Turbo 仅支持图生视频，请添加首帧图片")),
        VideoMode::Text => ("text_to_video", None),
        VideoMode::Image if happy && primary_file.is_none() && last_frame_file.is_some() => ("image_to_video", None),
        VideoMode::Reference if matches!(lower.as_str(), "gen4.5" | "gen4_turbo" | "veo3.1" | "veo3.1_fast") => {
            return Err(failed(format!("{model} 不支持视频参考")))
        }
        VideoMode::Image | VideoMode::Reference => {
            let file = primary_file.ok_or_else(|| failed("请连接或选择参考素材"))?;
            let reference = video_reference(Path::new(file))?;
            let (route, field, kind) = if matches!(input.mode, VideoMode::Image) {
                ("image_to_video", "promptImage", VideoReferenceKind::Image)
            } else {
                body["mode"] = json!("reference");
                ("video_to_video", if multimodal { "promptVideo" } else { "videoUri" }, VideoReferenceKind::Video)
            };
            if reference.kind != kind {
                return Err(failed(format!("参考素材与当前生成模式不匹配：{file}")));
            }
            (route, Some((field, reference)))
        }
    };
    let last_frame = if let Some(file) = last_frame_file {
        if !supports_keyframes || !matches!(input.mode, VideoMode::Image) {
            return Err(failed("当前型号或模式不支持首尾帧"));
        }
        let last = video_reference(Path::new(file))?;
        if last.kind != VideoReferenceKind::Image {
            return Err(failed(format!("尾帧需要使用图片：{file}")));
        }
        Some(last)
    } else {
        None
    };
    Ok(VideoRequest { route, body, primary, references, last_frame })
}

fn runway_reference(client: &Client, key: &str, path: &Path, mime: &str, inline: bool) -> AppResult<String> {
    let size = fs::metadata(path)?.len();
    if inline && size <= 3_700_000 {
        let encoded = base64::engine::general_purpose::STANDARD.encode(fs::read(path)?);
        return Ok(format!("data:{mime};base64,{encoded}"));
    }
    if size > 200_000_000 {
        return Err(failed("参考素材最多 200 MB"));
    }
    let filename = format!("reference.{}", extension(path));
    let response = client
        .post("https://api.dev.runwayml.com/v1/uploads")
        .header("X-Runway-Version", "2024-11-06")
        .bearer_auth(key)
        .json(&json!({"filename":filename, "type":"ephemeral"}))
        .send()
        .map_err(request_error)?;
    let upload = runway_json(response)?;
    let url = upload["uploadUrl"]
        .as_str()
        .filter(|value| value.starts_with("https://"))
        .ok_or_else(|| failed("Runway 未返回上传地址"))?;
    let fields = upload["fields"]
        .as_object()
        .ok_or_else(|| failed("Runway 未返回上传参数"))?;
    let uri = upload["runwayUri"]
        .as_str()
        .filter(|value| value.starts_with("runway://"))
        .ok_or_else(|| failed("Runway 未返回上传编号"))?;
    let mut form = reqwest::blocking::multipart::Form::new();
    for (name, value) in fields {
        let value = value
            .as_str()
            .ok_or_else(|| failed("Runway 返回了无效的上传参数"))?;
        form = form.text(name.clone(), value.to_owned());
    }
    let file = reqwest::blocking::multipart::Part::reader_with_length(fs::File::open(path)?, size)
        .file_name(filename)
        .mime_str(mime)
        .map_err(request_error)?;
    client
        .post(url)
        .multipart(form.part("file", file))
        .send()
        .and_then(|res| res.error_for_status())
        .map_err(request_error)?;
    Ok(uri.to_owned())
}

#[tauri::command]
pub fn cancel_canvas_video_submission(state: NodeState<'_>, request_id: String) -> AppResult<()> {
    state.0.runway_submissions.lock().map_err(|_| failed("无法取消视频提交"))?.remove(&request_id);
    Ok(())
}

#[tauri::command]
pub async fn start_canvas_video(state: NodeState<'_>, input: VideoInput, request_id: Option<String>) -> AppResult<String> {
    if let Some(id) = &request_id {
        let mut active = state.0.runway_submissions.lock().map_err(|_| failed("无法登记视频提交"))?;
        if !active.insert(id.clone()) { return Err(failed("视频任务正在提交")); }
    }
    let owner = state.inner().clone();
    let token = request_id.clone();
    let state = state.inner().clone();
    let result = worker(move || {
        let check_cancel = || -> AppResult<()> {
            if let Some(id) = &token
                && !state.0.runway_submissions.lock().map_err(|_| failed("无法读取视频提交状态"))?.contains(id) {
                return Err(failed("已取消视频提交"));
            }
            Ok(())
        };
        check_cancel()?;
        let request = video_request(&input)?;
        let inline = request.primary.iter().map(|(_, reference)| reference)
            .chain(&request.references).chain(&request.last_frame)
            .try_fold(0u64, |sum, reference| {
                let file = fs::metadata(reference.path).map_err(|error| {
                    failed(format!("无法读取参考素材 {}：{error}", reference.path.display()))
                })?;
                if !file.is_file() || file.len() > 200_000_000 {
                    return Err(failed(format!("参考素材必须是 200 MB 以内的文件：{}", reference.path.display())));
                }
                Ok(sum + file.len())
            })? <= 3_700_000;
        let (client, key) = runway(&state, &input.provider_id)?;
        let route = request.route;
        let public = input.reference_source == crate::media_storage::VideoSource::PublicUrl;
        let prefix = if public {
            let conn = crate::commands::lock(&state)?;
            crate::commands::read_app_preferences(&conn, &state.current_output_dir())?.video_asset_public_base_url
        } else {
            String::new()
        };
        let uploader = if request.primary.is_some() || !request.references.is_empty() || request.last_frame.is_some() {
            crate::media_storage::video_uploader(&state, input.reference_source, input.upload_to_media_storage, &prefix)?
        } else {
            None
        };
        let body = request.attach_references(|reference| {
            check_cancel()?;
            match &uploader {
                None if public => {
                    let name = reference.path.file_name().and_then(|s| s.to_str()).ok_or_else(|| failed("无法读取参考图文件名"))?;
                    crate::media_storage::public_image_url(&prefix, name)
                }
                Some(uploader) if uploader.supports_reference(reference.mime) => uploader.upload_file(reference.path, reference.mime, false),
                Some(_) => Err(failed("当前存储不支持此素材格式")),
                None => runway_reference(&client, &key, reference.path, reference.mime, inline),
            }
        })?;
        check_cancel()?;
        let response = client
            .post(format!("https://api.dev.runwayml.com/v1/{route}"))
            .header("X-Runway-Version", "2024-11-06")
            .bearer_auth(key)
            .json(&body)
            .send()
            .map_err(request_error)?;
        runway_json(response)?["id"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| failed("Runway 未返回任务编号"))
    })
    .await;
    if let Some(id) = request_id && let Ok(mut active) = owner.0.runway_submissions.lock() {
        active.remove(&id);
    }
    result
}

#[derive(serde::Serialize)]
pub struct VideoStatus {
    status: String,
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub async fn canvas_video_status(
    state: NodeState<'_>,
    provider_id: String,
    task_id: String,
) -> AppResult<VideoStatus> {
    let state = state.inner().clone();
    worker(move || {
        let task_id = uuid::Uuid::parse_str(&task_id).map_err(|_| failed("视频任务编号无效"))?;
        let (client, key) = runway(&state, &provider_id)?;
        let response = client
            .get(format!("https://api.dev.runwayml.com/v1/tasks/{task_id}"))
            .header("X-Runway-Version", "2024-11-06")
            .bearer_auth(key)
            .send()
            .map_err(request_error)?;
        let value = runway_json(response)?;
        let status = value["status"]
            .as_str()
            .ok_or_else(|| failed("Runway 未返回任务状态"))?;
        let path = if status == "SUCCEEDED" {
            let url = value["output"][0]
                .as_str()
                .filter(|url| url.starts_with("https://"))
                .ok_or_else(|| failed("Runway 未返回可下载的视频"))?;
            let download_client = crate::network::blocking()
                .timeout(Duration::from_secs(300))
                .build()
                .map_err(|err| failed(err.to_string()))?;
            let mut video = download_client
                .get(url)
                .send()
                .and_then(|res| res.error_for_status())
                .map_err(request_error)?;
            crate::video_workbench::validate_video_response(&video).map_err(failed)?;
            let path = output_path(&state, "mp4")?;
            let saved = video.copy_to(&mut fs::File::create(&path)?);
            if matches!(saved, Ok(0)) {
                let _ = fs::remove_file(&path);
                return Err(failed("下载的视频为空"));
            }
            if let Err(error) = saved {
                let _ = fs::remove_file(&path);
                return Err(request_error(error));
            }
            Some(path.to_string_lossy().into_owned())
        } else {
            None
        };
        Ok(VideoStatus {
            status: status.into(),
            path,
            error: value["failure"].as_str().map(str::to_owned),
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn video_request_validates_required_reference_before_network() {
        let mut input = VideoInput {
            provider_id: String::new(),
            mode: VideoMode::Text,
            model: "gen4.5".into(),
            prompt: "test".into(),
            ratio: "1280:720".into(),
            duration: 5,
            reference: None,
            references: Vec::new(),
            last_frame: None,
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        assert_eq!(video_request(&input).unwrap().route, "text_to_video");
        input.mode = VideoMode::Image;
        assert!(video_request(&input).is_err());
        input.mode = VideoMode::Text;
        input.model = "seedance2_5".into();
        input.duration = 3;
        assert!(video_request(&input).is_err());
        input.duration = 4;
        assert_eq!(video_request(&input).unwrap().body["duration"], 4);
        input.duration = 24;
        input.ratio = "2160:3840".into();
        assert_eq!(video_request(&input).unwrap().body["ratio"], "2160:3840");
        input.duration = 31;
        assert!(video_request(&input).is_err());
        input.model = "gen4.5".into();
        input.duration = 5;
        assert!(video_request(&input).is_err());
    }

    #[test]
    fn video_context_sends_images_videos_and_audio_in_order() {
        let input = VideoInput {
            provider_id: "runway".into(), mode: VideoMode::Text, model: "seedance2_5".into(),
            prompt: "产品随音乐转动".into(), ratio: "1280:720".into(), duration: 5, reference: None,
            references: ["后视图.webp", "运镜.mp4", "节奏.wav", "正面.png", "节奏.wav"]
                .into_iter().map(str::to_owned).collect(),
            last_frame: None,
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        let request = video_request(&input).unwrap();
        assert_eq!(request.route, "text_to_video");
        let body = request.attach_references(|reference| Ok(format!("{}:{}", reference.mime, reference.path.display()))).unwrap();
        assert_eq!(body["references"], json!([
            {"uri":"image/webp:后视图.webp"}, {"uri":"image/png:正面.png"}
        ]));
        assert_eq!(body["referenceVideos"], json!([{"uri":"video/mp4:运镜.mp4","type":"video"}]));
        assert_eq!(body["referenceAudio"], json!([{"uri":"audio/wav:节奏.wav","type":"audio"}]));
        let mut invalid = input;
        invalid.references = (0..11).map(|index| format!("tempo-{index}.wav")).collect();
        assert!(video_request(&invalid).is_err());
        invalid.references = vec!["会议纪要.pdf".into()];
        assert!(video_request(&invalid).is_err());
        invalid.references = vec!["节奏.wav".into()];
        invalid.model = "gen4.5".into();
        assert!(video_request(&invalid).is_err());
    }

    #[test]
    fn reference_video_uses_the_field_required_by_each_model() {
        let mut input = VideoInput {
            provider_id: "runway".into(), mode: VideoMode::Reference, model: "seedance2_5".into(),
            prompt: "Follow the movement".into(), ratio: "1280:720".into(), duration: 5,
            reference: Some("reference.mp4".into()), references: Vec::new(), last_frame: None,
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        for (model, field) in [("seedance2_5", "promptVideo"), ("gemini_omni_flash_1.2", "videoUri")] {
            input.model = model.into();
            let request = video_request(&input).unwrap();
            assert_eq!(request.route, "video_to_video");
            let body = request.attach_references(|_| Ok("runway://test".into())).unwrap();
            assert_eq!(body, json!({
                "model":model, "promptText":"Follow the movement", "ratio":"1280:720", "duration":5,
                "mode":"reference", (field):"runway://test"
            }));
        }
    }

    #[test]
    fn seedance_keyframes_are_sent_with_explicit_positions() {
        let mut input = VideoInput {
            provider_id: "runway".into(), mode: VideoMode::Image, model: "seedance2_5".into(),
            prompt: "Turn the bottle".into(), ratio: "1280:720".into(), duration: 5,
            reference: Some("first.jpg".into()), references: Vec::new(), last_frame: Some("last.png".into()),
            reference_source: Default::default(),
            upload_to_media_storage: false,
        };
        let request = video_request(&input).unwrap();
        assert_eq!(request.route, "image_to_video");
        let body = request.attach_references(|reference| Ok(reference.path.display().to_string())).unwrap();
        assert_eq!(body["promptImage"], json!([
            { "uri":"first.jpg", "position":"first" }, { "uri":"last.png", "position":"last" }
        ]));
        input.reference = None;
        assert!(video_request(&input).is_err());
        input.model = "happywan".into();
        let body = video_request(&input).unwrap().attach_references(|_| Ok("end.png".into())).unwrap();
        assert_eq!(body["promptImage"], json!([{"uri":"end.png","position":"last"}]));
        // Only first frame with an empty last_frame string should not fail.
        input.reference = Some("first.jpg".into());
        input.last_frame = Some("".into());
        let first_only = video_request(&input).unwrap().attach_references(|r| Ok(r.path.display().to_string())).unwrap();
        assert_eq!(first_only["promptImage"], json!("first.jpg"));
        // HappyWan Prime 4K mapping: horizontal text uses 3840:2160; vertical/keyframes/reference use auto_4k.
        input.model = "happywan_prime".into();
        input.ratio = "2160:3840".into();
        input.mode = VideoMode::Text;
        input.reference = None;
        input.last_frame = None;
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("auto_4k"));
        input.ratio = "3840:2160".into();
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("3840:2160"));
        input.mode = VideoMode::Image;
        input.reference = Some("first.jpg".into());
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("auto_4k"));
        // Seedance 2 maps 480p ratio to 864:496 / 496:864.
        input.model = "seedance2".into();
        input.ratio = "854:480".into();
        assert_eq!(video_request(&input).unwrap().body["ratio"], json!("864:496"));
        // Veo 3.1 enforces discrete 4/6/8s and supports keyframes, rejects video reference.
        input.model = "veo3.1".into();
        input.ratio = "1920:1080".into();
        input.duration = 5;
        assert!(video_request(&input).is_err());
        input.duration = 6;
        input.last_frame = Some("last.png".into());
        let veo_body = video_request(&input).unwrap().attach_references(|r| Ok(r.path.display().to_string())).unwrap();
        assert_eq!(veo_body["promptImage"], json!([{"uri":"first.jpg","position":"first"},{"uri":"last.png","position":"last"}]));
        input.mode = VideoMode::Reference;
        input.reference = Some("clip.mp4".into());
        input.last_frame = None;
        assert!(video_request(&input).is_err());
        // Gen4 Turbo only supports image-to-video at 5s or 10s.
        input.model = "gen4_turbo".into();
        input.ratio = "1280:720".into();
        input.duration = 5;
        input.mode = VideoMode::Text;
        input.reference = None;
        assert!(video_request(&input).is_err());
        input.mode = VideoMode::Image;
        input.reference = Some("first.jpg".into());
        assert_eq!(video_request(&input).unwrap().route, "image_to_video");
        input.model = "happywan".into();
        input.last_frame = Some("last.wav".into());
        assert!(video_request(&input).is_err());
    }
}
