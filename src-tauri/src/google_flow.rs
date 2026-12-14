use crate::tasks::Task;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, OnceLock, mpsc},
    time::{Duration, Instant},
};

static PATHS: OnceLock<(PathBuf, PathBuf)> = OnceLock::new();

pub fn init(resources: PathBuf, local: PathBuf) {
    let _ = PATHS.set((resources, local));
}

#[derive(Debug, PartialEq, Eq, Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FlowBrowser {
    System,
    Edge,
    Chrome,
    Isolated,
}

fn preference_path() -> Result<PathBuf, String> {
    Ok(PATHS
        .get()
        .ok_or("Flow 未初始化")?
        .1
        .join("flow-browser.json"))
}

#[cfg(windows)]
fn https_handler() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::{
        Win32::UI::Shell::{ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE, AssocQueryStringW},
        core::w,
    };
    let mut buffer = vec![0u16; 32768];
    let mut length = buffer.len() as u32;
    // Windows resolves the current user's effective HTTPS association, including policy.
    // The output length includes the terminating NUL.
    let hr = unsafe {
        AssocQueryStringW(
            ASSOCF_IS_PROTOCOL,
            ASSOCSTR_EXECUTABLE,
            w!("https"),
            w!("open"),
            buffer.as_mut_ptr(),
            &mut length,
        )
    };
    if hr != 0 || length <= 1 || length as usize > buffer.len() {
        return None;
    }
    Some(std::ffi::OsString::from_wide(&buffer[..length as usize - 1]).into())
}

#[cfg(not(windows))]
fn https_handler() -> Option<PathBuf> {
    None
}

fn resolve(choice: FlowBrowser, handler: Option<&Path>) -> Option<FlowBrowser> {
    if choice != FlowBrowser::System {
        return Some(choice);
    }
    match handler?
        .file_name()?
        .to_str()?
        .to_ascii_lowercase()
        .as_str()
    {
        "msedge.exe" => Some(FlowBrowser::Edge),
        "chrome.exe" => Some(FlowBrowser::Chrome),
        _ => None,
    }
}

#[derive(serde::Serialize)]
pub struct BrowserSelection {
    choice: FlowBrowser,
    resolved: Option<FlowBrowser>,
}

#[tauri::command]
pub fn flow_browser(choice: Option<FlowBrowser>) -> Result<BrowserSelection, String> {
    let choice = preference(&preference_path()?, choice)?;
    let resolved = resolve(choice, https_handler().as_deref());
    Ok(BrowserSelection { choice, resolved })
}

fn preference(file: &Path, choice: Option<FlowBrowser>) -> Result<FlowBrowser, String> {
    if let Some(value) = choice {
        std::fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(file, serde_json::to_vec(&value).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        return Ok(value);
    }
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "请重新选择 Flow 浏览器".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(FlowBrowser::System),
        Err(e) => Err(e.to_string()),
    }
}

fn command(mode: &str) -> Result<Command, String> {
    let (resources, local) = PATHS.get().ok_or("Flow 未初始化")?;
    let root = if cfg!(debug_assertions) {
        Path::new(env!("CARGO_MANIFEST_DIR"))
    } else {
        resources.as_path()
    };
    let mut cmd = browser_command(root, local, mode)?;
    let choice = preference(&preference_path()?, None)?;
    let handler = if choice == FlowBrowser::System {
        https_handler()
    } else {
        None
    };
    let channel = match resolve(choice, handler.as_deref()) {
        Some(FlowBrowser::Edge) => "msedge",
        Some(FlowBrowser::Chrome) => "chrome",
        Some(FlowBrowser::Isolated) => "isolated",
        _ => return Err("当前系统默认浏览器无法连接自动生图。可直接打开 Flow，或在 API 设置中选择 Edge、Chrome 或独立窗口。".into()),
    };
    cmd.env("XIAOMEI_FLOW_BROWSER", channel)
        .env_remove("XIAOMEI_FLOW_HANDLER");
    if let Some(exe) = handler {
        cmd.env("XIAOMEI_FLOW_HANDLER", exe);
    }
    Ok(cmd)
}

