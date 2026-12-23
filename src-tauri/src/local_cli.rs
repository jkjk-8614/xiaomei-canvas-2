use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::chat_client::{ChatRequest, ChatResponse};
use crate::chat_stream::StreamChunk;
use crate::providers::Transport;
use crate::tasks::{Task, TaskKind};

pub mod updates;
pub mod installer;
pub mod dreamina_canvas;
pub mod doubao;
pub mod agent_image;
pub const DOUBAO_IMAGE: &str = "豆包图片生成";
pub const DOUBAO_VIDEO: &str = "Seedance 2.0 Fast";

pub const PLACEHOLDER_MODEL: &str = "默认模型";

pub fn profile(transport: Transport) -> (&'static str, &'static [&'static str]) {
    match transport {
        Transport::DoubaoCli => ("豆包 CLI", &[DOUBAO_IMAGE, DOUBAO_VIDEO, "Auto"]),
        Transport::Doubao => ("豆包", &["Seedream 5.5", "Seedream 5.0 Pro", "Seedream 5.0 Flash", "Seedream 4.5", "Seedream 4.0"]),
        Transport::Flow => ("Google Flow", &["Nano Banana 3", "Nano Banana 2.1", "Nano Banana 2 Lite", "Nano Banana Pro"]),
        Transport::DreaminaCanvas => ("即梦画布 CLI", &[]),
        Transport::Codex => ("GPT CLI", &[PLACEHOLDER_MODEL]),
        Transport::Antigravity => ("Antigravity CLI", &[PLACEHOLDER_MODEL]),
        Transport::Http => ("HTTP", &[]),
    }
}

#[derive(Clone, Copy)]
enum Backend {
    Native,
    #[cfg(windows)]
    Wsl,
}

fn command(transport: Transport, backend: Backend) -> Command {
    #[cfg(windows)]
    if matches!(backend, Backend::Native) {
        if let Some(exe) = installer::installed(transport) {
            return Command::new(exe);
        }
    }
    if transport == Transport::DoubaoCli {
        #[cfg(windows)]
        if let Some(root) = std::env::var_os("LOCALAPPDATA") {
            return Command::new(PathBuf::from(root).join("doubao_cli/app/current/doubao.exe"));
        }
        return Command::new("doubao");
    }
    let program = match transport {
        Transport::DreaminaCanvas => {
            #[cfg(windows)]
            if matches!(backend, Backend::Native) {
                if let Some(home) = std::env::var_os("USERPROFILE") {
                    let exe = PathBuf::from(home).join("bin/dreamina-canvas.exe");
                    if exe.is_file() { return Command::new(exe); }
                }
            }
            "dreamina-canvas"
        }
        Transport::Codex => {
            if cfg!(windows) {
                "codex.exe"
            } else {
                "codex"
            }
        }
        Transport::Antigravity => {
            if cfg!(windows) {
                "agy.exe"
            } else {
                "agy"
            }
        }
        _ => unreachable!("not a local CLI"),
    };
    match backend {
        Backend::Native => Command::new(program),
        #[cfg(windows)]
        Backend::Wsl => {
            let mut cmd = Command::new("wsl.exe");
            cmd.args([
                "-d",
                "Ubuntu",
                "--exec",
                "sh",
                "-c",
                "PATH=\"$HOME/.local/bin:$HOME/bin:$PATH\" exec \"$0\" \"$@\"",
                program.trim_end_matches(".exe"),
            ]);
            cmd
        }
    }
}

const OUTPUT_LIMIT: u64 = 1024 * 1024;

fn execute_cancellable(
    command: Command,
    seconds: u64,
    cancel: Option<&AtomicBool>,
    stdout_limit: u64,
) -> Result<Output, String> {
    execute_until(command, seconds, || cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)), stdout_limit)
}

fn execute_until(mut command: Command, seconds: u64, cancelled: impl Fn() -> bool, stdout_limit: u64) -> Result<Output, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => "未找到 CLI，请安装后重新检测".into(),
            _ => format!("无法启动 CLI：{err}"),
        })?;
    fn drain(mut stream: impl Read, limit: u64) -> Vec<u8> {
        let mut kept = Vec::new();
        let _ = (&mut stream).take(limit).read_to_end(&mut kept);
        let _ = std::io::copy(&mut stream, &mut std::io::sink());
        kept
    }
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let stdout = std::thread::spawn(move || drain(stdout, stdout_limit));
    let stderr = std::thread::spawn(move || drain(stderr, OUTPUT_LIMIT));
    let deadline = Instant::now() + Duration::from_secs(seconds);
    loop {
        if cancelled() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELLED_ERR.into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                return Ok(Output {
                    status,
                    stdout: stdout.join().unwrap_or_default(),
                    stderr: stderr.join().unwrap_or_default(),
                });
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(60)),
            other => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(match other {
                    Err(err) => format!("读取 CLI 状态失败：{err}"),
                    _ => "CLI 执行超时".into(),
                });
            }
        }
    }
}

