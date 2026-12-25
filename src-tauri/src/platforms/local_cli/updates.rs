use super::*;

const AGY: &str = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";
pub(super) static INSTALL: Mutex<()> = Mutex::new(());

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    current: String,
    latest: String,
    environment: &'static str,
    available: bool,
}

fn stable(value: &str) -> Result<[u32; 3], String> {
    let invalid = || {
        format!(
            "无法比较版本 {}，请查看官方更新说明",
            value.chars().take(48).collect::<String>()
        )
    };
    let mut parts = value.trim_start_matches('v').split('.');
    let mut next = || {
        parts
            .next()
            .and_then(|s| s.parse().ok())
            .ok_or_else(invalid)
    };
    let result = [next()?, next()?, next()?];
    if parts.next().is_some() {
        return Err(invalid());
    }
    Ok(result)
}

fn version_field(data: &str) -> Result<String, String> {
    let value: Value = serde_json::from_str(data).map_err(|_| "版本信息格式错误")?;
    let v = value["version"].as_str().ok_or("未找到发布版本")?;
    stable(v)?;
    Ok(v.to_owned())
}

pub(super) fn display_version(kind: Transport, raw: String) -> String {
    if kind == Transport::Codex {
        return raw.strip_prefix("codex-cli ").unwrap_or(&raw).to_owned();
    }
    raw
}

fn platform(backend: Backend) -> Result<String, String> {
    let os = match backend {
        Backend::Native => match std::env::consts::OS {
            "macos" => "darwin",
            os => os,
        },
        #[cfg(windows)]
        Backend::Wsl => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "amd64",
        "aarch64" => "arm64",
        _ => return Err("不支持此处理器".into()),
    };
    Ok(format!("{os}_{arch}"))
}

fn source(kind: Transport, backend: Backend) -> Result<String, String> {
    match kind {
        Transport::Codex => Ok("https://registry.npmjs.org/@openai/codex/latest".into()),
        Transport::Antigravity => Ok(format!("{AGY}/{}.json", platform(backend)?)),
        _ => Err("请选择可更新的 CLI".into()),
    }
}

fn fetch(url: &str, seconds: u64, limit: u64) -> Result<Vec<u8>, String> {
    let response = crate::network::blocking()
        .https_only(true)
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(seconds))
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| {
            format!(
                "连接官方更新服务失败，请稍后重试（{}）",
                e.status()
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| "网络错误".into())
            )
        })?;
    let size = response.content_length();
    let mut data = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|_| "下载更新失败")?;
    if data.is_empty() || data.len() as u64 > limit || size.is_some_and(|n| n != data.len() as u64)
    {
        return Err("更新文件大小异常".into());
    }
    Ok(data)
}

fn inspect(kind: Transport) -> Result<(Backend, Update), String> {
    if !matches!(kind, Transport::Codex | Transport::Antigravity) {
        return Err("请选择可更新的 CLI".into());
    }
    let (backend, raw) = detect(kind)?;
    let current = display_version(kind, raw);
    let data = fetch(&source(kind, backend)?, 18, OUTPUT_LIMIT)?;
    let latest = version_field(std::str::from_utf8(&data).map_err(|_| "版本信息编码错误")?)?;
    let available = stable(&latest)? > stable(&current)?;
    let environment = match backend {
        Backend::Native => "本机",
        #[cfg(windows)]
        Backend::Wsl => "Ubuntu WSL",
    };
    Ok((
        backend,
        Update {
            current,
            latest,
            available,
            environment,
        },
    ))
}

#[tauri::command]
pub async fn check_cli_update(transport: Transport) -> Result<Update, String> {
    tauri::async_runtime::spawn_blocking(move || inspect(transport).map(|(_, info)| info))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_cli_update(
    transport: Transport,
    expected: UpdateTarget,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = INSTALL
            .try_lock()
            .map_err(|_| "正在更新其他 CLI，请稍后重试")?;
        let (backend, info) = inspect(transport)?;
        if !info.available {
            return Ok(());
        }
        if info.latest != expected.latest
            || info.current != expected.current
            || info.environment != expected.environment
        {
            return Err("版本或安装环境已变化，请重新检查更新".into());
        }
        let mut cmd = command(transport, backend);
        cmd.arg("update");
        checked(cmd, 300)?;
        let installed = display_version(transport, version(transport, backend)?);
        if stable(&installed)? < stable(&info.latest)? {
            return Err(
                "更新后版本未变化，请关闭正在运行的 CLI 后重试，或查看安装与更新说明".into(),
            );
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
pub struct UpdateTarget {
    current: String,
    latest: String,
    environment: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_stable_versions() {
        assert!(stable("1.5.30").unwrap() > stable("1.5.9").unwrap());
        assert_eq!(
            display_version(
                Transport::Codex,
                "codex-cli 0.177.3".into()
            ),
            "0.177.3"
        );
        for bad in ["1.0", "ec1b9fa-dirty", "1.2.3-beta", "1.2.3.4"] {
            assert!(stable(bad).is_err())
        }
        assert!(version_field("{}").is_err());
        assert!(version_field(r#"{"version":"1.2.3"}"#).is_ok());
    }
    #[test]
    fn rejects_non_cli() {
        for t in [Transport::Flow, Transport::Http, Transport::DreaminaCanvas] {
            assert!(inspect(t).is_err())
        }
    }
    #[test]
    #[ignore = "requires local CLI installations and internet"]
    fn live_versions() {
        for t in [
            Transport::Codex,
            Transport::Antigravity,
        ] {
            println!("{t:?} {:?}", inspect(t).unwrap().1);
        }
    }
}