fn browser_command(root: &Path, local: &Path, mode: &str) -> Result<Command, String> {
    // Tauri canonicalizes the release directory. Node's module loader can
    // fail with EISDIR on both a verbatim entry point and a verbatim cwd.
    #[cfg(windows)]
    let (root, local) = (dunce::simplified(root), dunce::simplified(local));
    let script = root.join("flow.cjs");
    if !script.is_file() {
        return Err(format!(
            "找不到 Flow 脚本，请检查程序文件：{}",
            script.display()
        ));
    }
    let mut cmd = Command::new("node");
    cmd.arg(script)
        .arg(mode)
        .arg(local.join("flow-profile"))
        .current_dir(root)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    Ok(cmd)
}

// One private stdin/stdout worker per running app. Never persist browser credentials.
static SESSION: Mutex<Option<Worker>> = Mutex::new(None);

struct Worker {
    child: Child,
    replies: mpsc::Receiver<String>,
    key: Vec<(std::ffi::OsString, Option<std::ffi::OsString>)>,
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.child.stdin.take();
        for _ in 0..20 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Worker {
    fn start(mut cmd: Command) -> Result<Self, String> {
        let key = Self::key(&cmd);
        let mut child = cmd
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| format!("启动 Flow 失败，请安装 Node.js 20 或更高版本：{e}"))?;
        let stdout = child.stdout.take().ok_or("无法读取 Flow 通道")?;
        let (tx, replies) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            replies,
            key,
        })
    }

    fn key(cmd: &Command) -> Vec<(std::ffi::OsString, Option<std::ffi::OsString>)> {
        cmd.get_envs()
            .map(|(k, v)| (k.to_owned(), v.map(|v| v.to_owned())))
            .collect()
    }

    fn request(
        &mut self,
        payload: &Value,
        timeout: Duration,
        cancelled: impl Fn() -> bool,
    ) -> Result<Value, String> {
        let stdin = self.child.stdin.as_mut().ok_or("Flow 通道已关闭")?;
        writeln!(stdin, "{payload}").map_err(|_| "无法发送 Flow 任务")?;
        let start = Instant::now();
        loop {
            match self.replies.recv_timeout(Duration::from_millis(200)) {
                Ok(line) => {
                    return serde_json::from_str(&line)
                        .map_err(|_| "Flow 脚本未返回有效结果".into());
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err("Flow 进程已退出，请检查 Node.js 和 Playwright 安装".into());
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if cancelled() || start.elapsed() >= timeout {
                let _ = writeln!(stdin, "cancel");
                return Err("Flow 已取消或超时，已提交的生成请到网页查看".into());
            }
        }
    }
}

#[tauri::command]
pub async fn disconnect_flow() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut session = SESSION
            .try_lock()
            .map_err(|_| "Flow 正在执行任务，请结束后再断开")?;
        session.take();
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run(mode: &str, payload: Value, cancelled: impl Fn() -> bool) -> Result<Value, String> {
    let mut cmd = command(mode)?;
    let reply = if mode == "generate" {
        cmd.env("XIAOMEI_FLOW_SESSION", "1");
        let mut session = SESSION.lock().map_err(|_| "Flow 会话不可用")?;
        let mut existing = session.take();
        let mut worker = if existing.as_mut().is_some_and(|active| {
            active.key == Worker::key(&cmd) && matches!(active.child.try_wait(), Ok(None))
        }) {
            existing.take().unwrap()
        } else {
            drop(existing);
            Worker::start(cmd)?
        };
        // A transport failure may follow a paid submission. Never replay it automatically.
        let response = worker.request(&payload, Duration::from_secs(1200), cancelled)?;
        *session = Some(worker);
        response
    } else {
        Worker::start(cmd)?.request(&payload, Duration::from_secs(20), cancelled)?
    };
    if let Some(error) = reply["error"].as_str() {
        return Err(error.to_owned());
    }
    Ok(reply)
}

pub fn status() -> Result<(String, Option<bool>), String> {
    let reply = run("status", Value::Null, || false)?;
    let browser = reply["browser"].as_str().ok_or("未找到浏览器")?;
    Ok((browser.to_owned(), reply["extensionInstalled"].as_bool()))
}

#[tauri::command]
pub async fn open_flow_extension_store() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| run("install", Value::Null, || false).map(|_| ()))
        .await
        .map_err(|e| e.to_string())?
}