pub const CANCELLED_ERR: &str = "__CLI_CANCELLED__";

fn execute(command: Command, seconds: u64) -> Result<Output, String> {
    execute_cancellable(command, seconds, None, OUTPUT_LIMIT)
}

fn checked_cancellable(
    command: Command,
    seconds: u64,
    cancel: Option<&AtomicBool>,
) -> Result<String, String> {
    checked_output(execute_cancellable(command, seconds, cancel, OUTPUT_LIMIT)?)
}

fn checked_output(output: Output) -> Result<String, String> {
    let stdout = String::from_utf8_lossy(&output.stdout);
    if output.status.success() {
        return Ok(stdout.trim().into());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let details = if stdout.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    Err(format!(
        "CLI 执行失败（{}）：{}",
        output.status,
        details.chars().take(600).collect::<String>()
    ))
}

fn checked(command: Command, seconds: u64) -> Result<String, String> {
    checked_cancellable(command, seconds, None)
}

fn version(kind: Transport, backend: Backend) -> Result<String, String> {
    let mut cmd = command(kind, backend);
    if kind == Transport::DreaminaCanvas {
        return dreamina_canvas::version(backend);
    }
    cmd.arg("--version");
    let raw = checked(cmd, 10)?;
    Ok(serde_json::from_str::<Value>(&raw)
        .ok()
        .and_then(|value| value["version"].as_str().map(str::to_owned))
        .unwrap_or(raw))
}

fn detect(kind: Transport) -> Result<(Backend, String), String> {
    if matches!(kind, Transport::Http | Transport::Flow | Transport::Doubao) {
        return Err("请选择本机 CLI 平台".into());
    }
    if let Ok(version) = version(kind, Backend::Native) {
        return Ok((Backend::Native, version));
    }
    #[cfg(windows)]
    if matches!(kind, Transport::DreaminaCanvas | Transport::Codex | Transport::Antigravity) {
        return version(kind, Backend::Wsl).map(|version| (Backend::Wsl, version));
    }
    Err(format!(
        "未找到可用的 {}，请安装后重新检测",
        profile(kind).0
    ))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    version: String,
    environment: &'static str,
    logged_in: Option<bool>,
}

pub fn status(kind: Transport) -> Result<CliStatus, String> {
    if kind == Transport::Flow {
        return Ok(CliStatus {
            version: "内置窗口".into(),
            environment: "Google Flow",
            logged_in: None,
        });
    }
    let (backend, version) = detect(kind)?;
    let version = updates::display_version(kind, version);
    let mut cmd = command(kind, backend);
    let logged_in = match kind {
        Transport::DreaminaCanvas => dreamina_canvas::logged_in(backend),
        Transport::DoubaoCli => {
            cmd.args(["auth", "status"]);
            execute(cmd, 12).ok().map(|out| out.status.success())
        }
        Transport::Codex => {
            cmd.args(["login", "status"]);
            execute(cmd, 10).ok().map(|output| output.status.success())
        }
        Transport::Antigravity => {
            cmd.args(["login", "--status"]);
            execute(cmd, 10).ok().and_then(|out| match out.status.code() { Some(0) => Some(true), Some(1) => Some(false), _ => None })
        }
        _ => None,
    };
    Ok(CliStatus {
        version,
        environment: match backend {
            Backend::Native => "本机",
            #[cfg(windows)]
            Backend::Wsl => "Ubuntu WSL",
        },
        logged_in,
    })
}

pub fn models(kind: Transport) -> Result<Vec<String>, String> {
    if kind == Transport::DoubaoCli {
        let mut models: Vec<String> = profile(kind).1.iter().map(|id| id.to_string()).collect();
        for item in doubao::dispatch_models()? {
            if !item.name.trim().is_empty() && !models.contains(&item.name) {
                models.push(item.name);
            }
        }
        return Ok(models);
    }
    if kind == Transport::Codex {
        let (backend, _) = detect(kind)?;
        let mut cmd = command(kind, backend);
        cmd.args(["debug", "models"]);
        // The raw catalog includes full model instructions and can exceed 1 MiB.
        let output = execute_cancellable(cmd, 20, None, 16 * OUTPUT_LIMIT)?;
        return parse_codex_models(&checked_output(output)?);
    }
    if kind != Transport::Antigravity {
        if kind != Transport::Flow { detect(kind)?; }
        return Ok(profile(kind)
            .1
            .iter()
            .map(|model| (*model).into())
            .collect());
    }
    let (backend, _) = detect(kind)?;
    let mut cmd = command(kind, backend);
    cmd.arg("models");
    Ok(parse_agy_models(&checked(cmd, 20)?))
}

fn parse_codex_models(output: &str) -> Result<Vec<String>, String> {
    #[derive(serde::Deserialize)]
    struct Catalog {
        models: Vec<Model>,
    }
    #[derive(serde::Deserialize)]
    struct Model {
        slug: String,
        visibility: String,
    }
    let catalog: Catalog = serde_json::from_str(output)
        .map_err(|err| format!("无法解析 Codex 模型目录：{err}"))?;
    let mut models = Vec::new();
    for model in catalog.models {
        let id = model.slug.trim();
        if model.visibility == "list" && !id.is_empty() && !models.iter().any(|m| m == id) {
            models.push(id.to_owned());
        }
    }
    Ok(models)
}

fn parse_agy_models(output: &str) -> Vec<String> {
    let mut models: Vec<String> = Vec::new();
    for (id, _) in output.lines().filter_map(|line| line.split_once('\t')) {
        let id = id.trim();
        if !id.is_empty() && !models.iter().any(|model| model == id) {
            models.push(id.into());
        }
    }
    models
}

pub fn open_login(kind: Transport) -> Result<(), String> {
    if kind == Transport::Flow { return Err("请从画布打开 Flow 内置窗口".into()); }
    if kind == Transport::Http {
        return Err("请选择 CLI 平台".into());
    }
    let (backend, _) = detect(kind)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let login = match (kind, backend) {
            (Transport::DoubaoCli | Transport::Codex | Transport::Antigravity, Backend::Native) => {
                command(kind, backend).arg("login").creation_flags(0x00000010)
                    .spawn().map_err(|err| format!("无法打开登录窗口：{err}"))?;
                return Ok(());
            }
            (Transport::DreaminaCanvas, Backend::Wsl) => r#"wsl.exe -d Ubuntu --exec sh -c "PATH=$HOME/.local/bin:$HOME/bin:$PATH exec dreamina-canvas auth login""#,
            (Transport::DreaminaCanvas, Backend::Native) => {
                Command::new(command(kind, backend).get_program())
                    .args(["auth", "login"]).creation_flags(0x00000010)
                    .spawn().map_err(|err| format!("无法打开登录窗口：{err}"))?;
                return Ok(());
            }
            (Transport::Codex, Backend::Wsl) => r#"wsl.exe -d Ubuntu --exec sh -c "PATH=$HOME/.local/bin:$HOME/bin:$PATH exec codex login""#,
            (Transport::Antigravity, Backend::Wsl) => r#"wsl.exe -d Ubuntu --exec sh -c "PATH=$HOME/.local/bin:$HOME/bin:$PATH exec agy login""#,
            _ => unreachable!(),
        };
        let root = std::env::var_os("SystemRoot").ok_or("找不到 Windows 系统目录")?;
        Command::new(PathBuf::from(root).join("System32/cmd.exe"))
            .args(["/d", "/k"])
            .raw_arg(login)
            .current_dir(std::env::temp_dir())
            .creation_flags(0x00000010)
            .spawn()
            .map_err(|err| format!("无法打开登录窗口：{err}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = backend;
        Err("请在系统终端运行页面所示的登录命令".into())
    }
}

struct RunDirectory(PathBuf);

impl RunDirectory {
    fn create() -> Result<Self, String> {
        let path = std::env::temp_dir().join(format!("xiaomei-cli-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path).map_err(|err| format!("无法创建 CLI 临时目录：{err}"))?;
        Ok(Self(path))
    }
}

impl Drop for RunDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn stage_agy_images(dir: &Path, image_paths: &[String]) -> Result<Vec<(String, String)>, String> {
    let mut staged = Vec::with_capacity(image_paths.len());
    for (idx, raw_path) in image_paths.iter().enumerate() {
        let src = Path::new(raw_path);
        if !src.is_absolute() || !src.is_file() {
            return Err(format!("无法读取参考图：{raw_path}"));
        }
        let ext = src
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .filter(|s| matches!(s.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp"))
            .unwrap_or_else(|| "png".to_string());
        let rel_name = format!("ref_{}.{}", idx + 1, ext);
        let dst = dir.join(&rel_name);
        std::fs::copy(src, &dst).map_err(|err| format!("暂存参考图失败（{raw_path}）：{err}"))?;
        let orig_name = src
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&rel_name)
            .to_string();
        staged.push((rel_name, orig_name));
    }
    Ok(staged)
}

fn build_agy_prompt(base_prompt: &str, staged_images: &[(String, String)]) -> String {
    if staged_images.is_empty() {
        return format!(
            "【强制执行模式：纯文本对话】\n你当前运行在节点画布的「智能对话」节点中，下游由独立节点负责出图或后续处理。\n严禁调用 generate_image、image-generator、invoke_subagent、run_command、write_to_file、replace_file_content、ask_question 或任何生图/写文件/终端/交互工具，请直接输出最终纯文本回答。\n\n{base_prompt}"
        );
    }
    let list = staged_images
        .iter()
        .enumerate()
        .map(|(idx, (rel_name, orig_name))| {
            format!("- 图{}：当前目录下的 `{rel_name}`（原文件名：{orig_name}）", idx + 1)
        })
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "【强制执行模式：纯文本视觉对话】\n你当前运行在节点画布的「智能对话」节点中，下游由独立绘画节点负责出图。\n硬性规则：\n1. 仅允许使用只读文件工具在同一个步骤内并行读取当前工作目录下的全部参考图片（共 {} 张）；\n2. 严禁调用 generate_image、image-generator、invoke_subagent、run_command、write_to_file、replace_file_content、ask_question 或任何生图/写文件/终端/交互工具；\n3. 不要真的去生成图片或修改文件，必须直接输出可供用户或下游生图节点使用的纯文本内容；称呼图片时只写“图1”“图2”等编号，不要提及或暴露临时文件名与本地文件路径。\n\n参考图清单：\n{}\n\n{}",
        staged_images.len(),
        list,
        base_prompt
    )
}

#[derive(Debug, PartialEq, Eq)]
enum AgyStreamEvent {
    TextDelta(String),
    Reasoning(String),
    Result {
        status: String,
        response: String,
        error: Option<String>,
    },
}

fn extract_ref_image_label(path: &str, total_images: usize) -> String {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if let Some(rest) = file_name.strip_prefix("ref_")
        && let Some(num_str) = rest.split('.').next()
        && let Ok(idx) = num_str.parse::<usize>()
    {
        return if total_images > 0 {
            format!("正在读取参考图 图{idx}（共 {total_images} 张）…\n")
        } else {
            format!("正在读取参考图 图{idx}…\n")
        };
    }
    "正在读取参考图…\n".to_string()
}

fn parse_agy_stream_line(line: &str, total_images: usize) -> Option<AgyStreamEvent> {
    let trimmed = line.trim();
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return None;
    }
    let value: Value = serde_json::from_str(trimmed).ok()?;
    if let Some(event) = value.get("event").and_then(|v| v.as_str()) {
        match event {
            "step_update" => {
                let update = value.get("step_update")?;
                let step_type = update.get("step_type").and_then(|v| v.as_str()).unwrap_or("");
                let state = update.get("state").and_then(|v| v.as_str()).unwrap_or("");
                if step_type == "agent_response" {
                    for thought_key in ["thinking_delta", "thought_delta", "reasoning_delta"] {
                        if let Some(thought) = update
                            .get(thought_key)
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                        {
                            return Some(AgyStreamEvent::Reasoning(thought.to_string()));
                        }
                    }
                    if let Some(delta) = update
                        .get("text_delta")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                    {
                        return Some(AgyStreamEvent::TextDelta(delta.to_string()));
                    }
                } else if step_type == "tool" && state == "ACTIVE" {
                    let tool_name = update.get("tool_name").and_then(|v| v.as_str()).unwrap_or("");
                    if matches!(tool_name, "read_file" | "view_file") {
                        let path = update
                            .pointer("/tool_info/parameters/Path")
                            .or_else(|| update.pointer("/tool_info/parameters/path"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        return Some(AgyStreamEvent::Reasoning(extract_ref_image_label(
                            path,
                            total_images,
                        )));
                    }
                }
                return None;
            }
            "result" => {
                let result = value.get("result")?;
                return Some(AgyStreamEvent::Result {
                    status: result
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    response: result
                        .get("response")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    error: result
                        .get("error")
                        .and_then(|v| v.as_str())
                        .map(str::to_string),
                });
            }
            _ => return None,
        }
    }
    if let Some(status) = value.get("status").and_then(|v| v.as_str()) {
        return Some(AgyStreamEvent::Result {
            status: status.to_string(),
            response: value
                .get("response")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string(),
            error: value
                .get("error")
                .and_then(|v| v.as_str())
                .map(str::to_string),
        });
    }
    None
}

struct AgyStreamState {
    streamed_text: String,
    streamed_reasoning: String,
    final_result: Option<(String, String, Option<String>)>,
    raw_lines: Vec<String>,
}

fn execute_agy_stream(
    mut command: Command,
    seconds: u64,
    total_images: usize,
    cancel: Option<&AtomicBool>,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> Result<(String, String, bool), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => "未找到 Antigravity CLI，请安装后重新检测".into(),
            _ => format!("无法启动 Antigravity CLI：{err}"),
        })?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    let (tx, rx) = std::sync::mpsc::channel::<AgyStreamEvent>();
    let state = Arc::new(Mutex::new(AgyStreamState {
        streamed_text: String::new(),
        streamed_reasoning: String::new(),
        final_result: None,
        raw_lines: Vec::new(),
    }));
    let reader_state = Arc::clone(&state);
    let stdout_thread = std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if let Some(ev) = parse_agy_stream_line(&line, total_images) {
                if let Ok(mut guard) = reader_state.lock() {
                    match &ev {
                        AgyStreamEvent::TextDelta(t) => guard.streamed_text.push_str(t),
                        AgyStreamEvent::Reasoning(r) => guard.streamed_reasoning.push_str(r),
                        AgyStreamEvent::Result {
                            status,
                            response,
                            error,
                        } => {
                            guard.final_result = Some((
                                status.clone(),
                                response.clone(),
                                error.clone(),
                            ));
                        }
                    }
                }
                let _ = tx.send(ev);
            } else if !line.trim().is_empty()
                && let Ok(mut guard) = reader_state.lock()
                && guard.raw_lines.len() < 40
            {
                guard.raw_lines.push(line);
            }
        }
    });
    let stderr_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut s = stderr;
        let _ = (&mut s).take(256 * 1024).read_to_end(&mut buf);
        let _ = std::io::copy(&mut s, &mut std::io::sink());
        String::from_utf8_lossy(&buf).trim().to_string()
    });

    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut cancelled = false;
    let mut exit_status = None;

    let drain_events = |rx: &std::sync::mpsc::Receiver<AgyStreamEvent>,
                        on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
                        cancelled: &mut bool| {
        while let Ok(ev) = rx.try_recv() {
            let keep_going = match &ev {
                AgyStreamEvent::TextDelta(t) => on_chunk(StreamChunk::Content(t)),
                AgyStreamEvent::Reasoning(r) => on_chunk(StreamChunk::Reasoning(r)),
                AgyStreamEvent::Result { .. } => true,
            };
            if !keep_going {
                *cancelled = true;
                break;
            }
        }
    };

    loop {
        drain_events(&rx, on_chunk, &mut cancelled);
        if cancelled || cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            cancelled = true;
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_status = Some(status);
                break;
            }
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(45));
            }
            other => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_thread.join();
                let _ = stderr_thread.join();
                return Err(match other {
                    Err(err) => format!("读取 Antigravity CLI 状态失败：{err}"),
                    _ => "Antigravity CLI 执行超时（可切换更快的模型如 gemini-4-hydrogen-medium 或减少单次图片数量）".into(),
                });
            }
        }
    }

    let _ = stdout_thread.join();
    let stderr_text = stderr_thread.join().unwrap_or_default();
    drain_events(&rx, on_chunk, &mut cancelled);

    let guard = state
        .lock()
        .map_err(|_| "读取 Antigravity CLI 流式状态失败".to_string())?;
    if cancelled {
        return Ok((
            guard.streamed_text.trim().to_string(),
            guard.streamed_reasoning.trim().to_string(),
            true,
        ));
    }
    if let Some((status, response, error)) = &guard.final_result {
        if status != "SUCCESS" {
            return Err(error
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or("Antigravity CLI 未完成对话")
                .to_string());
        }
        let body = if response.trim().is_empty() {
            guard.streamed_text.trim().to_string()
        } else {
            response.trim().to_string()
        };
        return Ok((body, guard.streamed_reasoning.trim().to_string(), false));
    }
    if !guard.streamed_text.trim().is_empty() {
        return Ok((
            guard.streamed_text.trim().to_string(),
            guard.streamed_reasoning.trim().to_string(),
            false,
        ));
    }
    if let Some(status) = exit_status
        && !status.success()
    {
        let details = if !stderr_text.is_empty() {
            stderr_text
        } else {
            guard.raw_lines.join("\n")
        };
        return Err(format!(
            "Antigravity CLI 执行失败（{}）：{}",
            status,
            details.chars().take(600).collect::<String>()
        ));
    }
    Err("无法解析 Antigravity CLI 回复".into())
}

