use std::path::PathBuf;

use crate::browser::profile_data::{BrowsingData, ProfileAction};
use tauri::{AppHandle, Manager, Webview};

use crate::error::{AppError, AppResult};

pub(super) fn directory(app: &AppHandle) -> AppResult<PathBuf> {
    crate::browser::profile(app, "commerce-profile")
}

#[tauri::command]
pub(crate) async fn commerce_browser_profile(
    webview: Webview,
    action: ProfileAction,
    data: Option<BrowsingData>,
) -> AppResult<bool> {
    if webview.label() != "main" {
        return Err(AppError::Invalid("请在商品分析台管理浏览数据".into()));
    }
    #[cfg(windows)]
    {
        let app = webview.app_handle();
        let existing = app
            .webviews()
            .into_iter()
            .find_map(|(label, page)| label.starts_with(super::TAB_LABEL_PREFIX).then_some(page));
        crate::browser::profile_data::manage(
            app,
            existing,
            directory(app)?,
            "commerce-profile-settings",
            action,
            data,
        )
        .await
    }
    #[cfg(not(windows))]
    {
        let _ = (
            action,
            data.map(|data| (data.history, data.site_data, data.cache)),
        );
        Err(AppError::State("此功能需要 Windows WebView2".into()))
    }
}

#[cfg(windows)]
pub(super) use windows::install_shortcuts;

#[cfg(windows)]
mod windows {
    use super::*;
    use tauri::Emitter;
    use webview2_com::{AcceleratorKeyPressedEventHandler, Microsoft::Web::WebView2::Win32::*};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VK_CONTROL, VK_DELETE, VK_F11, VK_MENU, VK_SHIFT, VK_T,
    };

    pub(in crate::commerce::commerce_browser) fn install_shortcuts(page: &Webview) {
        let app = page.app_handle().clone();
        if let Err(error) = page.with_webview(move |platform| {
            let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                let mut key = 0;
                let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
                unsafe {
                    args.KeyEventKind(&mut kind)?;
                    if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                        || GetKeyState(VK_MENU.into()) < 0
                    {
                        return Ok(());
                    }
                    args.VirtualKey(&mut key)?;
                    let ctrl = GetKeyState(VK_CONTROL.into()) < 0;
                    let shift = GetKeyState(VK_SHIFT.into()) < 0;
                    let action = match (key, ctrl, shift) {
                        (key, true, false) if key == u32::from(VK_T) => "new_tab",
                        (key, true, true) if key == u32::from(VK_DELETE) => "clear_data",
                        (key, false, false) if key == u32::from(VK_F11) => "fullscreen",
                        _ => return Ok(()),
                    };
                    args.SetHandled(true)?;
                    args.PhysicalKeyStatus(&mut status)?;
                    if !status.WasKeyDown.as_bool() {
                        let target = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            if action != "fullscreen" {
                                if let Some(main) = target.get_webview("main") {
                                    let _ = main.set_focus();
                                }
                            }
                            let _ = target.emit_to("main", "commerce-browser-shortcut", action);
                        });
                    }
                }
                Ok(())
            }));
            let mut token = 0;
            if let Err(error) = unsafe {
                platform
                    .controller()
                    .add_AcceleratorKeyPressed(&handler, &mut token)
            } {
                log::warn!("商品网页快捷键注册失败：{error}");
            }
        }) {
            log::warn!("商品网页快捷键注册失败：{error}");
        }
    }
}
