use std::path::PathBuf;

use serde::Deserialize;
use tauri::{AppHandle, Manager, Webview};

use super::browser_error;
use crate::error::{AppError, AppResult};

pub(super) fn directory(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(browser_error)?
        .join("commerce-profile"))
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProfileAction {
    PasswordStatus,
    PasswordEnable,
    PasswordDisable,
    ClearPasswords,
    ClearData,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrowsingData {
    history: bool,
    site_data: bool,
    cache: bool,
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
        windows::manage(webview.app_handle(), action, data).await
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
    use std::sync::mpsc;
    use std::time::Duration;

    use tauri::webview::WebviewBuilder;
    use tauri::{Emitter, LogicalPosition, LogicalSize, Url, WebviewUrl};
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{AcceleratorKeyPressedEventHandler, ClearBrowsingDataCompletedHandler};
    use windows_core::{BOOL, Interface};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VK_CONTROL, VK_DELETE, VK_F11, VK_MENU, VK_SHIFT, VK_T,
    };

    use super::*;
    use crate::commerce_browser::TAB_LABEL_PREFIX;

    pub(super) async fn manage(
        app: &AppHandle,
        action: ProfileAction,
        data: Option<BrowsingData>,
    ) -> AppResult<bool> {
        let existing = app
            .webviews()
            .into_iter()
            .find_map(|(label, page)| label.starts_with(TAB_LABEL_PREFIX).then_some(page));
        let temporary = existing.is_none();
        let page = match existing {
            Some(page) => page,
            None => {
                let window = app
                    .get_window("main")
                    .ok_or_else(|| AppError::State("无法打开内置浏览器设置".into()))?;
                let blank = Url::parse("about:blank").expect("valid internal URL");
                let builder =
                    WebviewBuilder::new("commerce-profile-settings", WebviewUrl::External(blank))
                        .data_directory(directory(app)?)
                        .focused(false);
                window
                    .add_child(
                        builder,
                        LogicalPosition::new(-2, -2),
                        LogicalSize::new(1, 1),
                    )
                    .map_err(browser_error)?
            }
        };

        let result = profile_action(&page, action, data).await;
        if temporary {
            let _ = page.close();
        }
        result
    }

    async fn profile_action(
        page: &Webview,
        action: ProfileAction,
        data: Option<BrowsingData>,
    ) -> AppResult<bool> {
        let (sender, receiver) = mpsc::channel();
        page.with_webview(move |platform| {
            let complete = sender.clone();
            let result = (|| -> windows_core::Result<Option<bool>> {
                // The controller and its profile must be used on the WebView2 UI thread.
                unsafe {
                    let core = platform.controller().CoreWebView2()?;
                    let profile = core.cast::<ICoreWebView2_13>()?.Profile()?;
                    match action {
                        ProfileAction::PasswordStatus
                        | ProfileAction::PasswordEnable
                        | ProfileAction::PasswordDisable => {
                            let profile = profile.cast::<ICoreWebView2Profile6>()?;
                            match action {
                                ProfileAction::PasswordEnable => {
                                    profile.SetIsPasswordAutosaveEnabled(true)?
                                }
                                ProfileAction::PasswordDisable => {
                                    profile.SetIsPasswordAutosaveEnabled(false)?
                                }
                                _ => {}
                            }
                            let mut enabled = BOOL::default();
                            profile.IsPasswordAutosaveEnabled(&mut enabled)?;
                            Ok(Some(enabled.as_bool()))
                        }
                        ProfileAction::ClearPasswords | ProfileAction::ClearData => {
                            let kinds = match action {
                                ProfileAction::ClearPasswords => {
                                    COREWEBVIEW2_BROWSING_DATA_KINDS_PASSWORD_AUTOSAVE
                                }
                                _ => match data {
                                    Some(data) => data_kinds(data),
                                    None => COREWEBVIEW2_BROWSING_DATA_KINDS::default(),
                                },
                            };
                            if kinds.0 == 0 {
                                return Ok(Some(false));
                            }
                            let handler = ClearBrowsingDataCompletedHandler::create(Box::new(
                                move |result| {
                                    let _ = complete.send(result.map(|()| true));
                                    Ok(())
                                },
                            ));
                            profile
                                .cast::<ICoreWebView2Profile2>()?
                                .ClearBrowsingData(kinds, &handler)?;
                            Ok(None)
                        }
                    }
                }
            })();
            match result {
                Ok(Some(value)) => {
                    let _ = sender.send(Ok(value));
                }
                Err(error) => {
                    let _ = sender.send(Err(error));
                }
                Ok(None) => {}
            }
        })
        .map_err(browser_error)?;

        tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv_timeout(Duration::from_secs(20))
                .map_err(|_| AppError::State("等待内置浏览器响应超时，请重试".into()))?
                .map_err(|err| AppError::State(format!("内置浏览器数据操作失败：{err}")))
        })
        .await
        .map_err(|err| AppError::State(format!("内置浏览器数据操作中断：{err}")))?
    }

    fn data_kinds(data: BrowsingData) -> COREWEBVIEW2_BROWSING_DATA_KINDS {
        let mut kinds = COREWEBVIEW2_BROWSING_DATA_KINDS::default();
        if data.history {
            kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_BROWSING_HISTORY;
        }
        if data.site_data {
            kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_SITE;
        }
        if data.cache {
            kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE;
        }
        kinds
    }

    pub(in crate::commerce_browser) fn install_shortcuts(page: &Webview) {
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