pub fn chat(kind: Transport, input: &ChatRequest) -> Result<ChatResponse, String> {
    chat_with_cancel(kind, input, None)
}

pub fn chat_with_cancel(
    kind: Transport,
    input: &ChatRequest,
    cancel: Option<&AtomicBool>,
) -> Result<ChatResponse, String> {
    chat_stream_with_cancel(kind, input, cancel, &mut |_| true)
}

fn format_cli_prompt(input: &ChatRequest) -> String {
    let mut sections = Vec::new();
    let sys = input.system_prompt.trim();
    if !sys.is_empty() {
        sections.push(sys.to_string());
    }
    let history_lines: Vec<String> = input
        .history
        .iter()
        .filter_map(|turn| {
            let content = turn.content.trim();
            if content.is_empty() {
                return None;
            }
            let speaker = match turn.role.trim() {
                "assistant" => "助手",
                "user" => "用户",
                _ => return None,
            };
            Some(format!("{speaker}：{content}"))
        })
        .collect();
    if !history_lines.is_empty() {
        sections.push(format!("【历史对话回顾】\n{}", history_lines.join("\n")));
        sections.push(format!("【本轮要求】\n{}", input.user_prompt.trim()));
    } else {
        sections.push(input.user_prompt.trim().to_string());
    }
    sections.join("\n\n")
}

