use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use image::imageops::FilterType;
use image::{GenericImage, GenericImageView, ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};

use crate::canvases::CanvasProject;
use crate::commands::{append_canvas_commerce_assets, lock, AppState};
use crate::error::{AppError, AppResult};

pub(crate) mod profile;

const TAB_LABEL_PREFIX: &str = "commerce-tab-";
const MAX_FETCH_HTML_BYTES: usize = 512 * 1024;
const MAX_IMAGE_DOWNLOAD_BYTES: usize = 16 * 1024 * 1024;
const MAX_META_IMAGES: usize = 24;
const MAX_STITCH_WIDTH_HD: u32 = 1440;
const MAX_STITCH_HEIGHT_HD: u32 = 48_000;
const MAX_STITCH_WIDTH_AI: u32 = 1080;
const MAX_STITCH_HEIGHT_AI: u32 = 16_000;

mod scripts;
use scripts::*;

#[derive(Clone, Copy, Deserialize)]
pub struct BrowserBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl BrowserBounds {
    fn validate(self) -> AppResult<Self> {
        if [self.x, self.y, self.width, self.height]
            .iter()
            .any(|value| !value.is_finite() || !(0.0..=20_000.0).contains(value))
            || self.width == 0.0
            || self.height == 0.0
        {
            return Err(AppError::Invalid("商品页面显示区域无效".into()));
        }
        Ok(self)
    }

    fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.width, self.height).into(),
        }
    }
}

fn tab_label(tab_id: &str) -> AppResult<String> {
    let trimmed = tab_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err(AppError::Invalid("商品标签标识无效".into()));
    }
    Ok(format!("{TAB_LABEL_PREFIX}{trimmed}"))
}

use crate::browser::remote_page;

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            !v4.is_private()
                && !v4.is_loopback()
                && !v4.is_link_local()
                && !v4.is_broadcast()
                && !v4.is_documentation()
                && !v4.is_unspecified()
                && !v4.is_multicast()
                && v4 != Ipv4Addr::new(100, 64, 0, 0)
                && !(v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
        }
        IpAddr::V6(v6) => {
            !v6.is_loopback()
                && !v6.is_unspecified()
                && !v6.is_multicast()
                && !v6.is_unique_local()
                && !v6.is_unicast_link_local()
                && v6 != Ipv6Addr::LOCALHOST
        }
    }
}

pub(crate) fn is_public_fetch_url(url: &Url, development_url: Option<&Url>) -> bool {
    if !remote_page(url, development_url) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") {
        return false;
    }
    if let Ok(ip) = host.trim_matches(|c| c == '[' || c == ']').parse::<IpAddr>() {
        return is_public_ip(ip);
    }
    true
}

fn browser_error(err: tauri::Error) -> AppError {
    AppError::State(format!("商品页面操作失败：{err}"))
}

