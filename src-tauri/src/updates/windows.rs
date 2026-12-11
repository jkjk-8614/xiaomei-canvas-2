use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
};

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tauri::{
    Manager,
    utils::{config::BundleType, platform::bundle_type},
};

use super::*;

const UPDATE_DOWNLOADS: &str = "https://github.com/jkjk-8614/xiaomei-canvas-2/releases/download";
const MAX_INSTALLER_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct InstallerAsset {
    platform: String,
    arch: String,
    artifact: String,
    version: String,
    file_name: String,
    download_url: String,
    size: u64,
    sha256: String,
}

pub(super) fn is_installed() -> bool {
    bundle_type() == Some(BundleType::Nsis)
}

fn select_installer(release: &ReleaseManifest) -> AppResult<&InstallerAsset> {
    let display = &release.display_version;
    if !display
        .bytes()
        .all(|byte| byte.is_ascii_digit() || byte == b'.')
    {
        return Err(invalid_manifest());
    }
    let mut installers = release.releases.iter().filter(|asset| {
        asset.platform == "win32" && asset.arch == "x64" && asset.artifact == "nsis"
    });
    let asset = installers.next().ok_or_else(invalid_manifest)?;
    let file_name = format!("xiaomei-canvas-v{display}-Windows-x64.exe");
    let expected_url = format!("{UPDATE_DOWNLOADS}/v{display}/{file_name}");
    if installers.next().is_some()
        || asset.version != release.version
        || asset.file_name != file_name
        || asset.download_url != expected_url
        || !(1..=MAX_INSTALLER_BYTES).contains(&asset.size)
        || asset.sha256.len() != 64
        || !asset.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(invalid_manifest());
    }
    Ok(asset)
}

fn invalid_installer() -> AppError {
    AppError::Invalid("下载的安装包未通过校验，请重新检查更新。".into())
}

fn download_failed() -> AppError {
    AppError::Invalid("安装包下载中断，请检查网络或系统代理后重试。".into())
}

async fn download(
    client: &reqwest::Client,
    asset: &InstallerAsset,
    mut report: impl FnMut(u8),
) -> AppResult<Vec<u8>> {
    let mut response = client
        .get(&asset.download_url)
        .timeout(Duration::from_secs(10 * 60))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| download_failed())?;
    if response
        .content_length()
        .is_some_and(|size| size != asset.size)
    {
        return Err(invalid_installer());
    }

    let mut installer = Vec::new();
    installer
        .try_reserve_exact(asset.size as usize)
        .map_err(|_| AppError::State("可用内存不足，无法下载更新。".into()))?;
    let mut last_percent = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| download_failed())? {
        if installer.len() as u64 + chunk.len() as u64 > asset.size {
            return Err(invalid_installer());
        }
        installer.extend_from_slice(&chunk);
        let percent = (100 * installer.len() as u64 / asset.size).min(99) as u8;
        if percent != last_percent {
            report(percent);
            last_percent = percent;
        }
    }
    verify_installer(asset, &installer)?;
    Ok(installer)
}

fn verify_installer(asset: &InstallerAsset, bytes: &[u8]) -> AppResult<()> {
    if bytes.len() as u64 != asset.size
        || !bytes.starts_with(b"MZ")
        || !format!("{:x}", Sha256::digest(bytes)).eq_ignore_ascii_case(&asset.sha256)
    {
        return Err(invalid_installer());
    }
    Ok(())
}

fn package_cache(app: &AppHandle, version: &str) -> AppResult<PathBuf> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("app-updates").join(version))
        .map_err(|_| AppError::Invalid("无法访问应用更新缓存。".into()))
}