pub fn chat_stream_with_cancel(
    kind: Transport,
    input: &ChatRequest,
    cancel: Option<&AtomicBool>,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> Result<ChatResponse, String> {
    if input.user_prompt.trim().is_empty() {
        return Err("用户要求不能为空".into());
    }
    if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
        return Ok(ChatResponse {
            reply: String::new(),
            model: input.model.clone(),
            image_count: input.image_paths.len(),
            reasoning: None,
            cancelled: true,
        });
    }
    let dir = RunDirectory::create()?;
    let (backend, _) = detect(kind)?;
    let mut cmd = command(kind, backend);
    cmd.current_dir(&dir.0);
    let prompt = format_cli_prompt(input);
    let model = input.model.trim();
    let use_default = model.is_empty() || model == PLACEHOLDER_MODEL;
    let (raw_response, extra_reasoning, was_cancelled) = match kind {
        Transport::DoubaoCli => {
            let refs = stage_agy_images(&dir.0, &input.image_paths)?;
            let prompt = build_agy_prompt(&prompt, &refs);
            if !use_default { cmd.args(["--model", model]); }
            cmd.args(["-p", &format!("只回复文本，不执行命令或生成文件。{prompt}"), "--json"]);
            let result = doubao::result(&checked_cancellable(cmd, 300, cancel)?)?;
            (doubao::content(&result).to_owned(), String::new(), false)
        }
        Transport::Codex => {
            let reply = dir.0.join("reply.txt");
            cmd.args([
                "--ask-for-approval",
                "never",
                "exec",
                "--sandbox",
                "read-only",
                "--skip-git-repo-check",
                "--ephemeral",
                "--ignore-user-config",
                "--output-last-message",
            ])
            .arg(process_path(backend, &reply)?);
            if !use_default {
                cmd.arg("--model").arg(model);
            }
            for path in &input.image_paths {
                if !Path::new(path).is_absolute() || !Path::new(path).is_file() {
                    return Err(format!("无法读取参考图：{path}"));
                }
                cmd.arg("--image").arg(process_path(backend, Path::new(path))?);
            }
            cmd.arg("--").arg(prompt);
            match checked_cancellable(cmd, 180, cancel) {
                Ok(_) => {
                    let body = std::fs::read_to_string(reply)
                        .map_err(|err| format!("读取 GPT CLI 回复失败：{err}"))?;
                    let _ = on_chunk(StreamChunk::Content(&body));
                    (body, String::new(), false)
                }
                Err(err) if err == CANCELLED_ERR => (String::new(), String::new(), true),
                Err(err) => return Err(err),
            }
        }
        Transport::Antigravity => {
            let staged_images = stage_agy_images(&dir.0, &input.image_paths)?;
            let final_prompt = build_agy_prompt(&prompt, &staged_images);
            let timeout_secs = if staged_images.is_empty() { 180 } else { 240 };
            cmd.args([
                "--sandbox",
                "--disable-slash-commands",
                "--output-format",
                "stream-json",
                "--print-timeout",
            ])
            .arg(format!("{timeout_secs}s"));
            if !use_default {
                cmd.arg("--model").arg(model);
            }
            cmd.arg(format!("--print={final_prompt}"));
            execute_agy_stream(cmd, timeout_secs + 20, staged_images.len(), cancel, on_chunk)?
        }
        _ => return Err("此平台不支持对话".into()),
    };
    let (inline_reasoning, reply) = crate::chat_client::split_think_blocks(&raw_response);
    let combined_reasoning = [extra_reasoning.trim().to_string(), inline_reasoning]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    if was_cancelled {
        return Ok(ChatResponse {
            reply,
            model: input.model.clone(),
            image_count: input.image_paths.len(),
            reasoning: (!combined_reasoning.is_empty()).then_some(combined_reasoning),
            cancelled: true,
        });
    }
    if reply.is_empty() && combined_reasoning.is_empty() {
        return Err("CLI 未返回文本回复".into());
    }
    Ok(ChatResponse {
        reply,
        model: input.model.clone(),
        image_count: input.image_paths.len(),
        reasoning: (!combined_reasoning.is_empty()).then_some(combined_reasoning),
        cancelled: false,
    })
}

