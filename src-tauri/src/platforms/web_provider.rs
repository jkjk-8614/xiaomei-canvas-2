//! Untrusted sites only get browser navigation and native downloads. No page IPC.
use crate::{
    assets::{self, Asset, AssetImportInput},
    browser, canvases,
    commands::{self, AppState, lock},
    db,
    error::{AppError, AppResult},
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{
    AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder,
    webview::{DownloadEvent, NewWindowResponse},
};
use uuid::Uuid;

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Site {
    Flow,
    Doubao,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Platform {
    id: Site,
    name: &'static str,
    home: &'static str,
    open: bool,
    flow_challenge: bool,
    queue_kinds: &'static [crate::tasks::TaskKind],
}

impl Site {
    pub(crate) fn for_transport(transport: crate::providers::Transport) -> Option<Self> {
        match transport {
            crate::providers::Transport::Flow => Some(Self::Flow),
            crate::providers::Transport::Doubao => Some(Self::Doubao),
            _ => None,
        }
    }

    fn queue_kinds(self) -> &'static [crate::tasks::TaskKind] {
        use crate::tasks::TaskKind::*;
        match self {
            Self::Flow => &[Text2Image, Image2Image, Video],
            Self::Doubao => &[Text2Image, Image2Image],
        }
    }

    // Browser authorization and platform-specific reference upload, submission
    // and collection stay in the adapter. Never retry an ambiguous submission.
    pub(crate) fn execute(
        self,
        app: &AppHandle,
        task: &crate::tasks::Task,
        output: &Path,
        cancelled: impl Fn() -> bool,
    ) -> Result<Vec<String>, String> {
        if !self.queue_kinds().contains(&task.kind) {
            return Err("请在网页手动生成并下载".into());
        }
        match self {
            Self::Flow => crate::google_flow::generate(app, task, output, cancelled),
            Self::Doubao => flow::run_site(self, app, task, &output.join(&task.id),
                serde_json::json!({"model":task.model,"ratio":task.params["size"],"count":1,"video":false}), cancelled),
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::Flow => "flow",
            Self::Doubao => "doubao",
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Flow => "Google Flow",
            Self::Doubao => "豆包",
        }
    }
    fn home(self) -> &'static str {
        match self {
            Self::Flow => "https://flow.google.com/",
            Self::Doubao => "https://www.doubao.com/chat/",
        }
    }
    fn directory(self) -> &'static str {
        match self {
            Self::Flow => "web-providers/flow/default",
            Self::Doubao => "web-providers/doubao/default",
        }
    }
    fn label(self) -> String {
        format!("web-provider-{}", self.key())
    }
    fn allowed(self, url: &Url, dev: Option<&Url>) -> bool {
        if !browser::remote_page(url, dev) || url.scheme() != "https" || url.port().is_some() {
            return false;
        }
        let host = url.domain().unwrap_or_default();
        match self {
            Self::Flow => matches!(
                host,
                "flow.google.com" | "accounts.google.com" | "labs.google" | "www.google.com"
            ),
            Self::Doubao => {
                host == "doubao.com"
                    || host.ends_with(".doubao.com")
                    || matches!(
                        host,
                        "sso.douyin.com" | "passport.douyin.com" | "open.weixin.qq.com"
                    )
            }
        }
    }
}
#[tauri::command]
pub async fn web_platforms(app: AppHandle) -> Vec<Platform> {
    [Site::Flow]
        .into_iter()
        .map(|site| Platform {
            id: site,
            name: site.name(),
            home: site.home(),
            open: app.get_webview_window(&site.label()).is_some(),
            flow_challenge: site == Site::Flow && flow_challenge_window(&app).is_some(),
            queue_kinds: site.queue_kinds(),
        })
        .collect()
}
fn notice(app: &AppHandle, site: Site, message: &str) {
    emit_event(app, site, message, false)
}

