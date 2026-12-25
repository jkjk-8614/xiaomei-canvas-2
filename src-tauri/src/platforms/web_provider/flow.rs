use super::*;
use base64::Engine;
use serde_json::{Value, json};
use std::{
    sync::mpsc::{self, RecvTimeoutError, Sender},
    time::{Duration, Instant},
};

static DOUBAO: Mutex<Option<Ticket>> = Mutex::new(None);
static CURRENT: Mutex<Option<Ticket>> = Mutex::new(None);

pub(super) struct Ticket {
    id: Uuid,
    url: String,
    native_until: Option<Instant>,
    video: bool,
    sender: Sender<String>,
}

fn pending(site: Site) -> &'static Mutex<Option<Ticket>> {
    match site {
        Site::Flow => &CURRENT,
        Site::Doubao => &DOUBAO,
    }
}

pub(super) fn ticket(site: Site, url: &str) -> Option<Ticket> {
    let mut slot = pending(site).lock().ok()?;
    let expected = slot.as_ref()?;
    let matches = match expected.native_until {
        Some(until) => {
            site == Site::Doubao
                && Instant::now() < until
                && (url.starts_with("blob:https://www.doubao.com/")
                    || url.starts_with("https://")
                    || url.starts_with("data:image/"))
        }
        None => expected.url == url,
    };
    if matches { slot.take() } else { None }
}

impl Ticket {
    pub(super) fn offer(self, path: String) {
        if self.video == path.ends_with(".mp4") {
            let _ = self.sender.send(path);
        }
    }
}

struct Session<'a> {
    site: Site,
    app: &'a AppHandle,
    id: Uuid,
    config: Value,
}

impl Drop for Session<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = pending(self.site).lock() {
            if slot.as_ref().is_some_and(|t| t.id == self.id) {
                *slot = None;
            }
        }
        if let Some(view) = self.app.get_webview(&self.site.label()) {
            let _ = view.eval(format!("({})({},'clean')", self.source(), self.config));
            let _ = view.eval(format!(
                "document.getElementById('xm-flow-{}')?.remove()",
                self.id
            ));
        }
        #[cfg(windows)]
        if self.site == Site::Doubao {
            // Close model/ratio menus left open by a failed configure step.
            let _ = self.close_settings();
        }
    }
}

#[cfg(any(windows, test))]
fn page_reply(site: Site, action: &str, result: AppResult<String>) -> Result<String, String> {
    // During initial navigation WebView2 may time out or return null before the
    // document is ready. Only the read-only home check can safely be repeated.
    let checking_home = site == Site::Flow && action == "home";
    let raw = match result {
        Err(_) if checking_home => return Ok("wait".into()),
        Ok(raw) if checking_home && raw.trim() == "null" => return Ok("wait".into()),
        Ok(raw) => raw,
        Err(_) => {
            return Err(format!(
                "Flow 页面无响应（{action}），请核对网页，避免重复生成"
            ));
        }
    };
    serde_json::from_str(&raw)
        .map_err(|_| format!("Flow 网页操作未确认（{action}），请核对网页，避免重复生成"))
}

