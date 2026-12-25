use std::{ffi::OsStr, time::Duration};

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, PackageInfo, Window};

use crate::{
    canvas_nodes::open_with_default_app,
    error::{AppError, AppResult},
};

const RELEASE_PAGE: &str = "https://github.com/jkjk-8614/xiaomei-canvas-2/releases/latest";
const MANIFEST_URL: &str =
    "https://github.com/jkjk-8614/xiaomei-canvas-2/releases/latest/download/update.json";
const MAX_MANIFEST_BYTES: usize = 128 * 1024;
static UPDATE_CHECK: Mutex<()> = Mutex::const_new(());

#[cfg(all(windows, target_arch = "x86_64"))]
mod windows;

#[cfg(all(windows, target_arch = "x86_64"))]
pub(crate) use windows::cleanup_installed_package;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseManifest {
    schema_version: u32,
    version: String,
    display_version: String,
    channel: String,
    #[cfg(all(windows, target_arch = "x86_64"))]
    #[serde(default)]
    releases: Vec<windows::InstallerAsset>,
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

fn unreachable() -> AppError {
    AppError::Invalid("暂时无法连接 GitHub，请检查网络或系统代理后重试。".into())
}

fn update_client() -> AppResult<reqwest::Client> {
    crate::network::asynchronous()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            match attempt.url().host_str() {
                Some(
                    "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com",
                ) if attempt.previous().len() < 6 && attempt.url().scheme() == "https" => {
                    attempt.follow()
                }
                _ => attempt.error("unexpected release redirect"),
            }
        }))
        .build()
        .map_err(|_| unreachable())
}

async fn retry_delay(attempt: u32) -> AppResult<()> {
    let delay = Duration::from_secs(1 << (attempt - 1));
    tauri::async_runtime::spawn_blocking(move || std::thread::sleep(delay))
        .await
        .map_err(|_| unreachable())
}

