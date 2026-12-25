use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
};

use tauri::{Manager, State, Url};

use crate::error::{AppError, AppResult};

const MAX_MEDIA_DOWNLOAD_ENTRIES: usize = 512;
const MAX_BLOB_URL_LEN: usize = 512;

#[derive(Default)]
struct MainDownloadRegistryInner {
    entries: HashMap<String, PathBuf>,
    order: VecDeque<String>,
}

/// Maps live `blob:` URLs created for local media previews in the main window
/// back to their original files on disk so native `<video>` / `<audio>`
/// download controls can reuse the app's standard Save As flow with the real filename.
#[derive(Default)]
pub struct MainDownloadRegistry {
    inner: RwLock<MainDownloadRegistryInner>,
}

impl MainDownloadRegistry {
    pub fn register(&self, blob_url: String, path: PathBuf) -> bool {
        self.register_with_limit(blob_url, path, MAX_MEDIA_DOWNLOAD_ENTRIES)
    }

    fn register_with_limit(&self, blob_url: String, path: PathBuf, max_entries: usize) -> bool {
        if !is_valid_blob_url(&blob_url) || !crate::canvas_nodes::is_exportable_path(&path) {
            return false;
        }
        let mut guard = self.inner.write().unwrap_or_else(|err| err.into_inner());
        let existed = guard.entries.insert(blob_url.clone(), path).is_some();
        if !existed {
            guard.order.push_back(blob_url);
            while guard.entries.len() > max_entries {
                if let Some(oldest) = guard.order.pop_front() {
                    guard.entries.remove(&oldest);
                } else {
                    break;
                }
            }
        }
        true
    }

    pub fn unregister(&self, blob_url: &str) {
        let mut guard = self.inner.write().unwrap_or_else(|err| err.into_inner());
        if guard.entries.remove(blob_url).is_some() {
            if let Some(pos) = guard.order.iter().position(|item| item == blob_url) {
                guard.order.remove(pos);
            }
        }
    }

    pub fn resolve(&self, blob_url: &str) -> Option<PathBuf> {
        if !is_valid_blob_url(blob_url) {
            return None;
        }
        let guard = self.inner.read().unwrap_or_else(|err| err.into_inner());
        guard.entries.get(blob_url).cloned()
    }
}

fn is_valid_blob_url(url: &str) -> bool {
    url.starts_with("blob:")
        && url.len() <= MAX_BLOB_URL_LEN
        && !url.bytes().any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
}

#[tauri::command]
pub fn register_main_media_download(
    registry: State<'_, Arc<MainDownloadRegistry>>,
    blob_url: String,
    path: String,
) -> AppResult<()> {
    let source = PathBuf::from(path);
    if !registry.register(blob_url, source) {
        return Err(AppError::State("无效的媒体下载登记参数".into()));
    }
    Ok(())
}

#[tauri::command]
pub fn unregister_main_media_download(
    registry: State<'_, Arc<MainDownloadRegistry>>,
    blob_url: String,
) {
    registry.unregister(&blob_url);
}

pub(crate) fn allowed_main_download_url(raw: &str, dev: Option<&Url>) -> bool {
    if let Some(inner) = raw.strip_prefix("blob:") {
        return Url::parse(inner).is_ok_and(|url| super::main_page(&url, dev));
    }
    if raw.starts_with("data:") {
        return true;
    }
    let Ok(parsed) = Url::parse(raw) else {
        return false;
    };
    if super::main_page(&parsed, dev) {
        return true;
    }
    matches!(
        (parsed.scheme(), parsed.host_str()),
        ("xmpreview", Some("localhost")) | ("http" | "https", Some("xmpreview.localhost"))
    ) && parsed.port().is_none()
}