pub fn login() -> Result<(), String> {
    if preference(&preference_path()?, None)? == FlowBrowser::System {
        return crate::commands::open_external_url("https://flow.google.com/".into())
            .map_err(|e| e.to_string());
    }
    run("login", Value::Null, || false).map(|_| ())
}

fn ratio(size: &str) -> Result<&'static str, String> {
    let (w, h) = size
        .split_once('x')
        .and_then(|(w, h)| Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?)))
        .ok_or("Flow 需要明确的画面比例")?;
    let r = w as f64 / h as f64;
    for (name, target) in [
        ("8:1", 8.),
        ("1:8", 1. / 8.),
        ("4:1", 4.),
        ("1:4", 1. / 4.),
        ("21:9", 21. / 9.),
        ("2:3", 2. / 3.),
        ("3:2", 3. / 2.),
        ("5:4", 5. / 4.),
        ("4:5", 4. / 5.),
        ("1:1", 1.),
        ("16:9", 16. / 9.),
        ("9:16", 9. / 16.),
        ("4:3", 4. / 3.),
        ("3:4", 3. / 4.),
    ] {
        if (r / target - 1.).abs() < 0.025 {
            return Ok(name);
        }
    }
    Err("请在画布中选择 Flow 支持的画面比例".into())
}

fn acquire_browser(cancelled: &impl Fn() -> bool) -> Result<std::fs::File, String> {
    let local = &PATHS.get().ok_or("Flow 未初始化")?.1;
    std::fs::create_dir_all(local).map_err(|e| e.to_string())?;
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(local.join("flow.lock"))
        .map_err(|e| e.to_string())?;
    loop {
        if cancelled() {
            return Err("已取消".into());
        }
        match lock.try_lock() {
            Ok(()) => break,
            Err(std::fs::TryLockError::WouldBlock) => {
                std::thread::sleep(Duration::from_millis(400))
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(lock)
}

pub fn generate(
    task: &Task,
    dir: &Path,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let _lock = acquire_browser(&cancelled)?;
    let dir = dir.join(&task.id);
    if task.kind == crate::tasks::TaskKind::Video {
        let input = video_input(
            &task.provider_id,
            &task.model,
            &task.prompt,
            &task.reference_paths,
            &task.params,
        )?;
        return generate_video(input, dir, cancelled);
    }
    let n = task.params["n"].as_u64().unwrap_or(1);
    if !(1..=4).contains(&n) {
        return Err("Flow 单次可生成 1 至 4 张图片".into());
    }
    let ratio = ratio(task.params["size"].as_str().unwrap_or("1024x1024"))?;
    let reply = run(
        "generate",
        json!({"prompt":task.prompt,"model":task.model,"ratio":ratio,
        "count":n,"refs":task.reference_paths,"out":dir}),
        cancelled,
    )?;
    let paths: Vec<String> =
        serde_json::from_value(reply["paths"].clone()).map_err(|_| "Flow 未返回图片")?;
    if paths.len() != n as usize
        || paths
            .iter()
            .any(|p| !Path::new(p).is_file() || Path::new(p).parent() != Some(dir.as_path()))
    {
        return Err("Flow 下载不完整，请检查网页项目".into());
    }
    Ok(paths)
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInput {
    provider_id: String,
    model: String,
    prompt: String,
    mode: String,
    ratio: String,
    duration: u8,
    resolution: String,
    count: u8,
    refs: Vec<String>,
}

impl VideoInput {
    fn validate(&self) -> Result<(), String> {
        if self.prompt.trim().is_empty()
            || self.model != "Omni 1.2 Flash"
            || !matches!(self.ratio.as_str(), "16:9" | "9:16")
            || !matches!(self.resolution.as_str(), "360P" | "720P")
            || !(3..=15).contains(&self.duration)
            || !(1..=4).contains(&self.count)
        {
            return Err("请检查 Flow 视频提示词、模型、比例、清晰度、时长和数量".into());
        }
        match self.mode.as_str() {
            "frames" if (1..=2).contains(&self.refs.len()) => Ok(()),
            "ingredients" => Ok(()),
            _ => Err("帧模式需要首帧，可选尾帧".into()),
        }
    }
}

pub(crate) fn video_input(
    provider: &str,
    model: &str,
    prompt: &str,
    refs: &[String],
    params: &Value,
) -> Result<VideoInput, String> {
    let settings = &params["video"];
    let input: VideoInput = serde_json::from_value(json!({
        "providerId":provider,"model":model,"prompt":prompt,"refs":refs,
        "mode":settings["mode"],"ratio":settings["ratio"],"count":settings["count"],
        "resolution":settings["resolution"],"duration":settings["duration"]
    }))
    .map_err(|_| "请检查 Flow 视频参数")?;
    input.validate()?;
    Ok(input)
}

fn generate_video(
    input: VideoInput,
    out: PathBuf,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let mut payload = json!(input);
    payload["out"] = json!(out);
    payload["video"] = json!(true);
    let reply = run("generate", payload, cancelled)?;
    let paths: Vec<String> =
        serde_json::from_value(reply["paths"].clone()).map_err(|_| "Flow 未返回视频")?;
    if paths.len() != input.count as usize
        || paths.iter().any(|file| {
            let path = Path::new(file);
            path.parent() != Some(out.as_path()) || !path.is_file() || !file.ends_with(".mp4")
        })
    {
        return Err("视频下载不完整，请检查 Flow 项目".into());
    }
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn windows_node_paths_use_normal_drive_letters() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .canonicalize()
            .unwrap();
        let cmd = browser_command(&root, &root, "status").unwrap();
        let ordinary = Path::new(env!("CARGO_MANIFEST_DIR"));
        assert_eq!(cmd.get_current_dir(), Some(ordinary));
        assert_eq!(cmd.get_args().next().unwrap(), ordinary.join("flow.cjs"));
        assert_eq!(
            cmd.get_args().last().unwrap(),
            ordinary.join("flow-profile")
        );
    }

    #[test]
    fn system_choice_follows_changes_and_never_guesses_another_browser() {
        use FlowBrowser::*;
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let file = dir.join("flow-browser.json");
        let default = preference(&file, None).unwrap();
        assert_eq!(default, System);
        assert_eq!(resolve(default, Some(Path::new("MsEdge.EXE"))), Some(Edge));
        assert_eq!(
            resolve(default, Some(Path::new("chrome.exe"))),
            Some(Chrome)
        );
        assert_eq!(resolve(default, Some(Path::new("firefox.exe"))), None);
        assert_eq!(resolve(default, None), None);
        for manual in [Chrome, Edge, Isolated] {
            preference(&file, Some(manual)).unwrap();
            assert_eq!(
                resolve(preference(&file, None).unwrap(), None),
                Some(manual)
            );
        }
        preference(&file, Some(System)).unwrap();
        assert_eq!(preference(&file, None).unwrap(), System);
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn flow_ratios() {
        assert_eq!(ratio("576x1024").unwrap(), "9:16");
        assert_eq!(ratio("1365x1024").unwrap(), "4:3");
        assert!(ratio("0x0").is_err());
        assert_eq!(ratio("1536x1024").unwrap(), "3:2");
        assert_eq!(ratio("3504x432").unwrap(), "8:1");
        assert_eq!(ratio("432x3504").unwrap(), "1:8");
        assert_eq!(ratio("1024x1280").unwrap(), "4:5");
        assert!(ratio("2000x1000").is_err());
    }

    #[test]
    fn video_settings_reject_invalid_requests_before_connecting() {
        let mut job: VideoInput = serde_json::from_value(json!({
          "providerId":"flow","model":"Omni 1.2 Flash","prompt":"test","mode":"ingredients",
          "ratio":"16:9","resolution":"720P","duration":8,"count":4,"refs":[]
        }))
        .unwrap();
        assert!(job.validate().is_ok());
        job.mode = "frames".into();
        assert!(job.validate().is_err());
        job.refs.push("first.png".into());
        assert!(job.validate().is_ok());
        job.count = 5;
        assert!(job.validate().is_err());
    }
}