#[test]
fn only_flow_home_waits_for_an_unresponsive_document() {
    let timeout = || Err(AppError::State("timeout".into()));
    assert_eq!(page_reply(Site::Flow, "home", timeout()).unwrap(), "wait");
    assert_eq!(
        page_reply(Site::Flow, "home", Ok("null".into())).unwrap(),
        "wait"
    );
    assert_eq!(
        page_reply(Site::Flow, "home", Ok(r#""ok""#.into())).unwrap(),
        "ok"
    );
    assert!(page_reply(Site::Doubao, "home", timeout()).is_err());
    for action in ["create", "submit", "result"] {
        assert!(page_reply(Site::Flow, action, timeout()).is_err());
        assert!(page_reply(Site::Flow, action, Ok("null".into())).is_err());
    }
}

impl Session<'_> {
    fn source(&self) -> &'static str {
        match self.site {
            Site::Flow => include_str!("flow.js"),
            Site::Doubao => include_str!("doubao_image.js"),
        }
    }
    fn origin(&self) -> &'static str {
        match self.site {
            Site::Flow => "https://flow.google.com",
            Site::Doubao => "https://www.doubao.com",
        }
    }

    fn view(&self) -> Result<tauri::Webview, String> {
        self.app
            .get_webview(&self.site.label())
            .ok_or_else(|| "Flow 内置窗口已关闭，请检查网页项目".into())
    }

    #[cfg(windows)]
    fn step(&self, action: &str, arg: &Value) -> Result<String, String> {
        let view = self.view()?;
        if view
            .url()
            .map_err(|e| e.to_string())?
            .origin()
            .ascii_serialization()
            != self.origin()
        {
            return Ok(if matches!(action, "home" | "project" | "create") {
                "wait"
            } else {
                "changed"
            }
            .into());
        }
        let source = self.source();
        #[cfg(webview_probe)]
        let source = source.replace("!project || path !== job.path", "path !== job.path");
        let script = format!("({})({},{},{arg})", source, self.config, json!(action));
        let script = if self.site == Site::Doubao {
            format!(
                r#"(()=>{{try{{return {script}}}catch(e){{return 'exception:'+String(e.name)+':'+(String(e.stack).match(/:(\d+):\d+/)?.[1]||'0')}}}})()"#
            )
        } else {
            script
        };
        let result = tauri::async_runtime::block_on(crate::commerce_browser::eval_webview_json(
            view, &script,
        ));
        let reply = page_reply(self.site, action, result)?;
        if reply.starts_with("exception:")
            && reply.len() < 52
            && reply
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b':')
        {
            return Err(format!(
                "豆包页面控件异常（{action} {reply}），请查看当前对话"
            ));
        }
        if matches!(action, "configure" | "submit") && reply == "escape-panel" {
            self.close_settings()?;
            return Ok("panel-open".into());
        }
        if self.site == Site::Doubao && reply.starts_with("click:") && action == "configure" {
            let [x, y]: [f64; 2] =
                serde_json::from_str(&reply[6..]).map_err(|_| "豆包控件位置无效")?;
            self.send_once(x, y)?;
            return Ok("wait".into());
        }
        if action == "result" && reply.starts_with("hover:") {
            let [x, y]: [f64; 2] =
                serde_json::from_str(&reply[6..]).map_err(|_| "Flow 图卡位置无效")?;
            let moved = self.try_dispatch_input(
                "Input.dispatchMouseEvent",
                json!({"type":"mouseMoved","x":x,"y":y,"buttons":0}),
            )?;
            if !moved {
                // The page script retries hovering until its download deadline. Never retry clicks.
                log::warn!("{:?} result hover input was not confirmed", self.site);
            }
            return Ok("downloading".into());
        }
        if action == "submit" && reply == "keyboard-send" {
            for kind in ["rawKeyDown", "keyUp"] {
                self.dispatch_input(
                    "Input.dispatchKeyEvent",
                    json!({"type":kind,"key":"Enter","code":"Enter","windowsVirtualKeyCode":13}),
                    "Flow 未确认发送，请检查项目，避免重复提交",
                )?;
            }
            return Ok("ok".into());
        }
        if action == "submit" && reply.starts_with('[') {
            let [x, y]: [f64; 2] =
                serde_json::from_str(&reply).map_err(|_| "Flow 生成按钮位置无效")?;
            self.send_once(x, y)?;
            return Ok("ok".into());
        }
        Ok(reply)
    }

    // WebView2 input stays inside this provider. No browser port or OS mouse access.
    #[cfg(windows)]
    fn send_once(&self, x: f64, y: f64) -> Result<(), String> {
        if ![x, y].iter().all(|v| (0.0..16384.0).contains(v)) {
            return Err("Flow 生成按钮位置无效".into());
        }
        for (kind, buttons) in [("mousePressed", 1), ("mouseReleased", 0)] {
            self.dispatch_input(
                "Input.dispatchMouseEvent",
                json!({"type":kind,"x":x,"y":y,"button":"left","buttons":buttons,"clickCount":1}),
                "Flow 未确认点击结果，请核对网页，避免重复生成",
            )?;
        }
        Ok(())
    }

    #[cfg(windows)]
    fn close_settings(&self) -> Result<(), String> {
        for kind in ["rawKeyDown", "keyUp"] {
            self.dispatch_input(
                "Input.dispatchKeyEvent",
                json!({"type":kind,"key":"Escape","code":"Escape","windowsVirtualKeyCode":27}),
                "Flow 参数面板未能收起，未提交生成",
            )?;
        }
        Ok(())
    }

    #[cfg(windows)]
    fn dispatch_input(
        &self,
        method: &'static str,
        payload: Value,
        error: &str,
    ) -> Result<(), String> {
        if self.try_dispatch_input(method, payload)? {
            Ok(())
        } else {
            Err(error.into())
        }
    }

    #[cfg(windows)]
    fn try_dispatch_input(&self, method: &'static str, payload: Value) -> Result<bool, String> {
        let view = self.view()?;
        let url = view.url().map_err(|e| e.to_string())?;
        if url.origin().ascii_serialization() != self.origin()
            || (Some(url.path()) != self.config["path"].as_str()
                && !(self.site == Site::Doubao
                    && url.path().starts_with("/chat/")
                    && self.config["sent"] == true))
        {
            return Err("Flow 项目或按钮位置已变化，未提交".into());
        }
        {
            let params = payload.to_string();
            let (tx, rx) = mpsc::channel::<Result<(), String>>();
            let result_tx = tx.clone();
            let dispatched = view.with_webview(move |platform| unsafe {
                let handler = webview2_com::CallDevToolsProtocolMethodCompletedHandler::create(
                    Box::new(move |result, _| {
                        let _ = tx.send(result.map_err(|e| e.to_string()));
                        Ok(())
                    }),
                );
                if let Err(e) = platform.controller().CoreWebView2().and_then(|core| {
                    core.CallDevToolsProtocolMethod(
                        &windows_core::HSTRING::from(method),
                        &windows_core::HSTRING::from(params.as_str()),
                        &handler,
                    )
                }) {
                    let _ = result_tx.send(Err(e.to_string()));
                }
            });
            if let Err(e) = dispatched {
                log::warn!("WebView2 CDP {method} was not scheduled: {e}");
                return Ok(false);
            }
            match rx.recv_timeout(Duration::from_secs(8)) {
                Ok(Ok(())) => Ok(true),
                Ok(Err(e)) => {
                    log::warn!("WebView2 CDP {method} failed: {e}");
                    Ok(false)
                }
                Err(_) => {
                    log::warn!("WebView2 CDP {method} timed out");
                    Ok(false)
                }
            }
        }
    }
    #[cfg(not(windows))]
    fn send_once(&self, _: f64, _: f64) -> Result<(), String> {
        Err("网页自动生成需要 Windows WebView2".into())
    }

    #[cfg(not(windows))]
    fn step(&self, _: &str, _: &Value) -> Result<String, String> {
        Err("Flow 自动生成需要 Windows WebView2".into())
    }

    fn wait(
        &self,
        action: &str,
        arg: Value,
        seconds: u64,
        cancelled: &impl Fn() -> bool,
    ) -> Result<String, String> {
        let until = Instant::now() + Duration::from_secs(seconds);
        loop {
            if cancelled() {
                return Err("已取消".into());
            }
            let reply = self.step(action, &arg)?;
            let reason = match reply.as_str() {
                "mode" => Some("未切换到图片生成"),
                "controls" => Some("未找到豆包模型与比例控件，请检查内置窗口"),
                "model" => Some("未能选择指定模型，请核对账号权限"),
                "ratio" => Some("未能选择指定比例"),
                "ratio-control" => Some("未找到比例按钮，请检查豆包图片生成工具栏"),
                "ratio-option" => Some("比例菜单中未找到所选比例，请核对当前模型的可用比例"),
                "attachment" => Some("未能确认参考图上传"),
                "panel-open" => Some("参数面板仍展开，请按 Esc 收起"),
                "no-toolbar" => Some("未找到提示词工具栏"),
                "composer-busy" => Some("输入区仍在处理素材"),
                "no-send" => Some("输入区没有可识别的发送按钮"),
                "multiple-send" => Some("输入区有多个发送按钮，无法确定目标"),
                "disabled-send" => Some("发送按钮未启用，请检查参考图和提示词"),
                "outside-send" => Some("发送按钮在窗口外，请恢复或放大窗口"),
                "modal-send" => Some("请在 Google Flow 窗口处理弹窗后重试"),
                "focus-send" => Some("发送按钮无法获得焦点，请恢复 Google Flow 窗口后重试"),
                "covered-send" if self.site == Site::Flow => Some(
                    "发送按钮被遮挡，请打开 Google Flow 窗口，按 Esc 收起浮层并放大窗口后重试",
                ),
                "covered-send" => Some("发送按钮被遮挡，请检查网页弹窗"),
                _ => None,
            };
            match reply.as_str() {
                _ if reason.is_some() => {}
                "wait" | "downloading" => {}
                "blocked" => return Err("豆包需要登录、验证或确认权限，请检查内置窗口".into()),
                "locked" => return Err("豆包当前模型需升级或额度不足，已停止".into()),
                "original-timeout" if self.site == Site::Doubao => {
                    return Err("豆包原图下载未确认，请在本次对话下载，无需重新生成".into());
                }
                "small-original" => return Err(
                    "Flow 返回的尺寸与原图不符，未保存预览图。请在原项目下载原始大小，无需重新生成"
                        .into(),
                ),
                "original-timeout" | "media-error" if self.config["video"] == true => {
                    return Err("Flow 视频回传失败，请在原项目下载「原始尺寸」并查看素材库，无需重新生成".into());
                }
                "original-timeout" => {
                    return Err(
                        "Flow 未能获取原始文件，请在项目中选择下载原始大小，无需重新生成".into(),
                    );
                }
                "unconfirmed" => {
                    return Err(
                        "Flow 仍显示原草稿，未确认开始生成。请先检查项目，程序不会重复提交".into(),
                    );
                }
                "ok" | "created" | "navigate" => return Ok(reply),
                "changed" => {
                    return Err("Flow 项目已切换或页面已刷新，任务已停止，请检查网页".into());
                }
                "draft" => return Err("Flow 有未提交的草稿，请保存或清空后重试".into()),
                "failed" => return Err("Flow 生成失败或额度不足，请查看网页提示".into()),
                "mismatch" => {
                    return Err(
                        "Flow 网页参数与画布不一致，未提交生成，请检查模型、比例、清晰度、时长和数量".into(),
                    );
                }
                "editor" => return Err("Flow 提示词未正确填入，未提交生成".into()),
                "media-error" => {
                    return Err("Flow 结果无法读取，请在项目中下载，避免重复生成".into());
                }
                _ if action == "project" && reply.starts_with('/') && reply.len() < 512 => {
                    return Ok(reply);
                }
                _ if self.site == Site::Doubao
                    && action == "result"
                    && reply.starts_with("native:")
                    && reply.len() < 100 =>
                {
                    return Ok(reply);
                }
                _ if action == "result"
                    && reply.starts_with(&format!("blob:{}/", self.origin()))
                    && reply.len() < 128 =>
                {
                    return Ok(reply);
                }
                _ => return Err("Flow 页面状态异常，已停止任务".into()),
            }
            if Instant::now() >= until {
                if let Some(detail) = reason {
                    return Err(format!("Flow 未提交：{detail}"));
                }
                let stage = match action {
                    "home" if self.site == Site::Flow => {
                        return Err("Google Flow 首页加载超时，尚未提交生成。请检查网络或代理，关闭 Flow 窗口后重新打开并确认已登录。".into());
                    }
                    "configure" => "选择模型、比例、清晰度、时长或数量，请检查当前模型可用选项",
                    "upload" => "上传并确认参考图",
                    "submit" => "查找生成按钮",
                    "result" => "等待生成结果，请先检查项目，避免重复提交",
                    _ => "打开新项目，请确认已登录并完成验证",
                };
                return Err(format!("Flow 超时：{stage}"));
            }
            std::thread::sleep(Duration::from_millis(match (action, reply.as_str()) {
                ("result", "downloading") => 150,
                ("result", _) => 500,
                ("configure" | "upload", _) => 200,
                _ => 350,
            }));
        }
    }
}

