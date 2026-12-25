use crate::error::{AppError, AppResult};
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Rect, Url, WebviewUrl};

const LABEL: &str = "comfy-editor";

fn local_editor(url: &str) -> AppResult<Url> {
    Url::parse(url)
        .ok()
        .filter(|u| {
            matches!(u.scheme(), "http" | "https")
                && matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
                && u.username().is_empty()
                && u.password().is_none()
        })
        .ok_or_else(|| AppError::Invalid("请使用本机 ComfyUI 地址".into()))
}

fn editor_error(error: tauri::Error) -> AppError {
    AppError::State(format!("无法显示 ComfyUI 编辑器：{error}"))
}

// ComfyUI rejects cross-site iframe requests. A child webview has its own
// top-level navigation and stays inside the main window.
#[tauri::command]
pub async fn display_comfy_editor(
    app: AppHandle,
    url: String,
    bounds: Option<[f64; 4]>,
) -> AppResult<()> {
    let existing = app.get_webview(LABEL);
    let Some([x, y, width, height]) = bounds else {
        if let Some(page) = existing {
            page.hide().map_err(editor_error)?;
        }
        return Ok(());
    };
    let target = local_editor(&url)?;
    if [x, y, width, height]
        .iter()
        .any(|v| !(0.0..=20000.0).contains(v))
        || width < 1.0
        || height < 1.0
    {
        return Err(AppError::Invalid("编辑器显示区域无效".into()));
    }
    let position = PhysicalPosition::new(x.round() as i32, y.round() as i32);
    let size = PhysicalSize::new(width.round() as u32, height.round() as u32);
    if let Some(page) = existing {
        let current = page.url().map_err(editor_error)?;
        if current.origin() == target.origin() && current.path() == target.path() {
            page.set_bounds(Rect {
                position: position.into(),
                size: size.into(),
            })
            .map_err(editor_error)?;
            return page.show().map_err(editor_error);
        }
        page.close().map_err(editor_error)?;
    }
    let window = app
        .get_window("main")
        .ok_or_else(|| AppError::State("未找到主窗口".into()))?;
    let origin = target.origin();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(target))
        .on_navigation(move |next| next.origin() == origin)
        .on_new_window(|_, _| NewWindowResponse::Deny);
    window
        .add_child(builder, position, size)
        .map_err(editor_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_only_accepts_loopback_http() {
        for url in [
            "http://127.0.0.1:8188",
            "http://localhost:8000",
            "http://[::1]:8188",
        ] {
            assert!(local_editor(url).is_ok());
        }
        for url in [
            "file:///C:/",
            "http://tauri.localhost",
            "http://localhost.example.org",
            "https://localhost@other.test",
        ] {
            assert!(local_editor(url).is_err());
        }
    }
}