pub(crate) fn media_saved(app: &AppHandle, site: Site) {
    emit_event(app, site, "下载已保存到素材库，可发送至画布", true)
}

fn emit_event(app: &AppHandle, site: Site, message: &str, media_changed: bool) {
    #[cfg(test)]
    println!("{site:?} {message}");
    let _ = app.emit_to(
        "main",
        "web-provider-event",
        serde_json::json!({"site":site,"message":message,"mediaChanged":media_changed}),
    );
}
fn window_error(_: tauri::Error) -> AppError {
    AppError::State("无法打开网页窗口，请检查 WebView2 运行环境".into())
}

struct ProfileOperation(&'static std::sync::atomic::AtomicBool);

impl ProfileOperation {
    fn start(site: Site) -> AppResult<Self> {
        use std::sync::atomic::{AtomicBool, Ordering};
        static FLOW: AtomicBool = AtomicBool::new(false);
        static DOUBAO: AtomicBool = AtomicBool::new(false);
        let flag = match site {
            Site::Flow => &FLOW,
            Site::Doubao => &DOUBAO,
        };
        if flag.swap(true, Ordering::AcqRel) {
            return Err(AppError::State(
                "正在处理该平台的登录环境，请稍后重试".into(),
            ));
        }
        Ok(Self(flag))
    }
}
impl Drop for ProfileOperation {
    fn drop(&mut self) {
        self.0.store(false, std::sync::atomic::Ordering::Release);
    }
}

#[tauri::command]
pub async fn clear_web_session(app: AppHandle, site: Site) -> AppResult<()> {
    let _operation = ProfileOperation::start(site)?;
    if app.get_webview(&site.label()).is_some() {
        return Err(AppError::State(format!(
            "请先关闭 {} 内置窗口",
            site.name()
        )));
    }
    #[cfg(windows)]
    {
        use browser::profile_data::{self, BrowsingData, ProfileAction};
        let profile = browser::profile(&app, site.directory())?.join("webview-profile");
        if !profile.try_exists()? {
            return Ok(());
        }
        let cleared = profile_data::manage(
            &app,
            None,
            profile,
            &format!("{}-settings", site.label()),
            ProfileAction::ClearData,
            Some(BrowsingData {
                site_data: true,
                cache: false,
                history: false,
            }),
        )
        .await?;
        if !cleared {
            return Err(AppError::State("未能清除网站数据".into()));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    Err(AppError::State("此功能需要 Windows WebView2".into()))
}

#[tauri::command]
pub async fn open_web_platform(app: AppHandle, site: Site) -> AppResult<()> {
    let _operation = ProfileOperation::start(site)?;
    let label = site.label();
    if let Some(window) = app.get_webview_window(&label) {
        if window
            .outer_position()
            .is_ok_and(|position| position.x <= -10_000 || position.y <= -10_000)
        {
            let _ = window.set_skip_taskbar(false);
            let _ = window.center();
        }
        window.show().map_err(window_error)?;
        window.unminimize().map_err(window_error)?;
        return window.set_focus().map_err(window_error);
    }
    build_web_platform_window(&app, site, true)
}

// Canvas tasks reuse or create the provider window without taking focus or
// raising it above the main window. Users can reveal it from API settings.
pub(crate) async fn ensure_web_platform(app: AppHandle, site: Site) -> AppResult<()> {
    if app.get_webview_window(&site.label()).is_some() {
        return Ok(());
    }
    let _operation = ProfileOperation::start(site)?;
    if app.get_webview_window(&site.label()).is_some() {
        return Ok(());
    }
    build_web_platform_window(&app, site, false)
}

fn is_flow_challenge(url: &Url) -> bool {
    Site::Flow.allowed(url, None)
        && url.domain() == Some("accounts.google.com")
        && url.path().trim_end_matches('/').ends_with("/challenge/dp")
}

fn flow_challenge_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window(&Site::Flow.label())
        .filter(|window| window.url().is_ok_and(|url| is_flow_challenge(&url)))
}

#[tauri::command]
pub async fn resume_flow_login(app: AppHandle) -> AppResult<()> {
    if let Some(window) = flow_challenge_window(&app) {
        window
            .navigate(Url::parse(Site::Flow.home()).unwrap())
            .map_err(window_error)?;
    }
    open_web_platform(app, Site::Flow).await
}

// A Google cross-domain sign-in redirect may be denied after the session
// has been saved. Never follow that URL or forward any of its parameters.
fn blocked_login_redirect(site: Site, url: &Url) -> bool {
    site == Site::Flow
        && browser::remote_page(url, None)
        && url.scheme() == "https"
        && url.port().is_none()
        && matches!(url.domain(), Some("accounts.youtube.com" | "accounts.google.cn"))
}

fn build_web_platform_window(app: &AppHandle, site: Site, reveal: bool) -> AppResult<()> {
    let label = site.label();
    let root = browser::profile(app, site.directory())?;
    let staging = root.join("staging");
    fs::create_dir_all(&staging)?;
    let dev = app.config().build.dev_url.clone();
    let navigation = app.clone();
    let recovery_used = AtomicBool::new(false);
    let destroyed = Arc::new(AtomicBool::new(false));
    let closed = destroyed.clone();
    let popup = app.clone();
    let pending = Mutex::new(std::collections::HashMap::<PathBuf, ([u8; 32], Option<flow::Ticket>)>::new());
    // Keep background provider pages alive without disturbing the user: a
    // hidden or occluded WebView2 pauses layout and lazy controls such as the
    // Doubao model/ratio pickers. An off-screen visible window stays active
    // while never taking focus or appearing in the taskbar.
    let visible = reveal && !cfg!(test);
    let window = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::External(Url::parse(site.home()).unwrap()),
    )
    .title(format!("{} · 小美画布", site.name()))
    .visible(visible)
    .focused(visible)
    .skip_taskbar(!visible)
    .inner_size(1100., 780.)
    .additional_browser_args(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding",
    )
    .data_directory(root.join("webview-profile"))
    .on_navigation(move |url| {
        let ok = site.allowed(url, dev.as_ref());
        if !ok && blocked_login_redirect(site, url) && !recovery_used.swap(true, Ordering::Relaxed) {
            let app = navigation.clone();
            let closed = closed.clone();
            // Let normal navigation finish first. Only retry once per window,
            // and never start a timer just because a challenge was displayed.
            tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                if closed.load(Ordering::Acquire) {
                    return;
                }
                if let Some(window) = flow_challenge_window(&app) {
                    if window.navigate(Url::parse(site.home()).unwrap()).is_err() {
                        notice(&app, site, "验证后若仍在转圈，请在设置中点「已验证，返回 Flow」");
                    }
                } else {
                    notice(&app, site, "已阻止跳转到未授权网址，请使用系统浏览器完成操作");
                }
            });
        } else if !ok {
            notice(
                &navigation,
                site,
                "已阻止跳转到未授权网址，请使用系统浏览器完成操作",
            )
        }
        ok
    })
    .on_new_window(move |url, _| {
        if site.allowed(&url, popup.config().build.dev_url.as_ref()) {
            if let Some(window) = popup.get_webview_window(&site.label()) {
                let _ = window.navigate(url);
            }
        } else {
            notice(&popup, site, "已阻止外部弹窗，请使用系统浏览器完成操作")
        }
        NewWindowResponse::Deny
    })
    .on_download(move |view, event| {
        let app = view.app_handle();
        match event {
            DownloadEvent::Requested {
                destination, url, ..
            } => {
                #[cfg(webview_probe)]
                println!(
                    "{site:?} download requested scheme={} ext={:?}",
                    url.scheme(),
                    destination.extension()
                );
                if !matches!(url.scheme(), "https" | "blob" | "data") {
                    return false;
                }
                let Ok(mut files) = pending.lock() else {
                    return false;
                };
                if files.len() >= 8 {
                    notice(app, site, "下载过多，请稍后重试");
                    return false;
                }
                let ext = destination
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let ext = match ext.as_str() {
                    "png" | "jpg" | "jpeg" | "webp" | "gif" | "mp4" => ext.as_str(),
                    _ => "part",
                };
                *destination = staging.join(format!("{}.{ext}", Uuid::new_v4()));
                files.insert(destination.clone(), (Sha256::digest(url.as_str()).into(), flow::ticket(site, url.as_str())));
                true
            }
            DownloadEvent::Finished {
                path, success, url, ..
            } => {
                #[cfg(webview_probe)]
                println!(
                    "{site:?} download finished success={success} has_path={}",
                    path.is_some()
                );
                if !success && path.is_none() {
                    let digest: [u8; 32] = Sha256::digest(url.as_str()).into();
                    if let Ok(mut files) = pending.lock() {
                        let mut candidates = files.iter().filter(|(_, (d, _))| *d == digest);
                        if let Some((p, _)) = candidates.next()
                            && candidates.next().is_none()
                        {
                            let key = p.clone();
                            files.remove(&key);
                        }
                    }
                    notice(app, site, "浏览器下载中断，请重试或使用本地导入");
                    return true;
                }
                let Some((path, ticket)) = path.and_then(|p| {
                    let (_, ticket) = pending.lock().ok()?.remove(&p)?;
                    Some((p, ticket))
                }) else {
                    notice(app, site, "未能确认下载文件，请手动导入");
                    return true;
                };
                let handle = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let result = if success {
                        import(&handle.state::<AppState>(), site, &path)
                    } else {
                        Err(AppError::State("下载未完成".into()))
                    };
                    if result.is_ok() || !success {
                        let _ = fs::remove_file(&path);
                    }
                    match result {
                        Ok(asset) => {
                            media_saved(&handle, site);
                            if let Some(ticket) = ticket { ticket.offer(asset.path); }
                        }
                        Err(AppError::Invalid(_)) => {
                            let _ = fs::remove_file(&path);
                            notice(&handle, site, "文件不完整、过大或格式不支持")
                        }
                        Err(_) => notice(&handle, site, "下载或保存失败，请检查磁盘空间后重试"),
                    }
                });
                true
            }
            _ => false,
        }
    })
    .build()
    .map_err(window_error)?;
    if !visible {
        // Tao refuses an off-screen initial position, so place the window after
        // creation and reveal it without activation.
        #[cfg(windows)]
        if let Ok(hwnd) = window.hwnd() {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos,
                ShowWindow,
            };
            unsafe {
                SetWindowPos(
                    hwnd.0 as _,
                    std::ptr::null_mut(),
                    -20_000,
                    -20_000,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
                ShowWindow(hwnd.0 as _, SW_SHOWNOACTIVATE);
            }
        }
        #[cfg(windows)]
        let _ = window.with_webview(|platform| unsafe {
            let _ = platform.controller().SetIsVisible(true);
        });
        #[cfg(not(windows))]
        let _ = window.set_position(tauri::PhysicalPosition::new(-20_000, -20_000));
    }
    let window_app = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            destroyed.store(true, Ordering::Release);
            notice(&window_app, site, "已关闭窗口，网站登录数据保留在本机");
        }
    });
    Ok(())
}