fn hide_commerce_webviews(app: &AppHandle, keep_label: Option<&str>) {
    for (label, webview) in app.webviews() {
        if label.starts_with(TAB_LABEL_PREFIX) && keep_label != Some(label.as_str()) {
            let _ = webview.hide();
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LoadedPage {
    tab_id: String,
    url: String,
    finished: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PageTitleEvent {
    tab_id: String,
    title: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NewTabRequest {
    source_tab_id: String,
    url: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommercePageMeta {
    pub url: String,
    pub title: String,
    pub description: String,
    pub images: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceReviewItem {
    pub id: String,
    pub author: String,
    pub vip_tag: String,
    pub date: String,
    pub sku: String,
    pub rating: String,
    pub content: String,
    pub append_content: String,
    pub merchant_reply: String,
    pub images: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceQaItem {
    pub id: String,
    pub question: String,
    pub answer_count: u32,
    pub answers: Vec<String>,
    pub date: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceFeedbackCollection {
    pub kind: String,
    pub total_hint: Option<u32>,
    pub stopped: bool,
    pub lines: Vec<String>,
    pub reviews: Vec<CommerceReviewItem>,
    pub qa: Vec<CommerceQaItem>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceCollectProgressEvent {
    pub tab_id: String,
    pub kind: String,
    pub collected: usize,
    pub total_hint: Option<u32>,
    pub round: usize,
    pub max_rounds: usize,
    pub done: bool,
    pub stopped: bool,
    pub message: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceDetailCollectResult {
    pub images: Vec<String>,
    pub stopped: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceDetailLongPreview {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub image_count: usize,
    pub scaled: bool,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceSendToCanvasInput {
    pub canvas_id: String,
    pub title: String,
    pub image_urls: Vec<String>,
    pub local_image_paths: Option<Vec<String>>,
    pub stitch_long: Option<bool>,
    pub group_as_gallery: Option<bool>,
    pub prompt_text: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceProductSnapshot {
    pub url: String,
    pub item_id: String,
    pub category: String,
    pub title: String,
    pub price: String,
    pub sales: String,
    pub description: String,
    pub skus: Vec<String>,
    pub sku_images: Vec<String>,
    pub main_images: Vec<String>,
    pub detail_images: Vec<String>,
    pub reviews: Vec<String>,
    pub review_items: Vec<CommerceReviewItem>,
    pub review_total_hint: Option<u32>,
    pub review_total_label: String,
    pub qa: Vec<String>,
    pub qa_items: Vec<CommerceQaItem>,
    pub qa_total_hint: Option<u32>,
    pub videos: Vec<String>,
    pub params: Vec<String>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeedbackKind {
    Reviews,
    Qa,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommerceExportKind {
    Info,
    SkuList,
    Images,
    DetailLong,
    Video,
    Feedback,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceExportInput {
    pub folder_name: String,
    pub kind: CommerceExportKind,
    pub prefix: Option<String>,
    pub urls: Option<Vec<String>>,
    pub text_content: Option<String>,
    pub file_ext: Option<String>,
    pub utf8_bom: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceExportResult {
    pub dir_path: String,
    pub files: Vec<String>,
    pub count: usize,
}

#[tauri::command]
pub async fn commerce_browser_open(
    app: AppHandle,
    tab_id: String,
    url: String,
    bounds: BrowserBounds,
    navigate_if_exists: Option<bool>,
) -> AppResult<()> {
    let label = tab_label(&tab_id)?;
    let development = app.config().build.dev_url.clone();
    let parsed_url = Url::parse(&url)
        .ok()
        .filter(|parsed| remote_page(parsed, development.as_ref()))
        .ok_or_else(|| AppError::Invalid("请输入有效的商品网页地址".into()))?;
    let bounds = bounds.validate()?;

    hide_commerce_webviews(&app, Some(&label));

    if let Some(page) = app.get_webview(&label) {
        page.set_bounds(bounds.rect()).map_err(browser_error)?;
        if navigate_if_exists.unwrap_or(false) && page.url().map_err(browser_error)? != parsed_url {
            page.navigate(parsed_url).map_err(browser_error)?;
        }
        return page.show().map_err(browser_error);
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| AppError::State("无法打开商品工作区".into()))?;
    let profile = profile::directory(&app)?;

    let dev_for_nav = development.clone();
    let dev_for_new_window = development.clone();
    let app_for_new_window = app.clone();
    let tab_for_new_window = tab_id.clone();
    let tab_for_load = tab_id.clone();
    let tab_for_title = tab_id.clone();

    let builder = WebviewBuilder::new(label, WebviewUrl::External(parsed_url))
        .data_directory(profile)
        .initialization_script(NEW_WINDOW_COMPAT_SCRIPT)
        .on_navigation(move |next_url| remote_page(next_url, dev_for_nav.as_ref()))
        .on_new_window(move |target_url, _features| {
            if remote_page(&target_url, dev_for_new_window.as_ref()) {
                let _ = app_for_new_window.emit_to(
                    "main",
                    "commerce-page-new-tab",
                    NewTabRequest {
                        source_tab_id: tab_for_new_window.clone(),
                        url: target_url.to_string(),
                    },
                );
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |page, payload| {
            let _ = page.emit_to(
                "main",
                "commerce-page-url",
                LoadedPage {
                    tab_id: tab_for_load.clone(),
                    url: payload.url().to_string(),
                    finished: matches!(payload.event(), PageLoadEvent::Finished),
                },
            );
        })
        .on_document_title_changed(move |page, title| {
            let clean = title.trim();
            if !clean.is_empty() {
                let _ = page.emit_to(
                    "main",
                    "commerce-page-title",
                    PageTitleEvent {
                        tab_id: tab_for_title.clone(),
                        title: clean.to_string(),
                    },
                );
            }
        });

    let page = window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(browser_error)?;
    #[cfg(windows)]
    profile::install_shortcuts(&page);
    #[cfg(not(windows))]
    let _ = page;
    Ok(())
}

#[tauri::command]
pub fn commerce_browser_bounds(
    app: AppHandle,
    tab_id: Option<String>,
    bounds: Option<BrowserBounds>,
) -> AppResult<()> {
    let Some(bounds) = bounds else {
        hide_commerce_webviews(&app, None);
        return Ok(());
    };
    let Some(tab_id) = tab_id else {
        hide_commerce_webviews(&app, None);
        return Ok(());
    };
    let label = tab_label(&tab_id)?;
    hide_commerce_webviews(&app, Some(&label));
    let Some(page) = app.get_webview(&label) else {
        return Ok(());
    };
    page.set_bounds(bounds.validate()?.rect())
        .map_err(browser_error)?;
    page.show().map_err(browser_error)
}

#[tauri::command]
pub fn commerce_browser_close(app: AppHandle, tab_id: String) -> AppResult<()> {
    let label = tab_label(&tab_id)?;
    if let Some(page) = app.get_webview(&label) {
        page.close().map_err(browser_error)?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Navigation {
    Back,
    Forward,
    Reload,
}

#[tauri::command]
pub fn commerce_browser_navigate(
    app: AppHandle,
    tab_id: String,
    direction: Navigation,
) -> AppResult<()> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("请先打开商品网页".into()))?;
    match direction {
        Navigation::Back => page.eval("history.back()"),
        Navigation::Forward => page.eval("history.forward()"),
        Navigation::Reload => page.reload(),
    }
    .map_err(browser_error)
}

#[tauri::command]
pub fn commerce_browser_zoom(app: AppHandle, tab_id: String, zoom_percent: f64) -> AppResult<()> {
    if !zoom_percent.is_finite() || !(50.0..=200.0).contains(&zoom_percent) {
        return Err(AppError::Invalid("缩放比例需在 50% 至 200% 之间".into()));
    }
    let label = tab_label(&tab_id)?;
    if let Some(page) = app.get_webview(&label) {
        page.set_zoom(zoom_percent / 100.0).map_err(browser_error)?;
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) async fn eval_webview_json(page: tauri::Webview, script: &str) -> AppResult<String> {
    let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
    let js = windows_core::HSTRING::from(script);
    page.with_webview(move |platform| {
        let controller = platform.controller();
        let result = unsafe {
            controller.CoreWebView2().and_then(|core| {
                let handler =
                    webview2_com::ExecuteScriptCompletedHandler::create(Box::new(
                        move |err, res| {
                            let payload = err.map(|()| res).map_err(|e| e.to_string());
                            let _ = tx.send(payload);
                            Ok(())
                        },
                    ));
                core.ExecuteScript(&js, &handler)
            })
        };
        if let Err(err) = result {
            log::warn!("WebView2 ExecuteScript failed: {err}");
        }
    })
    .map_err(browser_error)?;

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::State("提取当前商品页面超时，请稍后重试".into()))?
            .map_err(|err| AppError::State(format!("读取商品页面数据失败：{err}")))
    })
    .await
    .map_err(|err| AppError::State(format!("商品页面提取任务中断：{err}")))?
}

/// 从已打开的商品标签子 Webview 实时提取结构化只读商品快照（商品ID、类目、标题、价格、销量、SKU、SKU图、主图、详情图、评价、问大家、视频）。
#[tauri::command]
pub async fn commerce_browser_snapshot(
    app: AppHandle,
    tab_id: String,
    load_jd_details: Option<bool>,
) -> AppResult<CommerceProductSnapshot> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    #[cfg(windows)]
    {
        let raw_json = eval_webview_json(page.clone(), EXTRACT_PRODUCT_DOM_SCRIPT).await?;
        let mut snapshot = parse_webview_snapshot(&raw_json)?;
        if load_jd_details.unwrap_or(false)
            && snapshot.detail_images.is_empty()
            && !snapshot.item_id.is_empty()
            && eval_webview_json(page.clone(), OPEN_JD_DETAILS_SCRIPT).await? == "true"
        {
            for delay in [350, 650, 1000] {
                async_delay_ms(delay).await;
                let raw = eval_webview_json(page.clone(), EXTRACT_PRODUCT_DOM_SCRIPT).await?;
                let loaded = parse_webview_snapshot(&raw)?;
                if loaded.item_id != snapshot.item_id {
                    break;
                }
                if !loaded.detail_images.is_empty() {
                    snapshot.detail_images = loaded.detail_images;
                    break;
                }
            }
        }
        return Ok(snapshot);
    }

    #[cfg(not(windows))]
    {
        let _ = load_jd_details;
        let current = page.url().map_err(browser_error)?.to_string();
        let meta = commerce_fetch_page_meta(app, current).await?;
        Ok(CommerceProductSnapshot {
            url: meta.url,
            title: meta.title,
            description: meta.description,
            main_images: meta.images,
            ..Default::default()
        })
    }
}

mod feedback;
pub use feedback::*;

mod export;
pub use export::*;

mod metadata;
pub use metadata::*;

#[cfg(test)]
mod tests;
