//! Shared WebView2 operations. The caller owns the profile and selects the exact window.
use serde::Deserialize;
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
    pub(crate) history: bool,
    pub(crate) site_data: bool,
    pub(crate) cache: bool,
}

#[cfg(windows)]
pub(crate) use windows::manage;

#[cfg(windows)]
mod windows {
    use super::*;
    use crate::error::{AppError, AppResult};
    use std::{path::PathBuf, sync::mpsc, time::Duration};
    use tauri::{
        AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl,
        webview::WebviewBuilder,
    };
    use webview2_com::{ClearBrowsingDataCompletedHandler, Microsoft::Web::WebView2::Win32::*};
    use windows_core::{BOOL, Interface};
    pub(crate) async fn manage(
        app: &AppHandle,
        existing: Option<Webview>,
        profile: PathBuf,
        label: &str,
        action: ProfileAction,
        data: Option<BrowsingData>,
    ) -> AppResult<bool> {
        let temporary = existing.is_none();
        let page = match existing {
            Some(page) => page,
            None => {
                let window = app
                    .get_window("main")
                    .ok_or_else(|| AppError::State("无法打开内置浏览器设置".into()))?;
                let blank = Url::parse("about:blank").expect("valid internal URL");
                let builder = WebviewBuilder::new(label, WebviewUrl::External(blank))
                    .data_directory(profile)
                    .focused(false);
                window
                    .add_child(
                        builder,
                        LogicalPosition::new(-2, -2),
                        LogicalSize::new(1, 1),
                    )
                    .map_err(|_| AppError::State("无法访问内置浏览器设置".into()))?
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
        .map_err(|_| AppError::State("无法访问内置浏览器设置".into()))?;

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
}
