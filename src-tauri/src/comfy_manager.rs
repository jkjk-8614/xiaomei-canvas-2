use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub const AUTOSTART_VBS_NAME: &str = "XiaomeiComfyUI.vbs";
pub const SCRIPT_NAME: &str = "comfy-autostart.ps1";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComfySetup {
    pub install_dir: String,
    pub running: bool,
    pub autostart_enabled: bool,
    pub autostart_path: String,
    pub can_autostart: bool,
    pub output_log: String,
    pub error_log: String,
    pub status_log: String,
}

fn startup_dir() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    Some(
        PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("Startup"),
    )
}

fn autostart_path() -> Option<PathBuf> {
    Some(startup_dir()?.join(AUTOSTART_VBS_NAME))
}

fn script_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SCRIPT_NAME)
}

fn log_paths() -> (PathBuf, PathBuf, PathBuf) {
    let tmp = std::env::temp_dir();
    (
        tmp.join("comfy-autostart.out.log"),
        tmp.join("comfy-autostart.err.log"),
        tmp.join("comfy-autostart-status.log"),
    )
}

pub fn port_of(url: &str) -> u16 {
    let without_scheme = url.trim().trim_end_matches('/');
    let host_part = without_scheme
        .split("://")
        .nth(1)
        .unwrap_or(without_scheme);
    let host_port = host_part.split('/').next().unwrap_or("");
    host_port
        .rsplit_once(':')
        .and_then(|(_, p)| p.parse::<u16>().ok())
        .unwrap_or(8188)
}

pub fn is_running(port: u16) -> bool {
    let addr = format!("127.0.0.1:{port}");
    let Ok(mut addrs) = addr.to_socket_addrs() else {
        return false;
    };
    let Some(target) = addrs.next() else {
        return false;
    };
    TcpStream::connect_timeout(&target, Duration::from_millis(400)).is_ok()
}

