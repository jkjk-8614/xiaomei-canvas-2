use super::{AppError, AppResult, AppState, clean_cli_path, probe_video, worker};
use crate::{
    commands::lock,
    providers::{self, Transport},
};
use reqwest::blocking::{Response, multipart};
use serde::Deserialize;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::State;

#[path = "video_depth.rs"]
pub mod depth;
#[path = "media_catalog.rs"]
pub mod media_catalog;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Operation {
    Speech,
    Dubbing,
    DepthApi,
    DepthLocal,
    Transcribe,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaRequest {
    operation: Operation,
    video: String,
    run_id: String,
    #[serde(default)]
    provider_id: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    voice: String,
    #[serde(default)]
    wav: bool,
    #[serde(default)]
    text: String,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    reference: String,
    #[serde(default)]
    original_volume: f64,
    #[serde(default)]
    speed: Option<f64>,
    #[serde(default)]
    fps: Option<u32>,
    #[serde(default)]
    invert: bool,
}

fn invalid(msg: &str) -> AppError {
    AppError::Invalid(msg.to_owned())
}
fn check(flag: &AtomicBool) -> AppResult<()> {
    if flag.load(Ordering::Relaxed) {
        return Err(invalid("已停止处理"));
    }
    Ok(())
}
fn command(program: &str) -> Command {
    let mut cmd = crate::video_tools::command(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args(["-v", "error"]);
    cmd
}
fn media_input(cmd: &mut Command, path: &Path) -> AppResult<()> {
    cmd.args([
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        "mov,matroska,webm,wav,mp3,flac,ogg,aac",
        "-i",
    ])
    .arg(clean_cli_path(&path.canonicalize()?));
    Ok(())
}
fn audio_duration(path: &Path) -> AppResult<f64> {
    let mut cmd = command("ffprobe");
    cmd.args([
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=index:format=duration",
        "-of",
        "json",
    ]);
    media_input(&mut cmd, path)?;
    let out = cmd.output().map_err(|_| invalid("请安装 FFprobe"))?;
    let value: serde_json::Value =
        serde_json::from_slice(&out.stdout).map_err(|_| invalid("无法解析音频"))?;
    if value["streams"][0]["index"].is_null() {
        return Err(invalid("未找到可用音轨"));
    }
    value["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.)
        .ok_or_else(|| invalid("音频时长无效"))
}
fn run(cmd: &mut Command) -> AppResult<()> {
    let result = cmd
        .output()
        .map_err(|_| invalid("本地音视频处理需要 FFmpeg"))?;
    if !result.status.success() {
        return Err(invalid("音视频处理失败，请核对媒体格式与编码"));
    }
    Ok(())
}
fn mux(
    video: &Path,
    voice: &Path,
    output: &Path,
    seconds: f64,
    original: f64,
    has_audio: bool,
) -> AppResult<()> {
    let length = audio_duration(voice)?;
    let tempo = (length / seconds).max(1.);
    if tempo > 2.0 {
        return Err(invalid("配音超过原片时长的两倍，请缩短台词或调快语速"));
    }
    let mut cmd = command("ffmpeg");
    cmd.arg("-nostdin");
    media_input(&mut cmd, video)?;
    media_input(&mut cmd, voice)?;
    let mut filter =
        format!("[1:a:0]asetpts=PTS-STARTPTS,atempo={tempo:.6},apad,atrim=duration={seconds:.6}");
    if original > 0. && has_audio {
        filter.push_str(&format!("[dub];[0:a:0]asetpts=PTS-STARTPTS,volume={original:.3}[old];[dub][old]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95"));
    }
    filter.push_str("[mix]");
    cmd.args([
        "-filter_complex",
        &filter,
        "-map",
        "0:v:0",
        "-map",
        "[mix]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        "-t",
        &seconds.to_string(),
    ])
    .arg(output);
    run(&mut cmd)
}
fn receive(response: Response, path: &Path, limit: u64) -> AppResult<()> {
    if response.content_length().is_some_and(|n| n > limit) {
        return Err(invalid("服务返回的媒体文件超过大小限制"));
    }
    let mut file = fs::File::create(path)?;
    let size = std::io::copy(&mut response.take(limit + 1), &mut file)?;
    if size == 0 || size > limit {
        return Err(invalid("未收到有效的媒体文件"));
    }
    Ok(())
}
fn minimax(base: &str, model: &str) -> bool {
    matches!(
        crate::image_client::api_prefix(base).as_str(),
        "https://ai.comfly.org/v1"
    ) && model.starts_with("speech-")
}
fn qwen(base: &str, model: &str) -> bool {
    base.trim_end_matches('/') == "https://maas.qianwenaiapi.com/compatible-mode/v1"
        && model == "qwen3-tts-flash"
}

fn save_voice(
    response: Response,
    base: &str,
    model: &str,
    cache: &Path,
    flag: &AtomicBool,
    wav: bool,
) -> AppResult<PathBuf> {
    if qwen(base, model) {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::io::{BufRead, BufReader, Write};
        let pcm = cache.join("voice.pcm");
        let mut file = fs::File::create(&pcm)?;
        let mut size = 0;
        for line in BufReader::new(response.take(64 * 1024 * 1024)).lines() {
            check(flag)?;
            let line = line?;
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            if data.trim() == "[DONE]" {
                break;
            }
            let value: serde_json::Value =
                serde_json::from_str(data).map_err(|_| invalid("千问音频事件解析失败"))?;
            if value.get("code").is_some_and(|v| !v.is_null()) {
                return Err(invalid("千问语音合成失败，请检查模型与账号授权"));
            }
            if let Some(s) = value["output"]["audio"]["data"].as_str() {
                let bytes = STANDARD
                    .decode(s)
                    .map_err(|_| invalid("千问音频解码失败"))?;
                file.write_all(&bytes)?;
                size += bytes.len();
            }
        }
        drop(file);
        if size == 0 {
            return Err(invalid("平台未返回千问流式音频，请核对服务支持情况"));
        }
        let wav = cache.join("voice.wav");
        run(command("ffmpeg")
            .args(["-nostdin", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i"])
            .arg(pcm)
            .arg(&wav))?;
        return Ok(wav);
    }
    let path = cache.join(if wav { "voice.wav" } else { "voice.mp3" });
    if minimax(base, model) {
        let value: serde_json::Value = serde_json::from_reader(response.take(65 * 1024 * 1024))
            .map_err(|_| invalid("MiniMax 响应格式不正确"))?;
        let hex = value["data"]["audio"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() % 2 == 0 && s.is_ascii())
            .ok_or_else(|| invalid("MiniMax 未返回语音，请检查音色和模型授权"))?;
        let bytes = (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| invalid("MiniMax 音频解码失败"))?;
        fs::write(&path, bytes)?;
    } else {
        receive(response, &path, 32 * 1024 * 1024)?;
    }
    Ok(path)
}
fn post(
    input: &MediaRequest,
    base: &str,
    key: &str,
    source: &Path,
    cache: &Path,
) -> AppResult<Response> {
    let prefix = crate::image_client::api_prefix(base);
    let client = crate::network::blocking()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|_| invalid("无法初始化媒体服务"))?;
    let model = input.model.trim();
    let request = match input.operation {
        Operation::Speech => {
            let speed = input.speed.unwrap_or(1.);
            if input.text.trim().is_empty()
                || input.voice.trim().is_empty()
                || !(0.25..=4.).contains(&speed)
            {
                return Err(invalid("请填写台词、音色和有效语速"));
            }
            if minimax(base, model) {
                client.post("https://ai.comfly.org/minimax/v1/t2a_v2").json(&serde_json::json!({"model":model,"text":input.text.trim(),"stream":false,"voice_setting":{"voice_id":input.voice.trim(),"speed":speed,"vol":1,"pitch":0},"audio_setting":{"format":"mp3","sample_rate":32000,"bitrate":128000,"channel":1}}))
            } else if qwen(base, model) {
                client.post("https://maas.qianwenaiapi.com/api/v1/services/aigc/multimodal-generation/generation").header("X-DashScope-SSE","enable").json(&serde_json::json!({"model":model,"input":{"text":input.text.trim(),"voice":input.voice.trim(),"language_type":"Auto"}}))
            } else {
                let mut body = serde_json::json!({"model":model, "input":input.text.trim(), "voice":input.voice.trim(), "response_format":if input.wav {"wav"} else {"mp3"}});
                if speed != 1. {
                    body["speed"] = speed.into();
                }
                if !input.prompt.trim().is_empty() {
                    body["instructions"] = input.prompt.trim().into();
                }
                client.post(format!("{prefix}/audio/speech")).json(&body)
            }
        }
        Operation::Transcribe => {
            let audio = cache.join("source.wav");
            let mut cmd = command("ffmpeg");
            cmd.arg("-nostdin");
            media_input(&mut cmd, source)?;
            cmd.args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
                .arg(&audio);
            run(&mut cmd)?;
            let form = multipart::Form::new()
                .text("model", model.to_string())
                .file("file", audio)?;
            client
                .post(format!("{prefix}/audio/transcriptions"))
                .multipart(form)
        }
        Operation::DepthApi | Operation::Dubbing => {
            if fs::metadata(source)?.len() > 512 * 1024 * 1024 {
                return Err(invalid("上传原片超过 512 MB，请先裁切或压缩"));
            }
            let mime = super::video_mime_for_path(source).ok_or_else(|| invalid("视频格式无效"))?;
            let ext = source.extension().and_then(|s| s.to_str()).unwrap_or("mp4");
            let part = multipart::Part::file(source)?
                .file_name(format!("input.{ext}"))
                .mime_str(mime)
                .map_err(|_| invalid("视频类型无效"))?;
            let mut form = multipart::Form::new()
                .text("model", model.to_string())
                .part("video", part);
            let route = if input.operation == Operation::Dubbing {
                form = form.text("prompt", input.prompt.clone());
                if !input.reference.is_empty() {
                    let path = Path::new(&input.reference);
                    let ext = path
                        .extension()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_lowercase();
                    if !matches!(ext.as_str(), "mp3" | "wav" | "m4a" | "flac" | "ogg" | "aac")
                        || fs::metadata(path)?.len() > 32 * 1024 * 1024
                        || !(2.0..=30.05).contains(&audio_duration(path)?)
                    {
                        return Err(invalid("请选择 2–30 秒且不超过 32 MB 的参考音频"));
                    }
                    form = form.part(
                        "reference_audio",
                        multipart::Part::file(path)?.file_name(format!("voice.{ext}")),
                    );
                }
                "videos/dubbing"
            } else {
                "videos/depth"
            };
            client.post(format!("{prefix}/{route}")).multipart(form)
        }
        Operation::DepthLocal => return Err(invalid("本地深度无需网络请求")),
    };
    let response = request.bearer_auth(key).send().map_err(|e| {
        invalid(if e.is_timeout() {
            "媒体请求超时，请核对平台任务后再重试"
        } else {
            "媒体请求失败，请检查平台地址和网络"
        })
    })?;
    if !response.status().is_success() {
        return Err(invalid(&format!(
            "媒体接口返回 HTTP {}，请核对平台协议、模型及授权",
            response.status().as_u16()
        )));
    }
    Ok(response)
}

struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn process(state: &AppState, input: MediaRequest, flag: &AtomicBool) -> AppResult<String> {
    let source = Path::new(&input.video);
    let info = probe_video(source)?;
    let seconds = info.duration_seconds;
    let depth = matches!(input.operation, Operation::DepthApi | Operation::DepthLocal);
    if depth && !(0.01..=300.).contains(&seconds) {
        return Err(invalid("深度视频最长 300 秒，请先分段"));
    }
    if !depth && !(4.0..=120.05).contains(&seconds) {
        return Err(invalid("配音视频需为 4–120 秒"));
    }
    if !(0.0..=1.0).contains(&input.original_volume) {
        return Err(invalid("原声音量应在 0–100% 之间"));
    }
    let output_dir = state.current_output_dir().join("生成素材").join("视频").join(if depth {
        "深度视频"
    } else {
        "视频配音"
    });
    fs::create_dir_all(&output_dir)?;
    let id = uuid::Uuid::new_v4().to_string();
    let work = output_dir.join(format!(".work-{id}"));
    fs::create_dir(&work)?;
    let cache = Scratch(work);
    let result = cache.0.join("output.mp4");
    check(flag)?;
    if input.operation == Operation::DepthLocal {
        depth::render(
            &state.0.data_dir,
            source,
            &result,
            &info,
            input.fps.unwrap_or(6),
            input.invert,
            flag,
        )?;
    } else {
        if input.model.trim().is_empty() {
            return Err(invalid("请选择可用的媒体模型"));
        }
        let provider = {
            let db = lock(state)?;
            providers::get(&db, &input.provider_id)?
        };
        if provider.transport != Transport::Http {
            return Err(invalid("请选择已配置的 HTTP 平台"));
        }
        let key = provider
            .active_key()
            .ok_or_else(|| invalid("请先在 API 设置中保存该平台密钥"))?;
        let response = post(&input, &provider.base_url, &key, source, &cache.0)?;
        check(flag)?;
        if input.operation == Operation::Transcribe {
            let mut data = Vec::new();
            response.take(1024 * 1024).read_to_end(&mut data)?;
            let value: serde_json::Value = serde_json::from_slice(&data)
                .map_err(|_| invalid("转写服务需返回包含 text 的 JSON"))?;
            return value["text"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string)
                .ok_or_else(|| invalid("未识别到台词"));
        }
        if input.operation == Operation::Speech {
            let audio = save_voice(
                response,
                &provider.base_url,
                input.model.trim(),
                &cache.0,
                flag,
                input.wav,
            )?;
            check(flag)?;
            mux(
                source,
                &audio,
                &result,
                seconds,
                input.original_volume,
                info.has_audio,
            )?;
        } else {
            receive(response, &result, 512 * 1024 * 1024)?;
        }
    }
    check(flag)?;
    let output = probe_video(&result)
        .map_err(|_| invalid("接口需同步返回可播放的 MP4 文件，请检查服务协议"))?;
    if !depth && !output.has_audio {
        return Err(invalid("配音结果没有音轨"));
    }
    if (output.duration_seconds - seconds).abs() > 0.5 {
        return Err(invalid("结果时长与原片不一致，请检查平台输出"));
    }
    let final_path = output_dir.join(format!("{id}.mp4"));
    fs::rename(result, &final_path)?;
    Ok(final_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn canvas_process_video(
    state: State<'_, AppState>,
    input: MediaRequest,
) -> AppResult<String> {
    let app = state.inner().clone();
    let flag = Arc::new(AtomicBool::new(false));
    let id = input.run_id.clone();
    app.register_chat_cancel(&id, flag.clone());
    let worker_state = app.clone();
    let result = worker(move || process(&worker_state, input, &flag)).await;
    app.release_chat_cancel(&id);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
    };
    #[test]
    fn voice_responses() -> AppResult<()> {
        let tmp = Scratch(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        fs::create_dir(&tmp.0)?;
        for (base, model, body) in [
            (
                "https://ai.comfly.org",
                "speech-2.6-hd",
                r#"{"data":{"audio":"494433"}}"#.to_owned(),
            ),
            (
                "https://openrouter.ai/api/v1",
                "google/gemini-2.5-pro-tts",
                "RIFF".to_owned(),
            ),
        ] {
            let server = TcpListener::bind("127.0.0.1:0")?;
            let url = format!("http://{}", server.local_addr()?);
            let task = std::thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                let mut buf = [0; 1024];
                assert!(socket.read(&mut buf).unwrap() > 0);
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
                    body.len(),
                    body
                )
                .unwrap();
            });
            let wav = model.starts_with("google/");
            let response = reqwest::blocking::Client::builder()
                .no_proxy()
                .build()
                .unwrap()
                .get(url)
                .send()
                .unwrap();
            let file = save_voice(response, base, model, &tmp.0, &AtomicBool::new(false), wav)?;
            assert_eq!(fs::read_to_string(file)?, if wav { "RIFF" } else { "ID3" });
            task.join().unwrap();
        }
        Ok(())
    }
    #[test]
    fn media_routes() -> AppResult<()> {
        let tmp = Scratch(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        fs::create_dir(&tmp.0)?;
        let src = tmp.0.join("fixture.mp4");
        fs::write(&src, "test-video-data")?;
        for (operation, route) in [
            ("speech", "audio/speech"),
            ("depthApi", "videos/depth"),
            ("dubbing", "videos/dubbing"),
        ] {
            let server = TcpListener::bind("127.0.0.1:0")?;
            let base = format!("http://{}", server.local_addr()?);
            let task = std::thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with(&format!("POST /v1/{route} ")));
                let mut len = 0;
                loop {
                    line.clear();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line.trim().is_empty() {
                        break;
                    }
                    if let Some(size) = line.to_lowercase().strip_prefix("content-length:") {
                        len = size.trim().parse::<usize>().unwrap();
                    }
                }
                let mut bytes = vec![0; len];
                reader.read_exact(&mut bytes).unwrap();
                let body = String::from_utf8_lossy(&bytes);
                assert!(body.contains("fixture-model"));
                assert_eq!(body.contains("test-video-data"), operation != "speech");
                assert_eq!(body.contains("fixture-text"), operation == "speech");
                assert_eq!(body.contains("fixture-prompt"), operation != "depthApi");
                socket
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                    .unwrap();
            });
            let req:MediaRequest=serde_json::from_value(serde_json::json!({"operation":operation,"runId":"fixture","video":"fixture.mp4","voice":"fixture-voice","text":"fixture-text","model":"fixture-model","prompt":"fixture-prompt"})).unwrap();
            let result = post(&req, &base, "fixture", &src, &tmp.0);
            if let Ok(res) = result {
                assert_eq!(res.text().unwrap(), "ok")
            } else {
                panic!("local request failed")
            }
            task.join().unwrap();
        }
        Ok(())
    }
}