fn invalid() -> AppError {
    AppError::Invalid("仅支持完整的 PNG、JPEG、WebP、GIF 或 MP4 文件，最大 1 GB".into())
}

fn mp4(file: &mut fs::File, len: u64) -> AppResult<bool> {
    let mut pos = 0u64;
    let (mut moov, mut mdat) = (false, false);
    for _ in 0..4096 {
        if pos == len {
            return Ok(moov && mdat);
        }
        if len - pos < 8 {
            return Ok(false);
        }
        file.seek(SeekFrom::Start(pos))?;
        let mut header = [0; 8];
        file.read_exact(&mut header)?;
        let mut size = u32::from_be_bytes(header[..4].try_into().unwrap()) as u64;
        if size == 1 {
            let mut large = [0; 8];
            file.read_exact(&mut large)?;
            size = u64::from_be_bytes(large);
            if size < 16 {
                return Ok(false);
            }
        } else if size == 0 {
            size = len - pos
        }
        if size < 8 || size > len - pos {
            return Ok(false);
        }
        if pos == 0 && &header[4..] != b"ftyp" {
            return Ok(false);
        }
        moov |= &header[4..] == b"moov" && size > 16;
        mdat |= &header[4..] == b"mdat" && size > 16;
        pos += size;
    }
    Ok(false)
}