fn extension_from_mime(mime: &str) -> Option<&'static str> {
    let base = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    match base.as_str() {
        "video/mp4" => Some("mp4"),
        "video/webm" => Some("webm"),
        "video/quicktime" => Some("mov"),
        "video/x-matroska" => Some("mkv"),
        "audio/mpeg" => Some("mp3"),
        "audio/wav" | "audio/x-wav" => Some("wav"),
        "audio/mp4" | "audio/x-m4a" => Some("m4a"),
        "audio/aac" => Some("aac"),
        "audio/ogg" => Some("ogg"),
        "audio/flac" => Some("flac"),
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        "image/svg+xml" => Some("svg"),
        "application/zip" | "application/x-zip-compressed" => Some("zip"),
        "application/json" => Some("json"),
        "text/markdown" => Some("md"),
        "text/plain" => Some("txt"),
        "text/csv" => Some("csv"),
        _ => None,
    }
}

fn sanitize_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|ch| {
            if matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    cleaned.trim().trim_end_matches('.').to_string()
}

fn clean_extension(ext: &str) -> Option<String> {
    let lower = ext.trim().to_ascii_lowercase();
    if !lower.is_empty() && lower.len() <= 10 && lower.bytes().all(|b| b.is_ascii_alphanumeric()) {
        Some(lower)
    } else {
        None
    }
}

fn friendly_uuid_stem(mime: &str, ext: Option<&str>) -> &'static str {
    let mime_lower = mime.to_ascii_lowercase();
    if mime_lower.starts_with("video/")
        || matches!(ext, Some("mp4" | "mov" | "webm" | "mkv"))
    {
        "画布视频"
    } else if mime_lower.starts_with("audio/")
        || matches!(ext, Some("mp3" | "wav" | "m4a" | "aac" | "ogg" | "flac"))
    {
        "画布音频"
    } else if mime_lower.starts_with("image/")
        || matches!(ext, Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "svg"))
    {
        "画布图片"
    } else {
        "下载文件"
    }
}

