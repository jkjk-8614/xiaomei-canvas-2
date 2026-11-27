use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::chat_client::{ChatRequest, ChatResponse};
use crate::providers::Transport;
use crate::tasks::{Task, TaskKind};

pub fn profile(transport: Transport) -> (&'static str, &'static [&'static str]) {
    match transport {
        Transport::Dreamina => (
            "即梦 CLI",
            &["5.0", "5.0Pro", "4.7", "4.6", "4.5", "4.1", "4.0"],
        ),
        Transport::Codex => ("GPT CLI", &["默认模型", "gpt-5-codex", "o4-mini"]),
        Transport::Antigravity => ("Antigravity CLI", &["默认模型"]),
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
    let program = match transport {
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
        _ => {
            if cfg!(windows) {
                "dreamina.exe"
            } else {
                "dreamina"
            }
        }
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
                "PATH=\"$HOME/.local/bin:$HOME/bin:$PATH\" exec dreamina \"$@\"",
                "dreamina",
            ]);
            cmd
        }
    }
}

fn execute(mut command: Command, seconds: u64) -> Result<Output, String> {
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
    fn drain(mut stream: impl Read) -> Vec<u8> {
        let mut kept = Vec::new();
        let _ = (&mut stream).take(1024 * 1024).read_to_end(&mut kept);
        let _ = std::io::copy(&mut stream, &mut std::io::sink());
        kept
    }
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let stdout = std::thread::spawn(move || drain(stdout));
    let stderr = std::thread::spawn(move || drain(stderr));
    let deadline = Instant::now() + Duration::from_secs(seconds);
    loop {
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

fn checked(command: Command, seconds: u64) -> Result<String, String> {
    let output = execute(command, seconds)?;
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

fn version(kind: Transport, backend: Backend) -> Result<String, String> {
    let mut cmd = command(kind, backend);
    cmd.arg("--version");
    let raw = checked(cmd, 10)?;
    Ok(serde_json::from_str::<Value>(&raw)
        .ok()
        .and_then(|value| value["version"].as_str().map(str::to_owned))
        .unwrap_or(raw))
}

fn detect(kind: Transport) -> Result<(Backend, String), String> {
    if let Ok(version) = version(kind, Backend::Native) {
        return Ok((Backend::Native, version));
    }
    #[cfg(windows)]
    if kind == Transport::Dreamina {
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
    let (backend, version) = detect(kind)?;
    let mut cmd = command(kind, backend);
    let logged_in = match kind {
        Transport::Codex => {
            cmd.args(["login", "status"]);
            execute(cmd, 10).ok().map(|output| output.status.success())
        }
        Transport::Dreamina => {
            cmd.arg("user_credit");
            execute(cmd, 12).ok().and_then(|output| {
                if output.status.success() {
                    return Some(true);
                }
                let text = format!(
                    "{} {}",
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr)
                );
                let lower = text.to_lowercase();
                (lower.contains("not logged")
                    || lower.contains("login required")
                    || lower.contains("please login")
                    || text.contains("未登录"))
                .then_some(false)
            })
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
    if kind != Transport::Antigravity {
        detect(kind)?;
        return Ok(profile(kind)
            .1
            .iter()
            .map(|model| (*model).into())
            .collect());
    }
    let mut cmd = command(kind, Backend::Native);
    cmd.arg("models");
    Ok(parse_agy_models(&checked(cmd, 20)?))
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
    if kind == Transport::Http {
        return Err("请选择 CLI 平台".into());
    }
    let (backend, _) = detect(kind)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let login = match (kind, backend) {
            (Transport::Dreamina, Backend::Wsl) => {
                "wsl.exe -d Ubuntu --exec sh -c \"PATH=$HOME/.local/bin:$HOME/bin:$PATH exec dreamina login\""
            }
            (Transport::Dreamina, _) => "dreamina.exe login",
            (Transport::Codex, _) => "codex.exe login",
            (Transport::Antigravity, _) => "agy.exe acp --login",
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

pub fn chat(kind: Transport, input: &ChatRequest) -> Result<ChatResponse, String> {
    if input.user_prompt.trim().is_empty() {
        return Err("用户要求不能为空".into());
    }
    let dir = RunDirectory::create()?;
    let mut cmd = command(kind, Backend::Native);
    cmd.current_dir(&dir.0);
    let prompt = format!(
        "{}\n\n{}",
        input.system_prompt.trim(),
        input.user_prompt.trim()
    );
    let model = input.model.trim();
    let use_default = model.is_empty() || model == "默认模型";
    let response = match kind {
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
            .arg(&reply);
            if !use_default {
                cmd.arg("--model").arg(model);
            }
            for path in &input.image_paths {
                if !Path::new(path).is_absolute() || !Path::new(path).is_file() {
                    return Err(format!("无法读取参考图：{path}"));
                }
                cmd.arg("--image").arg(path);
            }
            cmd.arg("--").arg(prompt);
            checked(cmd, 180)?;
            std::fs::read_to_string(reply).map_err(|err| format!("读取 GPT CLI 回复失败：{err}"))?
        }
        Transport::Antigravity => {
            if !input.image_paths.is_empty() {
                return Err(
                    "Antigravity CLI 文本模式不接收参考图，请选择 GPT CLI 或支持视觉的 HTTP 平台"
                        .into(),
                );
            }
            cmd.args([
                "--sandbox",
                "--mode",
                "plan",
                "--disable-slash-commands",
                "--output-format",
                "json",
                "--print-timeout",
                "150s",
            ]);
            if !use_default {
                cmd.arg("--model").arg(model);
            }
            cmd.arg(format!("--print={prompt}"));
            let output = checked(cmd, 165)?;
            parse_agy_response(&output)?
        }
        _ => return Err("此平台不支持对话".into()),
    };
    if response.trim().is_empty() {
        return Err("CLI 未返回文本回复".into());
    }
    Ok(ChatResponse {
        reply: response.trim().into(),
        model: input.model.clone(),
        image_count: input.image_paths.len(),
    })
}

fn parse_agy_response(output: &str) -> Result<String, String> {
    let value: Value = serde_json::from_str(output).map_err(|_| "无法解析 Antigravity CLI 回复")?;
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

fn result_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value[key].as_str().or_else(|| value["data"][key].as_str())
}

pub fn dreamina(
    task: &Task,
    output_dir: &Path,
    remember: impl Fn(&str) -> Result<(), String>,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let (backend, _) = detect(Transport::Dreamina)?;
    let output_dir = output_dir.join(&task.id);
    std::fs::create_dir_all(&output_dir).map_err(|err| format!("无法创建即梦输出目录：{err}"))?;
    let target = process_path(backend, &output_dir)?;
    if cancelled() {
        return Err("任务已取消".into());
    }
    let submit_id = if let Some(id) = &task.remote_id {
        id.clone()
    } else {
        let mut cmd = command(Transport::Dreamina, backend);
        cmd.arg(if task.kind == TaskKind::Text2Image {
            "text2image"
        } else {
            "image2image"
        });
        cmd.arg(format!("--prompt={}", task.prompt))
            .arg(format!("--model_version={}", task.model))
            .args(["--resolution_type=2k", "--poll=0"])
            .arg(format!(
                "--generate_num={}",
                task.params["n"].as_u64().unwrap_or(1).clamp(1, 10)
            ));
        let (width, height) = task.params["size"]
            .as_str()
            .and_then(|size| size.split_once('x'))
            .and_then(|(w, h)| Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?)))
            .unwrap_or((1024, 1024));
        cmd.arg(format!("--width={width}"))
            .arg(format!("--height={height}"));
        let dir = RunDirectory::create()?;
        for (index, path) in task.reference_paths.iter().enumerate() {
            let source = Path::new(path);
            let extension = source
                .extension()
                .and_then(|ext| ext.to_str())
                .unwrap_or("png");
            let staged = dir.0.join(format!("reference-{index}.{extension}"));
            std::fs::copy(source, &staged).map_err(|err| format!("无法读取参考图：{err}"))?;
            let staged = process_path(backend, &staged)?;
            if staged.contains(',') {
                return Err("即梦参考图路径不能包含逗号".into());
            }
            cmd.arg(format!("--images={staged}"));
        }
        let output = checked(cmd, 60)?;
        let value: Value = serde_json::from_str(&output)
            .map_err(|_| "无法读取即梦任务编号，请在即梦任务列表确认提交结果")?;
        let id = result_field(&value, "submit_id")
            .filter(|id| !id.is_empty())
            .ok_or_else(|| {
                format!(
                    "即梦未返回任务编号：{}",
                    output.chars().take(300).collect::<String>()
                )
            })?;
        remember(id)?;
        id.into()
    };
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if cancelled() {
            return Err("已停止等待即梦结果".into());
        }
        let mut cmd = command(Transport::Dreamina, backend);
        cmd.arg("query_result")
            .arg(format!("--submit_id={submit_id}"))
            .arg(format!("--download_dir={target}"));
        let output = checked(cmd, 30)?;
        let result: Value = serde_json::from_str(&output).map_err(|_| "无法读取即梦任务状态")?;
        let state = result_field(&result, "gen_status")
            .or_else(|| result_field(&result, "status"))
            .unwrap_or("");
        if matches!(state, "failed" | "fail" | "cancelled" | "error") {
            return Err(format!(
                "即梦任务 {submit_id} 失败：{}",
                output.chars().take(350).collect::<String>()
            ));
        }
        let mut paths: Vec<_> = std::fs::read_dir(&output_dir)
            .map_err(|err| err.to_string())?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.is_file()
                    && path
                        .extension()
                        .and_then(|ext| ext.to_str())
                        .is_some_and(|ext| {
                            matches!(
                                ext.to_ascii_lowercase().as_str(),
                                "png" | "jpg" | "jpeg" | "webp"
                            )
                        })
            })
            .map(|path| path.to_string_lossy().into_owned())
            .collect();
        if !paths.is_empty() {
            paths.sort();
            return Ok(paths);
        }
        if Instant::now() >= deadline {
            return Err(format!(
                "等待即梦任务 {submit_id} 超时。重试会继续查询同一任务。"
            ));
        }
        std::thread::sleep(Duration::from_secs(2));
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
            parse_agy_response(r#"{"status":"ERROR","error":"请登录"}"#).unwrap_err(),
            "请登录"
        );
        assert!(parse_agy_response("broken").is_err());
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
    fn finds_dreamina_submit_id() {
        let response = serde_json::json!({"data":{"submit_id":"task-1"}});
        assert_eq!(result_field(&response, "submit_id"), Some("task-1"));
    }
}
