use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub const AUTOSTART_VBS_NAME: &str = "XiaomeiComfyUI.vbs";
pub const SCRIPT_NAME: &str = "comfy-autostart.ps1";
pub const COMFY_DESKTOP_INSTALLER_URL: &str = "https://download.comfy.org/windows/nsis/x64";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComfyInstallProgress {
    pub state: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: u64,
    pub installer_path: String,
    pub file_name: String,
    pub message: String,
}

impl Default for ComfyInstallProgress {
    fn default() -> Self {
        Self {
            state: "idle".into(),
            downloaded_bytes: 0,
            total_bytes: None,
            speed_bytes_per_sec: 0,
            installer_path: String::new(),
            file_name: String::new(),
            message: String::new(),
        }
    }
}

struct InstallerRuntime {
    progress: ComfyInstallProgress,
    cancel_flag: Option<Arc<AtomicBool>>,
}

static INSTALLER_STATE: OnceLock<Mutex<InstallerRuntime>> = OnceLock::new();

fn installer_state() -> &'static Mutex<InstallerRuntime> {
    INSTALLER_STATE.get_or_init(|| {
        Mutex::new(InstallerRuntime {
            progress: ComfyInstallProgress::default(),
            cancel_flag: None,
        })
    })
}

pub fn desktop_install_status() -> ComfyInstallProgress {
    installer_state()
        .lock()
        .map(|guard| guard.progress.clone())
        .unwrap_or_default()
}

pub fn cancel_desktop_install() -> ComfyInstallProgress {
    if let Ok(mut guard) = installer_state().lock() {
        if let Some(flag) = &guard.cancel_flag {
            flag.store(true, Ordering::SeqCst);
        }
        if guard.progress.state == "downloading" {
            guard.progress.state = "cancelled".into();
            guard.progress.speed_bytes_per_sec = 0;
            guard.progress.message = "已取消下载".into();
        }
        return guard.progress.clone();
    }
    ComfyInstallProgress::default()
}

fn default_installer_dir(data_dir: &Path) -> PathBuf {
    if let Ok(home) = std::env::var("USERPROFILE") {
        let downloads = PathBuf::from(home).join("Downloads");
        if downloads.is_dir() {
            return downloads;
        }
    }
    data_dir.join("installers")
}

fn parse_filename_from_disposition(header: &str) -> Option<String> {
    for part in header.split(';') {
        let trimmed = part.trim();
        let raw = if let Some(rest) = trimmed.strip_prefix("filename*=") {
            rest.split("''").nth(1).unwrap_or(rest)
        } else if let Some(rest) = trimmed.strip_prefix("filename=") {
            rest
        } else {
            continue;
        };
        let cleaned = raw
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
        if !cleaned.is_empty() && cleaned.to_ascii_lowercase().ends_with(".exe") {
            return Some(cleaned);
        }
    }
    None
}

fn launch_installer_executable(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("找不到已下载的安装程序文件".into());
    }
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .spawn()
            .map_err(|err| format!("无法启动安装程序：{err}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("当前一键安装仅支持 Windows 平台，请通过官网页面下载对应系统安装包".into())
    }
}

