use std::{ffi::OsStr, time::Duration};

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, PackageInfo, WebviewWindow};

use crate::{
    canvas_nodes::open_with_default_app,
    error::{AppError, AppResult},
};

const RELEASE_PAGE: &str = "https://github.com/jkjk-8614/xiaomei-canvas-2/releases/latest";
const MANIFEST_URL: &str =
    "https://github.com/jkjk-8614/xiaomei-canvas-2/releases/latest/download/update.json";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseManifest {
    schema_version: u32,
    version: String,
    display_version: String,
    channel: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    current_version: String,
    update_available: bool,
}

fn invalid_manifest() -> AppError {
    AppError::Invalid("GitHub 更新清单格式有误，请稍后重试。".into())
}

fn compare_release(package: &PackageInfo, release: &ReleaseManifest) -> AppResult<UpdateCheck> {
    if release.schema_version != 2
        || release.channel != "stable"
        || release.display_version.is_empty()
    {
        return Err(invalid_manifest());
    }
    let installed = &package.version;
    let published = release.version.parse().map_err(|_| invalid_manifest())?;
    let current_version = if installed.minor == 0 && installed.pre.is_empty() {
        format!("v{}.{:02}", installed.major, installed.patch)
    } else {
        format!("v{installed}")
    };
    Ok(UpdateCheck {
        current_version,
        update_available: installed.cmp_precedence(&published).is_lt(),
    })
}

async fn fetch_release() -> AppResult<ReleaseManifest> {
    let unreachable =
        || AppError::Invalid("暂时无法连接 GitHub，请检查网络或系统代理后重试。".into());
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(7))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| unreachable())?;
    let response = client
        .get(MANIFEST_URL)
        .send()
        .await
        .map_err(|_| unreachable())?
        .error_for_status()
        .map_err(|error| {
            let status = error.status().map_or(String::new(), |status| {
                format!("（HTTP {}）", status.as_u16())
            });
            AppError::Invalid(format!("GitHub 更新源暂时不可用{status}。请稍后重试。"))
        })?;
    let body = response.bytes().await.map_err(|_| unreachable())?;
    serde_json::from_slice(&body).map_err(|_| invalid_manifest())
}

#[tauri::command]
pub async fn check_app_update(app: AppHandle, window: WebviewWindow) -> AppResult<UpdateCheck> {
    let release = fetch_release().await?;
    let result = compare_release(app.package_info(), &release)?;
    if result.update_available {
        let open = "打开下载页";
        let choice = AsyncMessageDialog::new()
            .set_parent(&window)
            .set_title("发现新版本")
            .set_description(format!(
                "当前版本 {}，GitHub 上可下载 v{}。确认后打开下载页。",
                result.current_version, release.display_version
            ))
            .set_buttons(MessageButtons::OkCancelCustom(open.into(), "稍后".into()))
            .show()
            .await;
        if matches!(choice, MessageDialogResult::Ok)
            || matches!(choice, MessageDialogResult::Custom(label) if label == open)
        {
            open_with_default_app(OsStr::new(RELEASE_PAGE)).map_err(|_| {
                AppError::Invalid("无法打开默认浏览器，请前往 GitHub Releases 下载。".into())
            })?;
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn package(version: &str) -> PackageInfo {
        PackageInfo {
            name: "小美画布".into(),
            version: version.parse().unwrap(),
            authors: "",
            description: "",
            crate_name: "app",
        }
    }

    #[test]
    fn check_uses_internal_version_and_displays_the_installed_release_name() {
        let release: ReleaseManifest = serde_json::from_str(
            r#"{"schemaVersion":2,"version":"2.0.2","displayVersion":"2.02","channel":"stable"}"#,
        )
        .unwrap();
        let older = compare_release(&package("2.0.1"), &release).unwrap();
        assert_eq!(older.current_version, "v2.01");
        assert!(older.update_available);
        assert!(
            !compare_release(&package("2.0.2"), &release)
                .unwrap()
                .update_available
        );
        assert!(
            !compare_release(&package("2.0.10"), &release)
                .unwrap()
                .update_available
        );
    }

    #[test]
    fn invalid_versions_report_an_error() {
        let release = ReleaseManifest {
            schema_version: 2,
            version: "2.02".into(),
            display_version: "2.02".into(),
            channel: "stable".into(),
        };
        assert!(compare_release(&package("2.0.1"), &release).is_err());
    }

    #[test]
    #[ignore = "reaches the public GitHub update manifest"]
    fn live_manifest_detects_a_newer_release_from_v2_01() {
        let release = tauri::async_runtime::block_on(fetch_release()).unwrap();
        assert!(
            compare_release(&package("2.0.1"), &release)
                .unwrap()
                .update_available
        );
    }
}