#[cfg(test)]
fn parse_agy_response(output: &str) -> Result<String, String> {
    let trimmed = output.trim();
    let value: Value = serde_json::from_str(trimmed)
        .or_else(|_| {
            trimmed
                .lines()
                .rev()
                .find_map(|line| {
                    let candidate = line.trim();
                    if candidate.starts_with('{') && candidate.ends_with('}') {
                        serde_json::from_str::<Value>(candidate).ok()
                    } else {
                        None
                    }
                })
                .ok_or(())
        })
        .map_err(|_| "无法解析 Antigravity CLI 回复")?;
    if value["status"] != "SUCCESS" {
        return Err(value["error"]
            .as_str()
            .unwrap_or("Antigravity CLI 未完成对话")
            .into());
    }
    Ok(value["response"].as_str().unwrap_or_default().into())
}

fn process_path(backend: Backend, path: &Path) -> Result<String, String> {
    let path = path.to_str().ok_or("CLI 路径不是有效的 Unicode")?;
    match backend {
        Backend::Native => Ok(path.into()),
        #[cfg(windows)]
        Backend::Wsl => {
            let mut cmd = Command::new("wsl.exe");
            cmd.args(["-d", "Ubuntu", "--exec", "wslpath", "-a", "-u", "--", path]);
            checked(cmd, 10)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cli_reply_and_upstream_failure() {
        assert_eq!(
            parse_agy_response(r#"{"status":"SUCCESS","response":"完成"}"#).unwrap(),
            "完成"
        );
        assert_eq!(
            parse_agy_response("warning: something\n{\"status\":\"SUCCESS\",\"response\":\"带前缀也成功\"}").unwrap(),
            "带前缀也成功"
        );
        assert_eq!(
            parse_agy_response(r#"{"status":"ERROR","error":"请登录"}"#).unwrap_err(),
            "请登录"
        );
        assert!(parse_agy_response("broken").is_err());
    }

    #[test]
    fn stages_reference_images_and_builds_visual_prompt() {
        let dir = RunDirectory::create().unwrap();
        let src_dir = RunDirectory::create().unwrap();
        let img1 = src_dir.0.join("美食_01.JPG");
        let img2 = src_dir.0.join("无扩展图");
        std::fs::write(&img1, b"jpg-bytes").unwrap();
        std::fs::write(&img2, b"png-bytes").unwrap();

        let staged = stage_agy_images(
            &dir.0,
            &[
                img1.to_string_lossy().into_owned(),
                img2.to_string_lossy().into_owned(),
            ],
        )
        .unwrap();
        assert_eq!(staged.len(), 2);
        assert_eq!(staged[0].0, "ref_1.jpg");
        assert_eq!(staged[1].0, "ref_2.png");
        assert_eq!(std::fs::read(dir.0.join("ref_1.jpg")).unwrap(), b"jpg-bytes");
        assert_eq!(std::fs::read(dir.0.join("ref_2.png")).unwrap(), b"png-bytes");

        let built = build_agy_prompt("分析三张图", &staged);
        assert!(built.contains("共 2 张"));
        assert!(built.contains("`ref_1.jpg`"));
        assert!(built.contains("`ref_2.png`"));
        assert!(built.contains("分析三张图"));

        assert!(stage_agy_images(&dir.0, &["relative.png".into()]).is_err());
    }

    #[test]
    fn parses_visible_codex_models_in_catalog_order() {
        let output = r#"{"models":[
            {"slug":"z","visibility":"list","display_name":"Z"},
            {"slug":"internal","visibility":"hide"},
            {"slug":" z ","visibility":"list"},
            {"slug":" ","visibility":"list"},
            {"slug":"a","visibility":"list"}
        ]}"#;
        assert_eq!(parse_codex_models(output).unwrap(), ["z", "a"]);
        assert!(parse_codex_models(r#"{"models":[]}"#).unwrap().is_empty());
        assert!(parse_codex_models("{}").is_err());
        assert!(parse_codex_models("invalid").is_err());
    }

    #[test]
    #[ignore = "requires an installed Codex CLI with a model catalog"]
    fn discovers_local_codex_models() {
        let catalog = models(Transport::Codex).unwrap();
        println!("{catalog:?}");
        assert!(!catalog.is_empty());
    }

    #[test]
    fn parses_agy_model_catalog_without_progress_or_duplicates() {
        let output = "Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\ngemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)\nclaude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\n";
        assert_eq!(
            parse_agy_models(output),
            vec!["gemini-3.8-flash-high", "gemini-3.8-flash-medium", "claude-sonnet-4-6"]
        );
        assert!(parse_agy_models("Fetching available models...").is_empty());
    }

    #[test]
    fn formats_cli_prompt_with_history_and_honors_pre_cancel() {
        let req = ChatRequest {
            provider_id: "p1".into(),
            model: "gemini-3.8-flash".into(),
            system_prompt: "你是电商视觉专家".into(),
            user_prompt: "请补充构图".into(),
            image_paths: vec![],
            run_id: Some("r1".into()),
            history: vec![
                crate::chat_client::ChatHistoryTurn {
                    role: "user".into(),
                    content: "分析图1风格".into(),
                },
                crate::chat_client::ChatHistoryTurn {
                    role: "assistant".into(),
                    content: "暖调中式木框风格".into(),
                },
            ],
            temperature: Some(0.5),
            max_tokens: Some(1024),
        };
        let prompt = format_cli_prompt(&req);
        assert!(prompt.contains("你是电商视觉专家"));
        assert!(prompt.contains("【历史对话回顾】"));
        assert!(prompt.contains("用户：分析图1风格"));
        assert!(prompt.contains("助手：暖调中式木框风格"));
        assert!(prompt.contains("【本轮要求】\n请补充构图"));

        let cancelled = AtomicBool::new(true);
        let resp = chat_with_cancel(Transport::Antigravity, &req, Some(&cancelled)).unwrap();
        assert!(resp.cancelled);
        assert!(resp.reply.is_empty());
    }

    #[test]
    fn parses_agy_stream_json_events_and_enforces_text_only_guard() {
        let tool_line = r#"{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"tool","tool_name":"read_file","tool_info":{"parameters":{"Path":"C:\\temp\\ref_2.png"}}}}"#;
        assert_eq!(
            parse_agy_stream_line(tool_line, 3),
            Some(AgyStreamEvent::Reasoning("正在读取参考图 图2（共 3 张）…\n".into()))
        );

        let delta_line = r#"{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"agent_response","text_delta":"暖调原木相框"}}"#;
        assert_eq!(
            parse_agy_stream_line(delta_line, 3),
            Some(AgyStreamEvent::TextDelta("暖调原木相框".into()))
        );

        let result_line = r#"{"event":"result","result":{"status":"SUCCESS","response":"完整中文提示词"}}"#;
        assert_eq!(
            parse_agy_stream_line(result_line, 3),
            Some(AgyStreamEvent::Result {
                status: "SUCCESS".into(),
                response: "完整中文提示词".into(),
                error: None,
            })
        );

        let text_only = build_agy_prompt("生成新年海报场景描述", &[]);
        assert!(text_only.contains("严禁调用 generate_image"));
        assert!(text_only.contains("生成新年海报场景描述"));
    }

    #[test]
    #[ignore = "requires a logged-in Doubao CLI"]
    fn discovers_local_doubao_models() {
        assert_eq!(status(Transport::DoubaoCli).unwrap().logged_in, Some(true));
        let models = models(Transport::DoubaoCli).unwrap();
        assert!(models.len() > 3 && models.iter().any(|s| s == DOUBAO_VIDEO));
    }


}