fn download_installer_to_dir(
    url: &str,
    dest_dir: &Path,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(u64, Option<u64>, u64, &str),
) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dest_dir)
        .map_err(|err| format!("无法创建下载目录（{}）：{err}", dest_dir.display()))?;

    let client = crate::network::blocking()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(1800))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|err| format!("初始化下载客户端失败：{err}"))?;

    let mut resp = client
        .get(url)
        .header("User-Agent", "XiaomeiCanvas/2.0")
        .send()
        .map_err(|err| format!("连接 ComfyUI 官方下载服务器失败，请检查网络或代理：{err}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "官方下载接口返回 HTTP {}，可稍后重试或改用浏览器下载",
            resp.status().as_u16()
        ));
    }

    let file_name = resp
        .headers()
        .get(reqwest::header::CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_filename_from_disposition)
        .unwrap_or_else(|| "ComfyUI-Desktop-Setup-x64.exe".to_string());

    let total_bytes = resp.content_length();
    let final_path = dest_dir.join(&file_name);

    // 若之前已经完整下载过同版本安装程序且校验通过，直接复用免重复下载
    if let (Some(expected), Ok(meta)) = (total_bytes, std::fs::metadata(&final_path))
        && meta.is_file()
        && meta.len() == expected
        && is_valid_pe_file(&final_path)
    {
        on_progress(expected, Some(expected), 0, &file_name);
        return Ok(final_path);
    }

    let part_path = dest_dir.join(format!("{file_name}.part"));
    let mut file =
        std::fs::File::create(&part_path).map_err(|err| format!("无法创建临时下载文件：{err}"))?;

    let mut buf = [0u8; 64 * 1024];
    let mut downloaded: u64 = 0;
    let mut first_two = [0u8; 2];
    let mut first_two_len = 0usize;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    on_progress(0, total_bytes, 0, &file_name);

    loop {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return Err("已取消下载".into());
        }
        let n = match resp.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(err) => {
                drop(file);
                let _ = std::fs::remove_file(&part_path);
                return Err(format!("下载中断：{err}"));
            }
        };
        if first_two_len < 2 {
            let need = (2 - first_two_len).min(n);
            first_two[first_two_len..first_two_len + need].copy_from_slice(&buf[..need]);
            first_two_len += need;
        }
        if let Err(err) = file.write_all(&buf[..n]) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return Err(format!("写入安装包失败：{err}"));
        }
        downloaded += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(160) {
            let elapsed = started.elapsed().as_secs_f64().max(0.05);
            let speed = (downloaded as f64 / elapsed) as u64;
            on_progress(downloaded, total_bytes, speed, &file_name);
            last_emit = Instant::now();
        }
    }

    if let Err(err) = file.flush() {
        drop(file);
        let _ = std::fs::remove_file(&part_path);
        return Err(format!("保存安装包失败：{err}"));
    }
    drop(file);

    if first_two_len < 2 || first_two != [0x4D, 0x5A] {
        let _ = std::fs::remove_file(&part_path);
        return Err(
            "下载到的文件不是有效的 Windows 安装程序（可能被网络拦截），请使用浏览器打开官网下载"
                .into(),
        );
    }
    if let Some(expected) = total_bytes
        && downloaded != expected
    {
        let _ = std::fs::remove_file(&part_path);
        return Err(format!(
            "安装包下载不完整（已下载 {downloaded} / {expected} 字节），请点击重试"
        ));
    }

    if final_path.exists() {
        let _ = std::fs::remove_file(&final_path);
    }
    std::fs::rename(&part_path, &final_path).map_err(|err| format!("保存安装程序失败：{err}"))?;

    let elapsed = started.elapsed().as_secs_f64().max(0.05);
    let speed = (downloaded as f64 / elapsed) as u64;
    on_progress(
        downloaded,
        total_bytes.or(Some(downloaded)),
        speed,
        &file_name,
    );
    Ok(final_path)
}

fn is_valid_pe_file(path: &Path) -> bool {
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut header = [0u8; 2];
    file.read_exact(&mut header).is_ok() && header == [0x4D, 0x5A]
}