async fn fetch_release(
    url: &str,
    make_client: impl Fn() -> AppResult<reqwest::Client>,
    mut reconnect: impl FnMut(),
) -> AppResult<(reqwest::Client, ReleaseManifest)> {
    use reqwest::StatusCode;
    // Re-read proxy settings on retries. Reuse the working route for the installer.
    'attempt: for attempt in 0..=3 {
        if attempt > 0 {
            reconnect();
            retry_delay(attempt).await?;
        }
        let client = make_client()?;
        let mut response = match client
            .get(url)
            .timeout(Duration::from_secs(45))
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) if error.is_redirect() || error.is_builder() => return Err(unreachable()),
            Err(_) => continue,
        };
        let status = response.status();
        if !status.is_success() {
            let transient = status.is_server_error()
                || matches!(
                    status,
                    StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
                );
            if transient
                && attempt < 3
                && !response
                    .headers()
                    .contains_key(reqwest::header::RETRY_AFTER)
            {
                continue;
            }
            if status == StatusCode::PROXY_AUTHENTICATION_REQUIRED {
                return Err(AppError::Invalid(
                    "系统代理要求身份验证，请检查代理设置。".into(),
                ));
            }
            return Err(AppError::Invalid(format!(
                "GitHub 更新源暂时不可用（HTTP {}）。请稍后重试。",
                status.as_u16()
            )));
        }
        let mut body = Vec::new();
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) if body.len() + chunk.len() <= MAX_MANIFEST_BYTES => {
                    body.extend_from_slice(&chunk)
                }
                Ok(Some(_)) => return Err(invalid_manifest()),
                Ok(None) => break,
                Err(_) => continue 'attempt,
            }
        }
        let release = serde_json::from_slice(&body).map_err(|_| invalid_manifest())?;
        return Ok((client, release));
    }
    Err(AppError::Invalid(
        "连接 GitHub 更新源失败，已重试 3 次。请检查网络或系统代理后再试。".into(),
    ))
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    // 内嵌浏览器会给主窗口添加子视图，更新弹窗只需宿主窗口。
    window: Window,
    progress: Channel<Option<(u8, u64)>>,
) -> AppResult<UpdateCheck> {
    let _check = UPDATE_CHECK
        .try_lock()
        .map_err(|_| AppError::State("正在检查或安装更新。".into()))?;
    let (client, release) = fetch_release(MANIFEST_URL, update_client, || {
        let _ = progress.send(None);
    })
    .await?;
    let result = compare_release(app.package_info(), &release)?;
    #[cfg(all(windows, target_arch = "x86_64"))]
    if result.update_available && windows::is_installed() {
        windows::offer_install(&app, &window, &client, &release, &result, progress).await?;
        return Ok(result);
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    let _ = (client, progress);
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

    // Use the Common Controls v6 manifest from scripts/webview-probe.ps1.
    #[cfg(all(windows, webview_probe))]
    #[test]
    #[ignore = "requires a Windows desktop and a dedicated WebView2 event loop"]
    fn update_with_child_webview() {
        use tauri::{
            ipc::{CallbackFn, InvokeResponse},
            webview::InvokeRequest,
            LogicalPosition, LogicalSize, WebviewBuilder, WebviewUrl, WebviewWindowBuilder,
        };

        let mut ctx = tauri::generate_context!();
        ctx.config_mut().app.windows.clear();
        ctx.config_mut().build.dev_url = None;
        ctx.config_mut().identifier =
            format!("com.xiaomei.updatetest.{}", uuid::Uuid::new_v4().simple());
        let app = tauri::Builder::default()
            .any_thread()
            .invoke_handler(tauri::generate_handler![check_app_update])
            .build(ctx)
            .unwrap();
        let handle = app.handle().clone();
        let worker = std::thread::spawn(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let blank = WebviewUrl::External("about:blank".parse().unwrap());
                let main = WebviewWindowBuilder::new(&handle, "main", blank.clone())
                    .visible(false)
                    .build()
                    .unwrap();
                let window = main.as_ref().window();
                window
                    .add_child(
                        WebviewBuilder::new("child", blank),
                        LogicalPosition::new(0, 0),
                        LogicalSize::new(100, 100),
                    )
                    .unwrap();
                assert_eq!(window.webviews().len(), 2);
                // Hold the lock so successful argument extraction stops before network access.
                let _guard = UPDATE_CHECK.try_lock().unwrap();
                let (tx, rx) = std::sync::mpsc::channel();
                main.on_message(
                    InvokeRequest {
                        cmd: "check_app_update".into(),
                        callback: CallbackFn(1),
                        error: CallbackFn(2),
                        url: "http://tauri.localhost/".parse().unwrap(),
                        body: serde_json::json!({"progress": "__CHANNEL__:3"}).into(),
                        headers: Default::default(),
                        invoke_key: handle.invoke_key().into(),
                    },
                    Box::new(move |_, _, response, _, _| tx.send(response).unwrap()),
                );
                match rx.recv_timeout(Duration::from_secs(10)).unwrap() {
                    InvokeResponse::Err(error) => assert_eq!(
                        error.0,
                        AppError::State("正在检查或安装更新。".into()).to_string()
                    ),
                    _ => panic!("expected the update lock to reject a concurrent check"),
                }
            }));
            handle.exit(0);
            result.unwrap();
        });
        app.run_return(|_, _| {});
        worker.join().unwrap();
    }

    fn simulated_check(responses: &[&'static str]) -> (AppResult<ReleaseManifest>, usize) {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let replies = responses.to_vec();
        let worker = std::thread::spawn(move || {
            for reply in replies {
                let (mut socket, _) = listener.accept().unwrap();
                for line in BufReader::new(&socket).lines() {
                    if line.unwrap().is_empty() {
                        break;
                    }
                }
                socket.write_all(reply.as_bytes()).unwrap();
            }
        });
        let mut retries = 0;
        let result = tauri::async_runtime::block_on(fetch_release(
            &url,
            || Ok(reqwest::Client::builder().no_proxy().build().unwrap()),
            || retries += 1,
        ));
        worker.join().unwrap();
        (result.map(|(_, release)| release), retries)
    }

    #[test]
    fn retries_unavailable_and_interrupted_manifest() {
        let (result, retries) = simulated_check(&[
            "HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 88\r\n\r\n{",
            "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"schemaVersion\":2,\"version\":\"2.0.14\",\"displayVersion\":\"2.14\",\"channel\":\"stable\"}",
        ]);
        assert_eq!(retries, 2);
        assert_eq!(result.unwrap().version, "2.0.14");
    }

    #[test]
    fn stops_after_three_retries() {
        let (result, retries) =
            simulated_check(&["HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"; 4]);
        assert_eq!(retries, 3);
        assert!(result.err().unwrap().to_string().contains("502"));
    }

    #[test]
    fn permanent_errors_and_server_backoff_do_not_retry() {
        for reply in [
            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n",
            "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 60\r\nContent-Length: 0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}",
        ] {
            let (result, retries) = simulated_check(&[reply]);
            assert!(result.is_err());
            assert_eq!(retries, 0);
        }
    }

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
        let release = serde_json::from_str(
            r#"{"schemaVersion":2,"version":"2.02","displayVersion":"2.02","channel":"stable"}"#,
        )
        .unwrap();
        assert!(compare_release(&package("2.0.1"), &release).is_err());
    }

    #[test]
    #[ignore = "reaches the public GitHub update manifest"]
    fn live_manifest_detects_a_newer_release_from_v2_01() {
        let release = tauri::async_runtime::block_on(async {
            fetch_release(MANIFEST_URL, update_client, || {})
                .await
                .map(|(_, release)| release)
        })
        .unwrap();
        assert!(
            compare_release(&package("2.0.1"), &release)
                .unwrap()
                .update_available
        );
    }
}
