pub(crate) mod main_download;
pub(crate) mod profile_data;

use crate::error::{AppError, AppResult};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Url};

pub(crate) use main_download::{
    MainDownloadRegistry, attach_main_downloads, clear_pending_main_downloads,
};

pub(crate) fn main_page(url: &Url, dev: Option<&Url>) -> bool {
    let bundled = matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    ) && url.port().is_none();
    bundled || (cfg!(debug_assertions) && dev.is_some_and(|v| v.origin() == url.origin()))
}

pub(crate) fn remote_page(url: &Url, development_url: Option<&Url>) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && !matches!(
            url.domain(),
            Some("tauri.localhost" | "asset.localhost" | "ipc.localhost" | "xmpreview.localhost")
        )
        && development_url.is_none_or(|development| url.origin() != development.origin())
}

pub(crate) fn profile(app: &AppHandle, name: &'static str) -> AppResult<PathBuf> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| AppError::State("无法访问浏览器数据目录".into()))?;
    // WebView2 download destinations require native Windows separators.
    Ok(name
        .split('/')
        .fold(root, |path, component| path.join(component)))
}