pub fn start_desktop_install(data_dir: &Path) -> AppResult<ComfyInstallProgress> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut guard = installer_state()
            .lock()
            .map_err(|_| AppError::State("安装状态锁异常".into()))?;
        if guard.progress.state == "downloading" {
            return Ok(guard.progress.clone());
        }
        // 若刚下完且安装包仍有效，再次点击直接再次拉起安装向导
        if !guard.progress.installer_path.is_empty() {
            let existing = PathBuf::from(&guard.progress.installer_path);
            if existing.is_file()
                && is_valid_pe_file(&existing)
                && guard.progress.state == "launched"
            {
                launch_installer_executable(&existing).map_err(AppError::Invalid)?;
                guard.progress.message =
                    "已重新启动 ComfyUI 官方安装向导，请按提示完成安装后启动 ComfyUI".into();
                return Ok(guard.progress.clone());
            }
        }
        guard.cancel_flag = Some(cancel_flag.clone());
        guard.progress = ComfyInstallProgress {
            state: "downloading".into(),
            downloaded_bytes: 0,
            total_bytes: None,
            speed_bytes_per_sec: 0,
            installer_path: String::new(),
            file_name: "ComfyUI-Desktop-Setup-x64.exe".into(),
            message: "正在连接 ComfyUI 官方下载服务器…".into(),
        };
    }

    let dest_dir = default_installer_dir(data_dir);
    std::thread::spawn(move || {
        let result = download_installer_to_dir(
            COMFY_DESKTOP_INSTALLER_URL,
            &dest_dir,
            &cancel_flag,
            |downloaded, total, speed, file_name| {
                if let Ok(mut guard) = installer_state().lock()
                    && guard.progress.state == "downloading"
                {
                    guard.progress.downloaded_bytes = downloaded;
                    guard.progress.total_bytes = total;
                    guard.progress.speed_bytes_per_sec = speed;
                    guard.progress.file_name = file_name.to_string();
                    guard.progress.message = "正在下载 ComfyUI 官方桌面版安装程序…".into();
                }
            },
        );

        match result {
            Ok(installer_path) => {
                if let Ok(mut guard) = installer_state().lock() {
                    guard.progress.state = "launching".into();
                    guard.progress.speed_bytes_per_sec = 0;
                    guard.progress.installer_path = installer_path.to_string_lossy().into_owned();
                    guard.progress.message = "下载完成，正在启动官方安装向导…".into();
                }
                match launch_installer_executable(&installer_path) {
                    Ok(()) => {
                        if let Ok(mut guard) = installer_state().lock() {
                            guard.progress.state = "launched".into();
                            guard.progress.message =
                                "已启动 ComfyUI 官方安装向导，请在弹出窗口完成安装并打开 ComfyUI，小美画布将自动检测连接".into();
                        }
                    }
                    Err(err) => {
                        if let Ok(mut guard) = installer_state().lock() {
                            guard.progress.state = "failed".into();
                            guard.progress.message = format!(
                                "安装程序已下载至 {}，但自动启动失败：{err}",
                                installer_path.display()
                            );
                        }
                    }
                }
            }
            Err(err) => {
                if let Ok(mut guard) = installer_state().lock() {
                    guard.progress.speed_bytes_per_sec = 0;
                    if cancel_flag.load(Ordering::SeqCst) {
                        guard.progress.state = "cancelled".into();
                        guard.progress.message = "已取消下载".into();
                    } else {
                        guard.progress.state = "failed".into();
                        guard.progress.message = err;
                    }
                }
            }
        }
    });

    Ok(desktop_install_status())
}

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
    let host_part = without_scheme.split("://").nth(1).unwrap_or(without_scheme);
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
    -ArgumentList '-X', 'utf8', '-s', 'ComfyUI\main.py', '--windows-standalone-build', '--disable-auto-launch', '--listen', '127.0.0.1', '--port', "$Port" `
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
    let target = autostart_path().ok_or_else(|| AppError::State("无法定位启动文件夹".into()))?;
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
    let vbs = autostart_path().ok_or_else(|| AppError::State("无法定位启动文件夹".into()))?;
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

fn background_command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn spawn_background(cmd: &mut Command, root: &Path) -> AppResult<()> {
    let (out, err, _) = log_paths();
    cmd.current_dir(root)
        .stdout(std::fs::File::create(out)?)
        .stderr(std::fs::File::create(err)?)
        .spawn()
        .map_err(|e| AppError::Invalid(format!("启动失败：{e}")))?;
    Ok(())
}

pub fn start(install_dir: &str) -> AppResult<String> {
    let root = PathBuf::from(install_dir.trim());
    if !root.is_dir() {
        return Err(AppError::Invalid("ComfyUI 安装目录不存在".into()));
    }
    match launcher(&root) {
        Some(Launcher::Portable(python)) => {
            let mut cmd = background_command(&python);
            // Redirected plugin logs may contain characters outside the Windows code page.
            cmd.args([
                "-X",
                "utf8",
                "-s",
                "ComfyUI\\main.py",
                "--windows-standalone-build",
                "--disable-auto-launch",
                "--listen",
                "127.0.0.1",
                "--port",
                "8188",
            ]);
            spawn_background(&mut cmd, &root)?;
            Ok("已启动 ComfyUI，首次加载约需 30–60 秒".into())
        }
        Some(Launcher::Script(name)) => {
            let mut cmd = background_command(Path::new("cmd.exe"));
            cmd.args(["/D", "/C", name]);
            spawn_background(&mut cmd, &root)?;
            Ok(format!("已通过 {name} 启动 ComfyUI"))
        }
        Some(Launcher::Desktop(exe)) => {
            Command::new(exe)
                .current_dir(&root)
                .spawn()
                .map_err(|e| AppError::Invalid(format!("启动 ComfyUI 桌面版失败：{e}")))?;
            Ok("已启动 ComfyUI 官方桌面版，等待本地服务就绪…".into())
        }
        None => Err(AppError::Invalid(
            "未找到可用的 ComfyUI 启动器。源码版请手动启动后点击「重新检测」。".into(),
        )),
    }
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

enum Launcher {
    Desktop(PathBuf),
    Portable(PathBuf),
    Script(&'static str),
}

fn launcher(dir: &Path) -> Option<Launcher> {
    if !dir.is_dir() {
        return None;
    }
    let exe = dir.join("ComfyUI.exe");
    if exe.is_file() {
        return Some(Launcher::Desktop(exe));
    }
    let python = dir.join("python_embeded").join("python.exe");
    if python.is_file() && dir.join("ComfyUI").join("main.py").is_file() {
        return Some(Launcher::Portable(python));
    }
    for name in ["run_nvidia_gpu.bat", "run_cpu.bat"] {
        if dir.join(name).is_file() {
            return Some(Launcher::Script(name));
        }
    }
    // 通用 run.bat 可能属于宿主程序，不能仅凭下级 ComfyUI 目录认定它是启动器。
    if dir.join("run.bat").is_file()
        && [dir.to_path_buf(), dir.join("core")]
            .iter()
            .any(|base| base.join("main.py").is_file() && base.join("comfy").is_dir())
    {
        return Some(Launcher::Script("run.bat"));
    }
    None
}

pub fn probe_install(dir: &Path) -> Option<String> {
    Some(match launcher(dir)? {
        Launcher::Desktop(_) => {
            "官方桌面版：找到 ComfyUI.exe，可直接一键启动（默认端口 8000）".into()
        }
        Launcher::Portable(_) => "便携版：自带 Python，可直接一键启动".into(),
        Launcher::Script(name) => format!("找到启动脚本：{}", dir.join(name).display()),
    })
}

/// 候选目录：程序所在项目的 ComfyUI、官方桌面版默认目录、用户目录、各盘根目录及一层子目录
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

    // 2) ComfyUI 官方桌面版常见安装目录（Windows）
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let programs = PathBuf::from(&local_app_data).join("Programs");
        for name in ["@comfyorgcomfyui-electron", "ComfyUI", "ComfyUI Desktop"] {
            out.push(programs.join(name));
        }
    }

    // 3) 用户目录常见位置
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

    dedup_candidate_dirs(&mut out);
    out
}

fn dedup_candidate_dirs(dirs: &mut Vec<PathBuf>) {
    dirs.sort();
    // 保留原有扫描顺序和路径拼写，Windows 下仅在比较时忽略大小写。
    #[cfg(windows)]
    {
        let mut seen = std::collections::HashSet::new();
        dirs.retain(|dir| seen.insert(PathBuf::from(dir.to_string_lossy().to_lowercase())));
    }
    #[cfg(not(windows))]
    dirs.dedup();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn background_process_has_no_console() {
        let output = background_command(Path::new("powershell.exe"))
            .args(["-NoProfile", "-NonInteractive", "-Command",
                r#"Add-Type -Name ConsoleCheck -Namespace Test -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();'; [Test.ConsoleCheck]::GetConsoleWindow().ToInt64()"#])
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "0");
    }

    #[test]
    fn scan_excludes_host_script_and_source_only_child() {
        let root = std::env::temp_dir().join(format!("xm-comfy-scan-{}", uuid::Uuid::new_v4()));
        let source = root.join("ComfyUI");
        std::fs::create_dir_all(source.join("comfy")).unwrap();
        std::fs::write(root.join("run.bat"), "").unwrap();
        std::fs::write(source.join("main.py"), "").unwrap();
        assert!(probe_install(&root).is_none());
        assert!(probe_install(&source).is_none());

        std::fs::create_dir(root.join("python_embeded")).unwrap();
        std::fs::write(root.join("python_embeded/python.exe"), "").unwrap();
        assert!(matches!(launcher(&root), Some(Launcher::Portable(_))));
        assert!(probe_install(&source).is_none());
        std::fs::write(source.join("run.bat"), "").unwrap();
        assert!(matches!(
            launcher(&source),
            Some(Launcher::Script("run.bat"))
        ));
        std::fs::write(source.join("ComfyUI.exe"), "").unwrap();
        assert!(matches!(launcher(&source), Some(Launcher::Desktop(_))));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn deduplicates_comfy_candidates_without_merging_distinct_installs() {
        let first = PathBuf::from("小美画布2.0/ComfyUI");
        let second = PathBuf::from("小美画布2.0/Other/ComfyUI");
        let lower = PathBuf::from("小美画布2.0/comfyui");
        let mut dirs = vec![lower.clone(), second.clone(), first.clone(), first.clone()];
        dedup_candidate_dirs(&mut dirs);
        #[cfg(windows)]
        assert_eq!(dirs, [first, second]);
        #[cfg(not(windows))]
        assert_eq!(dirs, [first, second, lower]);
    }

    #[test]
    fn parses_ports() {
        assert_eq!(port_of("http://127.0.0.1:8188"), 8188);
        assert_eq!(port_of("http://127.0.0.1:8188/"), 8188);
        assert_eq!(port_of("http://192.168.1.5:9001/"), 9001);
        assert_eq!(port_of("127.0.0.1"), 8188);
        assert_eq!(port_of(""), 8188);
    }

    #[test]
    fn parses_content_disposition_installer_filename() {
        assert_eq!(
            parse_filename_from_disposition(
                r#"attachment; filename="Comfy Desktop Setup 1.2.3 - x64.exe""#
            )
            .as_deref(),
            Some("Comfy Desktop Setup 1.2.3 - x64.exe")
        );
        assert_eq!(
            parse_filename_from_disposition("attachment; filename*=UTF-8''ComfyUI_Setup.exe")
                .as_deref(),
            Some("ComfyUI_Setup.exe")
        );
        assert!(parse_filename_from_disposition(r#"attachment; filename="index.html""#).is_none());
    }

    #[test]
    fn downloads_valid_pe_installer_and_rejects_html_payload() {
        use std::io::{Read, Write};
        use std::net::{Shutdown, TcpListener};

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut req_buf = [0u8; 4096];

            // 请求 1：返回合法 PE 头（MZ...）
            let (mut s1, _) = listener.accept().unwrap();
            let _ = s1.read(&mut req_buf);
            let mut payload = vec![0x4D, 0x5A, 0x90, 0x00];
            payload.extend_from_slice(&vec![0xAB; 128]);
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Disposition: attachment; filename=\"Comfy-Test.exe\"\r\nConnection: close\r\n\r\n",
                payload.len()
            );
            s1.write_all(head.as_bytes()).unwrap();
            s1.write_all(&payload).unwrap();
            s1.flush().unwrap();
            let _ = s1.shutdown(Shutdown::Write);

            // 请求 2：返回 HTML 错误页，应被拒绝并清理 .part
            let (mut s2, _) = listener.accept().unwrap();
            let _ = s2.read(&mut req_buf);
            let bad = b"<html>blocked</html>";
            let head2 = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Disposition: attachment; filename=\"Bad.exe\"\r\nConnection: close\r\n\r\n",
                bad.len()
            );
            s2.write_all(head2.as_bytes()).unwrap();
            s2.write_all(bad).unwrap();
            s2.flush().unwrap();
            let _ = s2.shutdown(Shutdown::Write);
        });

        let dir = std::env::temp_dir().join(format!("xm-comfy-dl-{}", uuid::Uuid::new_v4()));
        let cancel = AtomicBool::new(false);
        let mut last_total = None;
        let ok_path = download_installer_to_dir(
            &format!("http://{addr}/ok"),
            &dir,
            &cancel,
            |_done, total, _speed, _name| last_total = total,
        )
        .unwrap();
        assert_eq!(ok_path.file_name().unwrap(), "Comfy-Test.exe");
        assert_eq!(last_total, Some(132));
        assert!(ok_path.is_file());

        let err = download_installer_to_dir(
            &format!("http://{addr}/bad"),
            &dir,
            &cancel,
            |_, _, _, _| {},
        )
        .unwrap_err();
        assert!(
            err.contains("不是有效的 Windows 安装程序"),
            "unexpected error: {err}"
        );
        assert!(!dir.join("Bad.exe").exists());
        assert!(!dir.join("Bad.exe.part").exists());

        server.join().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
