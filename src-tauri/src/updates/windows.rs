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
    utils::{config::BundleType, platform::bundle_type},
    Manager,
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
    mut report: impl FnMut(Option<(u8, u64)>),
) -> AppResult<Vec<u8>> {
    use reqwest::{header, StatusCode};

    let mut installer = Vec::new();
    installer
        .try_reserve_exact(asset.size as usize)
        .map_err(|_| AppError::State("可用内存不足，无法下载更新。".into()))?;
    let mut last_percent = 0;
    for attempt in 0..=3 {
        if attempt > 0 {
            report(None);
            let delay = Duration::from_secs(1 << (attempt - 1));
            tauri::async_runtime::spawn_blocking(move || std::thread::sleep(delay))
                .await
                .map_err(|_| download_failed())?;
        }
        let offset = installer.len() as u64;
        let mut request = client
            .get(&asset.download_url)
            .header(header::ACCEPT_ENCODING, "identity")
            .timeout(Duration::from_secs(10 * 60));
        if offset > 0 {
            request = request.header(header::RANGE, format!("bytes={offset}-"));
        }
        let Ok(mut response) = request.send().await else {
            continue;
        };
        match response.status() {
            StatusCode::OK => {
                // A proxy may ignore Range and return the entire installer.
                installer.clear();
                last_percent = 0;
            }
            StatusCode::PARTIAL_CONTENT if offset > 0 => {
                let expected = format!("bytes {offset}-{}/{}", asset.size - 1, asset.size);
                if response
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    != Some(expected.as_str())
                {
                    return Err(invalid_installer());
                }
            }
            StatusCode::RANGE_NOT_SATISFIABLE if offset > 0 => {
                installer.clear();
                continue;
            }
            StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS => continue,
            status if status.is_server_error() => continue,
            _ => return Err(download_failed()),
        }
        let remaining = asset.size - installer.len() as u64;
        if response
            .content_length()
            .is_some_and(|size| size > remaining)
        {
            return Err(invalid_installer());
        }
        if attempt > 0 {
            report(Some((last_percent, installer.len() as u64)));
        }
        let mut last_report = std::time::Instant::now();
        while let Ok(Some(chunk)) = response.chunk().await {
            if installer.len() as u64 + chunk.len() as u64 > asset.size {
                return Err(invalid_installer());
            }
            installer.extend_from_slice(&chunk);
            let percent = (100 * installer.len() as u64 / asset.size).min(99) as u8;
            if percent != last_percent || last_report.elapsed() >= Duration::from_millis(200) {
                report(Some((percent, installer.len() as u64)));
                last_report = std::time::Instant::now();
                last_percent = percent;
            }
        }
        if installer.len() as u64 == asset.size {
            verify_installer(asset, &installer)?;
            return Ok(installer);
        }
    }
    Err(download_failed())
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
    progress: Channel<Option<(u8, u64)>>,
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

    let _ = progress.send(Some((0, 0)));
    let bytes = download(client, asset, |sample| {
        let _ = progress.send(sample);
    })
    .await?;
    let folder = package_cache(app, &release.version)?;
    let _ = progress.send(Some((100, asset.size)));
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

    fn interrupted_transfer(second_response: &'static str) -> AppResult<Vec<u8>> {
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut release = release_for(b"MZtest");
        release.releases[0].download_url = format!("http://{}", server.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            for (index, response) in ["200 OK\r\nContent-Length: 6\r\n\r\nMZ", second_response]
                .iter()
                .enumerate()
            {
                let (mut socket, _) = server.accept().unwrap();
                let headers: Vec<_> = BufReader::new(&socket)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|s| !s.is_empty())
                    .collect();
                if index == 1 {
                    assert!(headers
                        .iter()
                        .any(|line| line.eq_ignore_ascii_case("Range: bytes=2-")));
                }
                write!(socket, "HTTP/1.1 {response}").unwrap();
            }
        });
        let mut events = Vec::new();
        let result = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            download(&client, &release.releases[0], |v| events.push(v)).await
        });
        worker.join().unwrap();
        assert!(events.starts_with(&[Some((33, 2)), None]));
        if result.is_ok() {
            assert_eq!(events.last(), Some(&Some((99, 6))));
        }
        result
    }

    #[test]
    fn resumes_interrupted_download() {
        let bytes = interrupted_transfer(
            "206 Partial Content\r\nContent-Range: bytes 2-5/6\r\nContent-Length: 4\r\n\r\ntest",
        )
        .unwrap();
        assert_eq!(bytes, b"MZtest");
    }

    #[test]
    fn resets_buffer_when_range_is_ignored() {
        let bytes = interrupted_transfer("200 OK\r\nContent-Length: 6\r\n\r\nMZtest").unwrap();
        assert_eq!(bytes, b"MZtest");
    }

    #[test]
    fn rejects_wrong_resume_offset() {
        assert!(interrupted_transfer(
            "206 Partial Content\r\nContent-Range: bytes 1-4/6\r\nContent-Length: 4\r\n\r\ntest"
        )
        .is_err());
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