fn write_start_script(data_dir: &Path, install_dir: &str) -> AppResult<PathBuf> {
    let target = script_path(data_dir);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let (out_log, err_log, status_log) = log_paths();
    let script = format!(
        r#"# Managed by Xiaomei Canvas. Auto-start ComfyUI at logon, skip when the port is already in use.
param([string]$Root = "{install}")

$ErrorActionPreference = 'SilentlyContinue'
$Port = 8188
$Python = Join-Path $Root 'python_embeded\python.exe'
$OutLog = "{out}"
$ErrLog = "{err}"
$StatusLog = "{status}"

function Write-Log([string]$Message) {{
    ('[{{0}}] {{1}}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) |
        Out-File -FilePath $StatusLog -Append -Encoding UTF8
}}

if (-not (Test-Path $Python)) {{
    Write-Log "python_embeded not found under $Root, abort"
    exit 1
}}

$listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($listening) {{
    Write-Log "port $Port already listening, skip"
    exit 0
}}

Start-Sleep -Seconds 20

Start-Process -FilePath $Python `
    -ArgumentList '-s', 'ComfyUI\main.py', '--windows-standalone-build', '--listen', '127.0.0.1', '--port', "$Port" `
    -WorkingDirectory $Root `
    -WindowStyle Hidden `
    -RedirectStandardOutput $OutLog `
    -RedirectStandardError $ErrLog

Write-Log "started ComfyUI on port $Port"
exit 0
"#,
        install = install_dir.replace('"', ""),
        out = out_log.display(),
        err = err_log.display(),
        status = status_log.display(),
    );
    std::fs::write(&target, script)?;
    Ok(target)
}

fn write_autostart_vbs(script: &Path, install_dir: &str) -> AppResult<PathBuf> {
    let target = autostart_path()
        .ok_or_else(|| AppError::State("无法定位启动文件夹".into()))?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let content = format!(
        "' Xiaomei Canvas managed auto-start for ComfyUI\r\n\
Option Explicit\r\n\
Dim shell, cmd\r\n\
Set shell = CreateObject(\"WScript.Shell\")\r\n\
cmd = \"powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"\"{script}\"\" -Root \"\"{root}\"\"\"\r\n\
shell.Run cmd, 0, False\r\n",
        script = script.display(),
        root = install_dir.replace('"', ""),
    );
    std::fs::write(&target, content)?;
    Ok(target)
}

pub fn info(data_dir: &Path, install_dir: &str, port: u16) -> ComfySetup {
    let _ = data_dir;
    let vbs = autostart_path();
    let (out_log, err_log, status_log) = log_paths();
    ComfySetup {
        install_dir: install_dir.to_string(),
        running: is_running(port),
        autostart_enabled: vbs.as_ref().map(|p| p.is_file()).unwrap_or(false),
        autostart_path: vbs
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        can_autostart: !install_dir.trim().is_empty() && Path::new(install_dir).is_dir(),
        output_log: out_log.to_string_lossy().into_owned(),
        error_log: err_log.to_string_lossy().into_owned(),
        status_log: status_log.to_string_lossy().into_owned(),
    }
}

pub fn set_autostart(data_dir: &Path, enabled: bool, install_dir: &str) -> AppResult<ComfySetup> {
    let vbs = autostart_path()
        .ok_or_else(|| AppError::State("无法定位启动文件夹".into()))?;
    if enabled {
        let trimmed = install_dir.trim();
        if trimmed.is_empty() {
            return Err(AppError::Invalid("请先设置 ComfyUI 安装目录".into()));
        }
        if !Path::new(trimmed).is_dir() {
            return Err(AppError::Invalid("ComfyUI 安装目录不存在".into()));
        }
        let script = write_start_script(data_dir, trimmed)?;
        write_autostart_vbs(&script, trimmed)?;
    } else if vbs.exists() {
        std::fs::remove_file(&vbs)?;
    }
    Ok(info(data_dir, install_dir, 8188))
}

pub fn start(install_dir: &str) -> AppResult<String> {
    let root = PathBuf::from(install_dir.trim());
    if !root.is_dir() {
        return Err(AppError::Invalid("ComfyUI 安装目录不存在".into()));
    }
    let python = root.join("python_embeded").join("python.exe");
    let (out_log, err_log, _) = log_paths();

    if python.is_file() {
        let out = std::fs::File::create(&out_log)?;
        let err = std::fs::File::create(&err_log)?;
        Command::new(&python)
            .args([
                "-s",
                "ComfyUI\\main.py",
                "--windows-standalone-build",
                "--listen",
                "127.0.0.1",
                "--port",
                "8188",
            ])
            .current_dir(&root)
            .stdout(out)
            .stderr(err)
            .spawn()
            .map_err(|e| AppError::Invalid(format!("启动失败：{e}")))?;
        return Ok("已启动 ComfyUI，首次加载约需 30–60 秒".into());
    }

    for name in ["run_nvidia_gpu.bat", "run_cpu.bat", "run.bat"] {
        let candidate = root.join(name);
        if candidate.is_file() {
            Command::new("cmd")
                .args(["/C", "start", "", &candidate.to_string_lossy()])
                .current_dir(&root)
                .spawn()
                .map_err(|e| AppError::Invalid(format!("启动失败：{e}")))?;
            return Ok(format!("已通过 {name} 启动 ComfyUI"));
        }
    }

    Err(AppError::Invalid(
        "该目录缺少 python_embeded 或启动脚本，无法自动启动".into(),
    ))
}

pub fn stop(port: u16) -> AppResult<String> {
    if !is_running(port) {
        return Ok("ComfyUI 当前未运行".into());
    }
    let output = Command::new("netstat")
        .args(["-ano", "-p", "tcp"])
        .output()
        .map_err(|e| AppError::Invalid(format!("无法读取端口占用：{e}")))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let needle = format!(":{port}");
    let mut pids: Vec<String> = Vec::new();
    for line in text.lines() {
        if !line.contains("LISTENING") || !line.contains(&needle) {
            continue;
        }
        if let Some(pid) = line.split_whitespace().last()
            && pid.chars().all(|c| c.is_ascii_digit())
        {
            pids.push(pid.to_string());
        }
    }
    if pids.is_empty() {
        return Err(AppError::State("未能定位 ComfyUI 进程".into()));
    }
    pids.sort();
    pids.dedup();
    for pid in &pids {
        let _ = Command::new("taskkill")
            .args(["/PID", pid, "/T", "/F"])
            .output();
    }
    Ok(format!("已停止 ComfyUI（PID {}）", pids.join(", ")))
}

pub fn log_tail(path: &str, max_lines: usize) -> AppResult<String> {
    let p = PathBuf::from(path);
    if !p.is_file() {
        return Ok(String::new());
    }
    let content = std::fs::read_to_string(&p).unwrap_or_default();
    let mut lines: Vec<&str> = content.lines().rev().take(max_lines).collect();
    lines.reverse();
    Ok(lines.join("\n"))
}

pub fn open_in_explorer(path: &str) -> AppResult<()> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err(AppError::Invalid("路径不能为空".into()));
    }
    let arg = if target.is_dir() {
        target
    } else {
        target
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."))
    };
    Command::new("explorer")
        .arg(arg)
        .spawn()
        .map_err(|e| AppError::Invalid(format!("无法打开资源管理器：{e}")))?;
    Ok(())
}

/// 判断目录是否像一个可用的 ComfyUI 安装
pub fn probe_install(dir: &Path) -> Option<(bool, String)> {
    if !dir.is_dir() {
        return None;
    }
    let launcher = ["run_nvidia_gpu.bat", "run_cpu.bat", "run.bat"]
        .iter()
        .map(|n| dir.join(n))
        .find(|p| p.is_file());
    let embedded = dir.join("python_embeded").join("python.exe").is_file();
    let entry = dir.join("main.py").is_file()
        || dir.join("ComfyUI").join("main.py").is_file()
        || dir.join("core").join("main.py").is_file();
    if launcher.is_none() && !embedded && !entry {
        return None;
    }
    let hint = if embedded && launcher.is_some() {
        "便携版：自带 Python 与启动脚本，可直接一键启动".to_string()
    } else if let Some(p) = &launcher {
        format!("找到启动脚本：{}", p.display())
    } else if entry {
        "找到 ComfyUI 源码目录（需自行用 python main.py --port 8188 启动）".into()
    } else {
        "找到自带 Python 的 ComfyUI 目录".into()
    };
    Some((launcher.is_some() || embedded, hint))
}

/// 候选目录：程序所在项目的 ComfyUI、用户目录、各盘根目录及一层子目录
pub fn candidate_dirs() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();

    // 1) 应用自身所在项目目录（开发态向上 6 层，打包态即安装目录）
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().take(6) {
            for name in ["ComfyUI", "comfyui", "vendor/ComfyUI"] {
                out.push(ancestor.join(name));
            }
        }
    }

    // 2) 用户目录常见位置
    if let Ok(home) = std::env::var("USERPROFILE") {
        for name in ["ComfyUI", "ComfyUI_windows_portable", "Documents/ComfyUI"] {
            out.push(PathBuf::from(&home).join(name));
        }
    }

    // 3) 各盘根目录 + 一层子目录
    for drive in ["C", "D", "E", "F"] {
        let root = PathBuf::from(format!("{drive}:\\"));
        for name in [
            "ComfyUI",
            "ComfyUI_windows_portable",
            "ComfyUI_windows_portable_nvidia",
        ] {
            out.push(root.join(name));
        }
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten().take(60) {
                if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    let p = entry.path();
                    let lower = entry.file_name().to_string_lossy().to_lowercase();
                    if lower.contains("comfy") || lower.contains("小美") {
                        out.push(p.join("ComfyUI"));
                        out.push(p.clone());
                    }
                }
            }
        }
    }

    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ports() {
        assert_eq!(port_of("http://127.0.0.1:8188"), 8188);
        assert_eq!(port_of("http://127.0.0.1:8188/"), 8188);
        assert_eq!(port_of("http://192.168.1.5:9001/"), 9001);
        assert_eq!(port_of("127.0.0.1"), 8188);
        assert_eq!(port_of(""), 8188);
    }
}