fn format(path: &Path) -> AppResult<&'static str> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || !(12..=1_073_741_824).contains(&meta.len()) {
        return Err(invalid());
    }
    let mut file = fs::File::open(path)?;
    let mut header = [0; 12];
    file.read_exact(&mut header)?;
    if &header[4..8] == b"ftyp" && mp4(&mut file, meta.len())? {
        return Ok("mp4");
    }
    if meta.len() > 128 * 1024 * 1024 {
        return Err(invalid());
    }
    let reader = image::ImageReader::open(path)?.with_guessed_format()?;
    let ext = match reader.format() {
        Some(image::ImageFormat::Png) => "png",
        Some(image::ImageFormat::Jpeg) => "jpg",
        Some(image::ImageFormat::WebP) => "webp",
        Some(image::ImageFormat::Gif) => "gif",
        _ => return Err(invalid()),
    };
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(384 * 1024 * 1024);
    let mut reader = reader;
    reader.limits(limits);
    reader.decode().map_err(|_| invalid())?;
    Ok(ext)
}

pub(crate) fn import(state: &AppState, site: Site, path: &Path) -> AppResult<Asset> {
    let ext = format(path)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut hash)?;
    let digest = format!("{:x}", hash.finalize());
    let dir = state
        .current_output_dir()
        .join("网页模型")
        .join(site.name());
    fs::create_dir_all(&dir)?;
    let id = Uuid::new_v4().to_string();
    let dest = dir.join(format!("{id}.{ext}"));
    fs::copy(path, &dest)?;
    let result = (|| {
        let mut conn = lock(state)?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let existing: Option<String> = tx
            .query_row(
                "SELECT asset_id FROM web_media_results WHERE provider=?1 AND digest=?2",
                params![site.key(), digest],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(old) = existing {
            let asset = assets::get(&tx, &old)?;
            if asset.deleted_at.is_none() && Path::new(&asset.path).is_file() {
                return Ok(asset);
            }
            tx.execute("DELETE FROM web_media_results WHERE asset_id=?1", [old])?;
        }
        let asset = assets::import(
            &tx,
            &id,
            AssetImportInput {
                path: dest.to_string_lossy().into_owned(),
                name: Some(format!("{} · {}", site.name(), &id[..8])),
                folder: format!("网页模型\\{}", site.name()),
            },
        )?;
        tx.execute("INSERT INTO web_media_results(id,provider,asset_id,digest,created_at) VALUES(?1,?2,?3,?4,?5)",params![id,site.key(),asset.id,digest,db::now()])?;
        tx.commit()?;
        Ok::<_, AppError>(asset)
    })();
    if !matches!(&result,Ok(asset) if asset.id==id) {
        let _ = fs::remove_file(dest);
    }
    result
}