pub(crate) fn suggested_download_name(
    registered_source: Option<&Path>,
    default_path: &str,
    mime: &str,
) -> (String, Option<String>) {
    let raw_name = registered_source
        .and_then(|path| path.file_name())
        .and_then(|name| name.to_str())
        .or_else(|| Path::new(default_path).file_name().and_then(|name| name.to_str()))
        .unwrap_or("");
    let mut name = sanitize_file_name(raw_name);
    let mut ext = Path::new(&name)
        .extension()
        .and_then(|s| s.to_str())
        .and_then(clean_extension);
    if ext.is_none() {
        ext = extension_from_mime(mime).map(str::to_string);
    }

    let stem = Path::new(&name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if name.is_empty() || uuid::Uuid::parse_str(stem).is_ok() {
        let base = friendly_uuid_stem(mime, ext.as_deref());
        name = match &ext {
            Some(suffix) => format!("{base}.{suffix}"),
            None => base.to_string(),
        };
    } else if Path::new(&name).extension().is_none() {
        if let Some(suffix) = &ext {
            name = format!("{name}.{suffix}");
        }
    }

    (name, ext)
}

pub(crate) fn ensure_extension(mut path: PathBuf, ext: Option<&str>) -> PathBuf {
    if path.extension().is_none() {
        if let Some(suffix) = ext.and_then(clean_extension) {
            path.set_extension(suffix);
        }
    }
    path
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicU64, Ordering};
    use webview2_com::{
        DownloadStartingEventHandler,
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON, COREWEBVIEW2_DOWNLOAD_STATE,
            COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED, COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS,
            COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS,
            COREWEBVIEW2_PERMISSION_STATE_ALLOW, ICoreWebView2Deferral,
            ICoreWebView2DownloadStartingEventArgs, ICoreWebView2_4,
        },
        PermissionRequestedEventHandler, StateChangedEventHandler, take_pwstr,
    };
    use windows::core::{HSTRING, Interface, PWSTR};

    static NEXT_PENDING_ID: AtomicU64 = AtomicU64::new(1);

    thread_local! {
        static PENDING_DOWNLOADS: RefCell<HashMap<u64, (ICoreWebView2DownloadStartingEventArgs, ICoreWebView2Deferral)>> =
            RefCell::new(HashMap::new());
    }

    pub(crate) fn clear_pending() {
        PENDING_DOWNLOADS.with(|slot| {
            let entries: Vec<_> = slot.borrow_mut().drain().collect();
            for (_, (args, deferral)) in entries {
                unsafe {
                    let _ = args.SetCancel(true);
                    let _ = args.SetHandled(true);
                    let _ = deferral.Complete();
                }
            }
        });
    }

    pub(crate) fn attach(window: &tauri::WebviewWindow) {
        attach_with_picker(
            window,
            Arc::new(|dialog_window, suggested_name, ext| {
                Box::pin(async move {
                    let mut dialog = rfd::AsyncFileDialog::new()
                        .set_parent(&dialog_window)
                        .set_file_name(&suggested_name);
                    if let Some(suffix) = ext.as_deref() {
                        dialog = dialog.add_filter("文件", &[suffix]);
                    }
                    dialog.save_file().await.map(|handle| {
                        ensure_extension(handle.path().to_path_buf(), ext.as_deref())
                    })
                })
            }),
        );
    }

    type SavePicker = Arc<
        dyn Fn(
                tauri::WebviewWindow,
                String,
                Option<String>,
            ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<PathBuf>> + Send>>
            + Send
            + Sync,
    >;

    pub(crate) fn attach_with_picker(window: &tauri::WebviewWindow, picker: SavePicker) {
        let view_for_handler = window.clone();
        let dev_url = window.app_handle().config().build.dev_url.clone();
        let dev_for_perm = dev_url.clone();

        if let Err(error) = window.with_webview(move |platform| unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                log::warn!("无法获取主窗口 CoreWebView2，跳过下载接管");
                return;
            };

            let mut perm_token = 0i64;
            let _ = core.add_PermissionRequested(
                &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                    args.PermissionKind(&mut kind)?;
                    if kind != COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS {
                        return Ok(());
                    }
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    let uri = take_pwstr(uri);
                    if Url::parse(&uri)
                        .is_ok_and(|url| crate::browser::main_page(&url, dev_for_perm.as_ref()))
                    {
                        args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                    }
                    Ok(())
                })),
                &mut perm_token,
            );

            let Ok(core4) = core.cast::<ICoreWebView2_4>() else {
                log::warn!("主窗口 WebView2 不支持 ICoreWebView2_4，跳过下载接管");
                return;
            };

            let mut dl_token = 0i64;
            if let Err(error) = core4.add_DownloadStarting(
                &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let op = args.DownloadOperation()?;
                    let mut uri_raw = PWSTR::null();
                    op.Uri(&mut uri_raw)?;
                    let uri = take_pwstr(uri_raw);

                    if !allowed_main_download_url(&uri, dev_url.as_ref()) {
                        let _ = args.SetCancel(true);
                        let _ = args.SetHandled(true);
                        return Ok(());
                    }

                    let mut path_raw = PWSTR::null();
                    args.ResultFilePath(&mut path_raw)?;
                    let default_path = take_pwstr(path_raw);

                    let mut mime_raw = PWSTR::null();
                    let mime = if op.MimeType(&mut mime_raw).is_ok() {
                        take_pwstr(mime_raw)
                    } else {
                        String::new()
                    };

                    let registered = view_for_handler
                        .app_handle()
                        .try_state::<Arc<MainDownloadRegistry>>()
                        .and_then(|reg| reg.resolve(&uri));

                    if let Some(source) = registered.as_ref() {
                        if source.is_file() && crate::canvas_nodes::is_exportable_path(source) {
                            let _ = args.SetCancel(true);
                            let _ = args.SetHandled(true);
                            let dialog_window = view_for_handler.clone();
                            let source_path = source.clone();
                            let (suggested_name, ext) =
                                suggested_download_name(Some(source), &default_path, &mime);
                            let picker = picker.clone();
                            tauri::async_runtime::spawn(async move {
                                let Some(destination) = picker(dialog_window, suggested_name, ext).await else {
                                    return;
                                };
                                let copy_result = tauri::async_runtime::spawn_blocking(move || {
                                    if source_path.canonicalize()?
                                        != destination.canonicalize().unwrap_or_else(|_| destination.clone())
                                    {
                                        std::fs::copy(&source_path, &destination)?;
                                    }
                                    Ok::<(), std::io::Error>(())
                                })
                                .await;
                                match copy_result {
                                    Ok(Ok(())) => {}
                                    Ok(Err(error)) => log::warn!("保存主窗口媒体文件失败: {error}"),
                                    Err(error) => log::warn!("保存主窗口媒体任务异常: {error}"),
                                }
                            });
                            return Ok(());
                        }
                    }

                    let (suggested_name, ext) =
                        suggested_download_name(registered.as_deref(), &default_path, &mime);
                    let deferral = args.GetDeferral()?;
                    let pending_id = NEXT_PENDING_ID.fetch_add(1, Ordering::Relaxed);
                    PENDING_DOWNLOADS.with(|slot| {
                        slot.borrow_mut().insert(pending_id, (args.clone(), deferral));
                    });

                    let mut state_token = 0i64;
                    let _ = op.add_StateChanged(
                        &StateChangedEventHandler::create(Box::new(move |op, _| {
                            if let Some(op) = op {
                                let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default();
                                op.State(&mut state)?;
                                if state != COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS
                                    && state != COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED
                                {
                                    let mut reason =
                                        COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON::default();
                                    let _ = op.InterruptReason(&mut reason);
                                    log::warn!(
                                        "主窗口下载未完成: state={state:?}, reason={reason:?}"
                                    );
                                }
                            }
                            Ok(())
                        })),
                        &mut state_token,
                    );

                    let dialog_window = view_for_handler.clone();
                    let main_window = view_for_handler.clone();
                    let picker = picker.clone();
                    tauri::async_runtime::spawn(async move {
                        let chosen = picker(dialog_window, suggested_name, ext).await;

                        let _ = main_window.run_on_main_thread(move || {
                            let item = PENDING_DOWNLOADS
                                .with(|slot| slot.borrow_mut().remove(&pending_id));
                            let Some((args, deferral)) = item else {
                                return;
                            };
                            if let Some(destination) = chosen {
                                let simplified = dunce::simplified(&destination);
                                let _ = args
                                    .SetResultFilePath(&HSTRING::from(simplified.as_os_str()));
                                let _ = args.SetHandled(true);
                            } else {
                                let _ = args.SetCancel(true);
                                let _ = args.SetHandled(true);
                            }
                            let _ = deferral.Complete();
                        });
                    });

                    Ok(())
                })),
                &mut dl_token,
            ) {
                log::warn!("注册主窗口 DownloadStarting 失败: {error}");
            }
        }) {
            log::warn!("挂载主窗口下载处理器失败: {error}");
        }
    }
}