fn launch_installer(cache: &Path, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(cache)?;
    let path = cache.join(format!("installer-{}.exe", uuid::Uuid::new_v4()));
    let mut installer = File::options().write(true).create_new(true).open(&path)?;
    let write_result = installer.write_all(bytes);
    drop(installer);
    let result = write_result.and_then(|()| {
        Command::new(&path)
            .args(["/P", "/UPDATE", "/R"])
            .current_dir(cache)
            .spawn()
            .map(|_| ())
    });
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

pub(super) async fn offer_install(
    app: &AppHandle,
    window: &WebviewWindow,
    client: &reqwest::Client,
    release: &ReleaseManifest,
    result: &UpdateCheck,
    progress: Channel<u8>,
) -> AppResult<()> {
    let asset = select_installer(release)?;
    let install = "下载并安装";
    let choice = AsyncMessageDialog::new()
        .set_parent(window)
        .set_title("发现新版本")
        .set_description(format!(
            "当前版本 {}，可更新到 v{}。确认后会下载并安装更新，再自动重新打开小美画布。请先保存工作。",
            result.current_version, release.display_version
        ))
        .set_buttons(MessageButtons::OkCancelCustom(
            install.into(),
            "稍后".into(),
        ))
        .show()
        .await;
    if !matches!(choice, MessageDialogResult::Ok)
        && !matches!(choice, MessageDialogResult::Custom(label) if label == install)
    {
        return Ok(());
    }

    let _ = progress.send(0);
    let bytes = download(client, asset, |percent| {
        let _ = progress.send(percent);
    })
    .await?;
    let folder = package_cache(app, &release.version)?;
    let _ = progress.send(100);
    tauri::async_runtime::spawn_blocking(move || launch_installer(&folder, &bytes))
        .await
        .map_err(|error| AppError::Invalid(format!("无法启动安装更新：{error}")))?
        .map_err(|error| AppError::Invalid(format!("无法启动安装更新：{error}")))?;
    app.exit(0);
    Ok(())
}

pub(crate) fn cleanup_installed_package(app: &AppHandle) {
    let Ok(cache) = package_cache(app, &app.package_info().version.to_string()) else {
        return;
    };
    if !is_installed() || !cache.is_dir() {
        return;
    }
    tauri::async_runtime::spawn_blocking(move || {
        // The installer can still have the executable open when it starts the new app.
        for _ in 0..10 {
            match fs::remove_dir_all(&cache) {
                Ok(()) => return,
                Err(error) if error.kind() == io::ErrorKind::NotFound => return,
                Err(_) => std::thread::sleep(Duration::from_millis(500)),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release_for(bytes: &[u8]) -> ReleaseManifest {
        serde_json::from_value(serde_json::json!({
            "schemaVersion": 2,
            "channel": "stable",
            "version": "2.0.4",
            "displayVersion": "2.04",
            "releases": [{
                "platform": "win32",
                "arch": "x64",
                "artifact": "nsis",
                "version": "2.0.4",
                "fileName": "xiaomei-canvas-v2.04-Windows-x64.exe",
                "downloadUrl": "https://github.com/jkjk-8614/xiaomei-canvas-2/releases/download/v2.04/xiaomei-canvas-v2.04-Windows-x64.exe",
                "size": bytes.len(),
                "sha256": format!("{:x}", Sha256::digest(bytes))
            }]
        }))
        .unwrap()
    }

    #[test]
    fn selects_only_the_expected_windows_release_asset() {
        let mut release = release_for(b"MZtest");
        assert!(select_installer(&release).is_ok());
        release.releases[0].arch = "arm64".into();
        assert!(select_installer(&release).is_err());
        release.releases[0].arch = "x64".into();
        release.releases[0].download_url = "https://example.com/update.exe".into();
        assert!(select_installer(&release).is_err());
    }

    #[test]
    fn rejects_corrupted_truncated_and_non_executable_downloads() {
        let release = release_for(b"MZtest");
        let asset = select_installer(&release).unwrap();
        assert!(verify_installer(asset, b"MZtest").is_ok());
        assert!(verify_installer(asset, b"MZbad!").is_err());
        assert!(verify_installer(asset, b"MZ").is_err());
        let release = release_for(b"not an exe");
        let asset = select_installer(&release).unwrap();
        assert!(verify_installer(asset, b"not an exe").is_err());
    }

    #[test]
    #[ignore = "downloads and checks the public release but does not run it"]
    fn live_download_passes_size_and_hash_validation() {
        tauri::async_runtime::block_on(async {
            let client = update_client().unwrap();
            let release = fetch_release(&client).await.unwrap();
            let installer = select_installer(&release).unwrap();
            let bytes = download(&client, installer, |_| {}).await.unwrap();
            assert_eq!(bytes.len() as u64, installer.size);
        });
    }
}