#[tauri::command]
pub async fn import_web_media(state: State<'_, AppState>, site: Site) -> AppResult<Option<Asset>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let file = rfd::FileDialog::new()
            .add_filter(
                "网页图片或视频",
                &["png", "jpg", "jpeg", "gif", "webp", "mp4"],
            )
            .pick_file();
        file.map(|path| import(&state, site, &path)).transpose()
    })
    .await
    .map_err(|_| AppError::State("文件导入中断".into()))?
}

#[tauri::command]
pub fn web_media(state: State<AppState>, site: Site) -> AppResult<Vec<Asset>> {
    let conn = lock(&state)?;
    let mut stmt=conn.prepare("SELECT m.asset_id FROM web_media_results m JOIN assets a ON m.asset_id=a.id WHERE provider=?1 AND a.deleted_at IS NULL ORDER BY m.created_at DESC, m.rowid DESC LIMIT 50")?;
    let ids = stmt
        .query_map([site.key()], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    ids.iter().map(|id| assets::get(&conn, id)).collect()
}

#[tauri::command]
pub fn send_web_media(
    state: State<AppState>,
    site: Site,
    asset_id: String,
    canvas_id: String,
) -> AppResult<()> {
    send(&state, site, asset_id, canvas_id)
}

fn send(state: &AppState, site: Site, asset_id: String, canvas_id: String) -> AppResult<()> {
    let mut conn = lock(state)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let belongs: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM web_media_results WHERE provider=?1 AND asset_id=?2)",
        params![site.key(), asset_id],
        |r| r.get(0),
    )?;
    let asset = assets::get(&tx, &asset_id)?;
    if !belongs
        || asset.deleted_at.is_some()
        || !Path::new(&asset.path).is_file()
        || canvases::get(&tx, &canvas_id)?.deleted_at.is_some()
    {
        return Err(AppError::Invalid("素材或画布已不可用".into()));
    }
    commands::append_canvas_commerce_assets(
        &tx,
        &canvas_id,
        vec![(asset.path, asset.name)],
        None,
        false,
        None,
    )?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub fn open_web_extension(app: AppHandle) -> AppResult<()> {
    let root = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    } else {
        app.path().resource_dir().map_err(window_error)?
    };
    let extension = root.join("web-extension");
    if !extension.join("manifest.json").is_file() {
        return Err(AppError::NotFound("网页助手目录".into()));
    }
    commands::open_folder(extension.to_string_lossy().into_owned())
}

