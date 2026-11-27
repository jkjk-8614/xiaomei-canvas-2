use serde::{Deserialize, Serialize};
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};

use crate::error::{AppError, AppResult};

const LABEL: &str = "commerce-page";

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

fn remote_page(url: &Url, development_url: Option<&Url>) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && !matches!(
            url.domain(),
            Some("tauri.localhost" | "asset.localhost" | "ipc.localhost")
        )
        && development_url.is_none_or(|development| url.origin() != development.origin())
}

fn browser_error(err: tauri::Error) -> AppError {
    AppError::State(format!("商品页面操作失败：{err}"))
}

#[derive(Clone, Serialize)]
struct LoadedPage {
    url: String,
}

#[tauri::command]
pub async fn commerce_browser_open(
    app: AppHandle,
    url: String,
    bounds: BrowserBounds,
) -> AppResult<()> {
    let development = app.config().build.dev_url.clone();
    let url = Url::parse(&url)
        .ok()
        .filter(|url| remote_page(url, development.as_ref()))
        .ok_or_else(|| AppError::Invalid("请输入有效的商品网页地址".into()))?;
    let bounds = bounds.validate()?;
    if let Some(page) = app.get_webview(LABEL) {
        page.set_bounds(bounds.rect()).map_err(browser_error)?;
        if page.url().map_err(browser_error)? != url {
            page.navigate(url).map_err(browser_error)?;
        }
        return page.show().map_err(browser_error);
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| AppError::State("无法打开商品工作区".into()))?;
    let profile = app
        .path()
        .app_local_data_dir()
        .map_err(browser_error)?
        .join("commerce-profile");
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .data_directory(profile)
        .on_navigation(move |url| remote_page(url, development.as_ref()))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_page_load(|page, payload| {
            let _ = page.emit_to(
                "main",
                "commerce-page-url",
                LoadedPage {
                    url: payload.url().to_string(),
                },
            );
        });
    window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(browser_error)?;
    Ok(())
}

#[tauri::command]
pub fn commerce_browser_bounds(app: AppHandle, bounds: Option<BrowserBounds>) -> AppResult<()> {
    let Some(page) = app.get_webview(LABEL) else {
        return Ok(());
    };
    if let Some(bounds) = bounds {
        page.set_bounds(bounds.validate()?.rect())
            .map_err(browser_error)?;
        page.show().map_err(browser_error)
    } else {
        page.hide().map_err(browser_error)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Navigation {
    Back,
    Forward,
    Reload,
}

#[tauri::command]
pub fn commerce_browser_navigate(app: AppHandle, direction: Navigation) -> AppResult<()> {
    let page = app
        .get_webview(LABEL)
        .ok_or_else(|| AppError::Invalid("请先打开商品网页".into()))?;
    match direction {
        Navigation::Back => page.eval("history.back()"),
        Navigation::Forward => page.eval("history.forward()"),
        Navigation::Reload => page.reload(),
    }
    .map_err(browser_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_rejects_application_origins_and_credential_urls() {
        let development = Url::parse("http://localhost:1420/").unwrap();
        for input in [
            "file:///C:/test.html",
            "https://tauri.localhost/",
            "http://localhost:1420/",
            "https://user:pass@example.test",
        ] {
            assert!(!remote_page(
                &Url::parse(input).unwrap(),
                Some(&development)
            ));
        }
        assert!(remote_page(
            &Url::parse("http://localhost:1421/").unwrap(),
            Some(&development)
        ));
        assert!(remote_page(
            &Url::parse("https://example.test/").unwrap(),
            Some(&development)
        ));
    }
}