pub(crate) fn attach_main_downloads(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    win::attach(window);
    #[cfg(not(windows))]
    let _ = window;
}

pub(crate) fn clear_pending_main_downloads() {
    #[cfg(windows)]
    win::clear_pending();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_tracks_valid_media_blobs_and_evicts_oldest() {
        let reg = MainDownloadRegistry::default();
        assert!(!reg.register("https://example.com/a.mp4".into(), PathBuf::from("a.mp4")));
        assert!(!reg.register(
            "blob:http://tauri.localhost/1".into(),
            PathBuf::from("secret.exe")
        ));
        assert!(reg.register_with_limit(
            "blob:http://tauri.localhost/1".into(),
            PathBuf::from("first.mp4"),
            2
        ));
        assert!(reg.register_with_limit(
            "blob:http://tauri.localhost/2".into(),
            PathBuf::from("second.mp3"),
            2
        ));
        assert_eq!(
            reg.resolve("blob:http://tauri.localhost/1"),
            Some(PathBuf::from("first.mp4"))
        );
        assert!(reg.register_with_limit(
            "blob:http://tauri.localhost/3".into(),
            PathBuf::from("third.webm"),
            2
        ));
        assert_eq!(reg.resolve("blob:http://tauri.localhost/1"), None);
        assert_eq!(
            reg.resolve("blob:http://tauri.localhost/2"),
            Some(PathBuf::from("second.mp3"))
        );
        reg.unregister("blob:http://tauri.localhost/2");
        assert_eq!(reg.resolve("blob:http://tauri.localhost/2"), None);
    }

    #[test]
    fn main_download_url_policy_scopes_to_app_origin() {
        let dev = Url::parse("http://localhost:5173/").unwrap();
        for ok in [
            "blob:http://tauri.localhost/c54f44a0-5744-4117-ab8a-aff82378f329",
            "blob:https://tauri.localhost/c54f44a0-5744-4117-ab8a-aff82378f329",
            "blob:tauri://localhost/c54f44a0-5744-4117-ab8a-aff82378f329",
            "data:image/png;base64,iVBORw0KGgo=",
            "http://tauri.localhost/assets/demo.mp4",
            "http://xmpreview.localhost/token123",
        ] {
            assert!(allowed_main_download_url(ok, None), "should allow {ok}");
        }
        assert_eq!(
            allowed_main_download_url("blob:http://localhost:5173/abc", Some(&dev)),
            cfg!(debug_assertions)
        );
        for blocked in [
            "blob:https://evil.example/c54f44a0-5744-4117-ab8a-aff82378f329",
            "https://evil.example/payload.exe",
            "file:///C:/Windows/System32/cmd.exe",
            "javascript:alert(1)",
            "blob:null/1234",
        ] {
            assert!(!allowed_main_download_url(blocked, Some(&dev)), "should block {blocked}");
        }
    }

    #[test]
    fn suggested_names_prefer_registered_source_and_clean_uuids() {
        let (name, ext) = suggested_download_name(
            Some(Path::new(r"D:\videos\video_066f2a0f.mp4")),
            r"C:\Users\demo\Downloads\c54f44a0-5744-4117-ab8a-aff82378f329.mp4",
            "video/mp4",
        );
        assert_eq!(name, "video_066f2a0f.mp4");
        assert_eq!(ext.as_deref(), Some("mp4"));

        let (name, ext) = suggested_download_name(
            None,
            r"C:\Users\demo\Downloads\c54f44a0-5744-4117-ab8a-aff82378f329.mp4",
            "video/mp4",
        );
        assert_eq!(name, "画布视频.mp4");
        assert_eq!(ext.as_deref(), Some("mp4"));

        let (name, ext) = suggested_download_name(
            None,
            r"C:\Users\demo\Downloads\360全景.png",
            "image/png",
        );
        assert_eq!(name, "360全景.png");
        assert_eq!(ext.as_deref(), Some("png"));

        let (name, ext) = suggested_download_name(
            None,
            r"C:\Users\demo\Downloads\导出清单",
            "application/json;charset=utf-8",
        );
        assert_eq!(name, "导出清单.json");
        assert_eq!(ext.as_deref(), Some("json"));
    }

    #[test]
    fn ensure_extension_appends_only_when_missing() {
        assert_eq!(
            ensure_extension(PathBuf::from(r"D:\out\clip"), Some("mp4")),
            PathBuf::from(r"D:\out\clip.mp4")
        );
        assert_eq!(
            ensure_extension(PathBuf::from(r"D:\out\clip.mov"), Some("mp4")),
            PathBuf::from(r"D:\out\clip.mov")
        );
    }

    #[cfg(all(windows, webview_probe))]
    #[test]
    #[ignore = "Requires desktop WebView2 and ffmpeg"]
    fn live_main_window_downloads_end_to_end() {
        use base64::Engine;
        use std::sync::Mutex;
        use std::time::Duration;
        use tauri::WebviewUrl;
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
        use windows::core::HSTRING;

        fn cdp(win: &tauri::WebviewWindow, method: &str, params: &str) -> String {
            let (tx, rx) = std::sync::mpsc::channel();
            let method = method.to_string();
            let params = params.to_string();
            win.with_webview(move |platform| unsafe {
                let core = platform.controller().CoreWebView2().unwrap();
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                    move |hr, json| {
                        let _ = tx.send(format!("hr={hr:?} json={json}"));
                        Ok(())
                    },
                ));
                let _ = core.CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params),
                    &handler,
                );
            })
            .unwrap();
            rx.recv_timeout(Duration::from_secs(5))
                .unwrap_or_else(|_| "timeout".into())
        }

        fn find_shadow_node_id(node: &serde_json::Value, pseudo_part: &str) -> Option<i64> {
            if let Some(attrs) = node.get("attributes").and_then(|v| v.as_array()) {
                for pair in attrs.chunks(2) {
                    if pair.len() == 2
                        && pair[0].as_str() == Some("pseudo")
                        && pair[1].as_str().is_some_and(|s| s.contains(pseudo_part))
                    {
                        return node.get("nodeId").and_then(|v| v.as_i64());
                    }
                }
            }
            for key in ["children", "shadowRoots"] {
                if let Some(arr) = node.get(key).and_then(|v| v.as_array()) {
                    for child in arr {
                        if let Some(id) = find_shadow_node_id(child, pseudo_part) {
                            return Some(id);
                        }
                    }
                }
            }
            None
        }

        fn click_node_center(win: &tauri::WebviewWindow, node_id: i64) {
            let box_raw = cdp(win, "DOM.getBoxModel", &format!(r#"{{"nodeId":{node_id}}}"#));
            let json_str = box_raw.split_once("json=").unwrap().1;
            let v: serde_json::Value = serde_json::from_str(json_str).unwrap();
            let quad = v.pointer("/model/content").unwrap().as_array().unwrap();
            let x = (quad[0].as_f64().unwrap() + quad[4].as_f64().unwrap()) / 2.0;
            let y = (quad[1].as_f64().unwrap() + quad[5].as_f64().unwrap()) / 2.0;
            let _ = cdp(win, "Input.dispatchMouseEvent", &format!(r#"{{"type":"mouseMoved","x":{x},"y":{y}}}"#));
            let _ = cdp(win, "Input.dispatchMouseEvent", &format!(r#"{{"type":"mousePressed","x":{x},"y":{y},"button":"left","clickCount":1}}"#));
            let _ = cdp(win, "Input.dispatchMouseEvent", &format!(r#"{{"type":"mouseReleased","x":{x},"y":{y},"button":"left","clickCount":1}}"#));
        }

        let temp_dir = std::env::temp_dir().join(format!("xm-main-dl-{}", uuid::Uuid::new_v4().simple()));
        let out_dir = temp_dir.join("saved");
        std::fs::create_dir_all(&out_dir).unwrap();
        let source_mp4 = temp_dir.join("video_066f2a0f.mp4");
        let st = std::process::Command::new("ffmpeg")
            .args([
                "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                "color=blue:s=320x180:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
            ])
            .arg(&source_mp4)
            .status()
            .unwrap();
        assert!(st.success());
        let mp4_bytes = std::fs::read(&source_mp4).unwrap();
        let mp4_b64 = base64::engine::general_purpose::STANDARD.encode(&mp4_bytes);

        let mut ctx = tauri::generate_context!();
        ctx.config_mut().app.windows.clear();
        ctx.config_mut().build.dev_url = None;
        ctx.config_mut().identifier = format!("com.xiaomei.dltest.{}", uuid::Uuid::new_v4().simple());

        let registry = Arc::new(MainDownloadRegistry::default());
        let app = tauri::Builder::default()
            .any_thread()
            .manage(registry.clone())
            .plugin(
                tauri::plugin::Builder::<tauri::Wry>::new("main-navigation")
                    .on_navigation(|view, url| {
                        view.label() != "main"
                            || crate::browser::main_page(
                                url,
                                view.app_handle().config().build.dev_url.as_ref(),
                            )
                    })
                    .build(),
            )
            .build(ctx)
            .unwrap();

        let handle = app.handle().clone();
        let picked_names: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let picked_for_cb = picked_names.clone();
        let out_dir_cb = out_dir.clone();
        let temp_profile = temp_dir.join("profile");
        let source_mp4_for_reg = source_mp4.clone();

        std::thread::spawn(move || {
            let win = tauri::WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App("index.html".into()))
                .visible(false)
                .inner_size(800.0, 600.0)
                .data_directory(temp_profile)
                .build()
                .unwrap();

            win::attach_with_picker(
                &win,
                Arc::new(move |_w, suggested_name, ext| {
                    let picked_for_cb = picked_for_cb.clone();
                    let out_dir_cb = out_dir_cb.clone();
                    Box::pin(async move {
                        // Simulate asynchronous native file dialog latency.
                        let _ = tauri::async_runtime::spawn_blocking(|| {
                            std::thread::sleep(Duration::from_millis(120))
                        })
                        .await;
                        picked_for_cb.lock().unwrap().push(suggested_name.clone());
                        Some(ensure_extension(out_dir_cb.join(suggested_name), ext.as_deref()))
                    })
                }),
            );

            std::thread::sleep(Duration::from_secs(2));
            let setup_js = format!(
                r#"(() => {{
                    document.body.innerHTML = '';
                    document.body.style.margin = '0';
                    const raw = Uint8Array.from(atob('{mp4_b64}'), c => c.charCodeAt(0));
                    const url = URL.createObjectURL(new Blob([raw], {{ type: 'video/mp4' }}));
                    window.__videoBlobUrl = url;
                    const v = document.createElement('video');
                    v.id = 'test-video';
                    v.controls = true;
                    v.width = 480;
                    v.height = 270;
                    v.src = url;
                    document.body.appendChild(v);
                }})()"#
            );
            win.eval(&setup_js).unwrap();
            std::thread::sleep(Duration::from_secs(2));

            let blob_url_json = tauri::async_runtime::block_on(
                crate::commerce_browser::eval_webview_json(
                    handle.get_webview("main").unwrap(),
                    "window.__videoBlobUrl",
                ),
            )
            .unwrap();
            let blob_url: String = serde_json::from_str(&blob_url_json).unwrap();
            assert!(registry.register(blob_url, source_mp4_for_reg));

            // 1. Click native <video controls> overflow -> download button
            let _ = cdp(&win, "Input.dispatchMouseEvent", r#"{"type":"mouseMoved","x":240,"y":135}"#);
            std::thread::sleep(Duration::from_millis(400));
            let doc_raw = cdp(&win, "DOM.getDocument", r#"{"depth":-1,"pierce":true}"#);
            let doc: serde_json::Value = serde_json::from_str(doc_raw.split_once("json=").unwrap().1).unwrap();
            let overflow_id = find_shadow_node_id(&doc["root"], "overflow-button").unwrap();
            click_node_center(&win, overflow_id);
            std::thread::sleep(Duration::from_millis(400));
            let doc2_raw = cdp(&win, "DOM.getDocument", r#"{"depth":-1,"pierce":true}"#);
            let doc2: serde_json::Value = serde_json::from_str(doc2_raw.split_once("json=").unwrap().1).unwrap();
            let dl_id = find_shadow_node_id(&doc2["root"], "download-button").unwrap();
            click_node_center(&win, dl_id);
            std::thread::sleep(Duration::from_millis(800));

            // 2. Trigger two consecutive <a download> blob exports (tests Deferral + PermissionRequested)
            win.eval(
                r#"(() => {
                    const u1 = URL.createObjectURL(new Blob(['{"ok":1}'], { type: 'application/json' }));
                    const a1 = Object.assign(document.createElement('a'), { href: u1, download: '工作流.json' });
                    a1.click();
                    const u2 = URL.createObjectURL(new Blob(['# 导出记录'], { type: 'text/markdown' }));
                    const a2 = Object.assign(document.createElement('a'), { href: u2, download: '对话记录.md' });
                    a2.click();
                })()"#,
            )
            .unwrap();
            std::thread::sleep(Duration::from_secs(2));

            handle.exit(0);
        });

        app.run_return(|_, _| {});
        let names = picked_names.lock().unwrap().clone();
        println!("PICKED NAMES: {names:?}");
        assert_eq!(names, vec!["video_066f2a0f.mp4", "工作流.json", "对话记录.md"]);
        assert_eq!(std::fs::read(out_dir.join("video_066f2a0f.mp4")).unwrap(), mp4_bytes);
        assert_eq!(std::fs::read_to_string(out_dir.join("工作流.json")).unwrap(), r#"{"ok":1}"#);
        assert_eq!(std::fs::read_to_string(out_dir.join("对话记录.md")).unwrap(), "# 导出记录");
        let _ = std::fs::remove_dir_all(temp_dir);
    }
}