pub(crate) fn run(
    app: &AppHandle,
    task: &crate::tasks::Task,
    dir: &Path,
    config: Value,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    run_site(Site::Flow, app, task, dir, config, cancelled)
}

pub(super) fn run_site(
    site: Site,
    app: &AppHandle,
    task: &crate::tasks::Task,
    dir: &Path,
    config: Value,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    run_inner(site, app, task, dir, config, cancelled).map_err(|e| match site {
        Site::Doubao => e
            .replace("Flow", "豆包")
            .replace("项目", "对话")
            .replace("、清晰度、时长或数量", ""),
        Site::Flow => e,
    })
}

fn run_inner(
    site: Site,
    app: &AppHandle,
    task: &crate::tasks::Task,
    dir: &Path,
    mut config: Value,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let count = config["count"].as_u64().unwrap_or_default();
    let video = config["video"] == true;
    if !(1..=4).contains(&count) {
        return Err("Flow 每次可生成 1 至 4 个结果".into());
    }
    if cancelled() {
        return Err("已取消".into());
    }
    if task.prompt.trim().is_empty() {
        return Err("请输入 Flow 提示词".into());
    }
    let mut refs = Vec::new();
    for file in &task.reference_paths {
        let path = Path::new(file);
        let ext = format(path).map_err(|_| "Flow 参考图不可用，请选择有效的本地图片")?;
        if ext == "mp4" {
            return Err("Flow 参考图不支持视频".into());
        }
        refs.push((path, ext));
    }
    tauri::async_runtime::block_on(ensure_web_platform(app.clone(), site))
        .map_err(|e| e.to_string())?;
    let id = Uuid::new_v4();
    config["id"] = json!(format!("xm-flow-{id}"));
    config["refs"] = json!(refs.len());
    let _exclusive = if site == Site::Doubao {
        Some(ProfileOperation::start(site).map_err(|e| e.to_string())?)
    } else {
        None
    };
    let mut session = Session {
        site,
        app,
        id,
        config,
    };
    #[cfg(webview_probe)]
    {
        session.step("home", &Value::Null)?;
        let path = session
            .view()?
            .url()
            .map_err(|e| e.to_string())?
            .path()
            .to_owned();
        session.config["path"] = json!(path);
        // Probe only an inert test button in the disposable WebView profile.
        let probe = |js| {
            tauri::async_runtime::block_on(crate::commerce_browser::eval_webview_json(
                session.view().unwrap(),
                js,
            ))
            .unwrap()
        };
        assert_eq!(
            probe(
                r#"(()=>{
            const btn=document.createElement('button')
            btn.type='button'
            btn.style='position:fixed;left:0;top:0;width:100px;height:100px;z-index:2147483647'
            window.__flowTestClicks=0
            window.__flowTestEscape=0
            document.addEventListener('keydown',e=>{
                if(e.key==='Escape' && e.isTrusted)window.__flowTestEscape++
            },{capture:true,once:true})
            btn.tabIndex=0
            btn.onclick=e=>{if(e.isTrusted)window.__flowTestClicks++;btn.remove()}
            document.body.append(btn)
            btn.focus()
            return document.elementFromPoint(50,50)===btn
        })()"#
            ),
            "true"
        );
        session.close_settings()?;
        assert_eq!(probe("window.__flowTestEscape"), "1");
        session.send_once(50., 50.)?;
        assert_eq!(probe("window.__flowTestClicks"), "1");
        let sample = if video {
            fs::read(dir.parent().unwrap().join("sample.mp4")).unwrap()
        } else {
            include_bytes!("../../../icons/icon.png").to_vec()
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(sample);
        let mime = if video { "video/mp4" } else { "image/png" };
        let init = format!(
            "(()=>{{if(location.origin!=='https://flow.google.com')return false;const blob=URL.createObjectURL(new Blob([Uint8Array.from(atob('{encoded}'),c=>c.charCodeAt(0))],{{type:'{mime}'}}));window['xm-flow-{id}']={{blob,links:[blob],sent:true}};return true}})()"
        );
        assert_eq!(
            tauri::async_runtime::block_on(crate::commerce_browser::eval_webview_json(
                session.view()?,
                &init
            ))
            .unwrap(),
            "true"
        );
    }
    #[cfg(not(webview_probe))]
    {
        if session.wait("home", Value::Null, 180, &cancelled)? == "navigate" {
            session
                .view()?
                .navigate(Url::parse(site.home()).unwrap())
                .map_err(|e| e.to_string())?;
            let start = Instant::now();
            while session
                .view()?
                .url()
                .map_err(|e| e.to_string())?
                .path()
                .trim_end_matches('/')
                != Url::parse(site.home())
                    .unwrap()
                    .path()
                    .trim_end_matches('/')
            {
                if cancelled() {
                    return Err("已取消".into());
                }
                if start.elapsed() > Duration::from_secs(30) {
                    return Err("未能返回 Flow 首页".into());
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        }
        session.wait("create", Value::Null, 150, &cancelled)?;
        let path = session.wait("project", Value::Null, 50, &cancelled)?;
        session.config["path"] = json!(path);
        #[cfg(windows)]
        if site == Site::Doubao {
            let _ = session.close_settings();
            std::thread::sleep(Duration::from_millis(120));
        }
        session.wait("init", Value::Null, 20, &cancelled)?;
        session.wait("configure", Value::Null, 35, &cancelled)?;
        for (index, (path, ext)) in refs.iter().enumerate() {
            let bytes = fs::read(path).map_err(|_| "无法读取 Flow 参考图")?;
            let mime = if *ext == "jpg" {
                "image/jpeg".to_owned()
            } else {
                format!("image/{ext}")
            };
            let chunks = bytes.chunks(384 * 1024);
            let total = chunks.len();
            for (i, part) in chunks.enumerate() {
                let data = base64::engine::general_purpose::STANDARD.encode(part);
                session.wait(
                    "chunk",
                    json!({"index":index,"ext":ext,"mime":mime,"data":data,"last":i+1==total}),
                    5,
                    &cancelled,
                )?;
            }
        }
        session.wait(
            "upload",
            Value::Null,
            90 * (1 + refs.len() as u64),
            &cancelled,
        )?;
        session.wait("fill", json!(task.prompt), 10, &cancelled)?;
        std::thread::sleep(Duration::from_millis(400));
        session.wait("submit", Value::Null, 20, &cancelled)?;
        session.config["sent"] = json!(true);
    }
    let mut paths = Vec::new();
    for _ in 0..count {
        let url = session.wait(
            "result",
            if site == Site::Doubao {
                json!(task.prompt)
            } else {
                Value::Null
            },
            if video { 720 } else { 480 },
            &cancelled,
        )?;
        let (sender, receiver) = mpsc::channel();
        *pending(site).lock().map_err(|_| "无法关联 Flow 任务")? = Some(Ticket {
            id,
            url: url.clone(),
            native_until: (site == Site::Doubao).then(|| Instant::now() + Duration::from_secs(30)),
            video,
            sender,
        });
        if site == Site::Doubao {
            let pos = url.strip_prefix("native:").ok_or("豆包下载位置无效")?;
            let [x, y]: [f64; 2] = serde_json::from_str(pos).map_err(|_| "豆包下载位置无效")?;
            if cancelled() {
                return Err("已取消".into());
            }
            session.send_once(x, y)?;
        } else {
            session.wait("save", json!(url), 5, &cancelled)?;
        }
        let until = Instant::now() + Duration::from_secs(120);
        let path = loop {
            if cancelled() {
                return Err("已取消".into());
            }
            match receiver.recv_timeout(Duration::from_millis(450)) {
                Ok(path) => break path,
                Err(RecvTimeoutError::Timeout) if Instant::now() < until => {
                    session.view()?;
                }
                _ => return Err("Flow 下载未完成，请查看网页项目，避免重复生成".into()),
            }
        };
        let ext = format(Path::new(&path)).map_err(|e| e.to_string())?;
        if site == Site::Doubao {
            session.wait("confirm", Value::Null, 3, &cancelled)?;
            let (w, h) = image::image_dimensions(&path).map_err(|_| "无法确认豆包原图尺寸")?;
            let ratio = session.config["ratio"].as_str().unwrap_or_default();
            let mismatch = ratio.split_once(':').is_some_and(|(a, b)| {
                let a = a.parse::<f64>().unwrap_or_default();
                let b = b.parse::<f64>().unwrap_or_default();
                (w as f64 * b / (h as f64 * a) - 1.).abs() > 0.06
            });
            if w.max(h) < 768 || mismatch {
                return Err(format!(
                    "豆包下载尺寸 {w}×{h} 与所选比例不符，请在素材库核对，勿重复生成"
                ));
            }
        }
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let dest = dir.join(format!("{}.{ext}", Uuid::new_v4()));
        fs::copy(path, &dest).map_err(|e| e.to_string())?;
        paths.push(dest.to_string_lossy().into_owned());
    }
    Ok(paths)
}

#[test]
fn only_matching_download_can_complete_the_task() {
    let (sender, rx) = mpsc::channel();
    let url = "blob:https://flow.google.com/expected";
    *CURRENT.lock().unwrap() = Some(Ticket {
        id: Uuid::new_v4(),
        video: false,
        url: url.into(),
        native_until: None,
        sender,
    });
    assert!(ticket(Site::Doubao, url).is_none());
    let (sender, _rx) = mpsc::channel();
    *DOUBAO.lock().unwrap() = Some(Ticket {
        id: Uuid::new_v4(),
        video: false,
        url: String::new(),
        sender,
        native_until: Some(Instant::now() + Duration::from_secs(5)),
    });
    assert!(ticket(Site::Doubao, url).is_none());
    assert!(ticket(Site::Doubao, "blob:https://www.doubao.com/result").is_some());
    assert!(ticket(Site::Doubao, "blob:https://www.doubao.com/result").is_none());
    assert!(ticket(Site::Flow, "blob:https://flow.google.com/manual").is_none());
    ticket(Site::Flow, url)
        .unwrap()
        .offer("expected.png".into());
    assert!(ticket(Site::Flow, url).is_none());
    assert_eq!(rx.recv().unwrap(), "expected.png");
}