fn receive(state: &AppState, site: Site, downloads: &Path) -> AppResult<(u32, u32)> {
    let mut dir = downloads.to_owned();
    for component in ["XiaomeiCanvas", site.key()] {
        dir.push(component);
        if !dir.try_exists()? {
            return Ok((0, 0));
        }
        let meta = fs::symlink_metadata(&dir)?;
        if !meta.is_dir() {
            return Err(invalid());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err(invalid());
            }
        }
    }
    let (mut processed, mut rejected) = (0, 0);
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if !matches!(
            path.extension().and_then(|x| x.to_str()),
            Some("jpg" | "jpeg" | "png" | "webp" | "gif" | "mp4")
        ) {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id) {
            continue;
        }
        let known:bool=lock(state)?.query_row("SELECT EXISTS(SELECT 1 FROM web_download_receipts WHERE provider=?1 AND download_id=?2)",params![site.key(),id],|r|r.get(0))?;
        if known {
            continue;
        }
        match import(state, site, &path) {
            Ok(_) => {
                let count=lock(state)?.execute("INSERT OR IGNORE INTO web_download_receipts(provider,download_id) VALUES(?1,?2)",params![site.key(),id])?;
                processed += count as u32;
            }
            Err(AppError::Invalid(_)) => rejected += 1,
            Err(e) => return Err(e),
        }
    }
    Ok((processed, rejected))
}

#[tauri::command]
pub async fn receive_web_downloads(
    app: AppHandle,
    state: State<'_, AppState>,
    site: Site,
) -> AppResult<(u32, u32)> {
    let downloads = app
        .path()
        .download_dir()
        .map_err(|_| AppError::State("系统下载目录不可用".into()))?;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || receive(&state, site, &downloads))
        .await
        .map_err(|_| AppError::State("接收下载文件中断".into()))?
}

pub mod doubao;
pub(crate) mod flow;
#[cfg(test)]
mod tests;
