use super::*;
use reqwest::blocking::Client;
use std::fs;

const DREAMINA: &str =
    "https://lf3-static.bytednsdoc.com/obj/eden-cn/psj_hupthlyk/ljhwZthlaukjlkulzlp";
const AGY: &str = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";
static INSTALL: Mutex<()> = Mutex::new(());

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

#[cfg(windows)]
fn ubuntu(script: &str, args: &[&str], timeout: u64) -> Result<String, String> {
    let mut cmd = Command::new("wsl.exe");
    cmd.args(["-d", "Ubuntu", "--exec", "sh", "-ec", script, "sh"])
        .args(args);
    checked(cmd, timeout)
}

fn metadata_path() -> Result<PathBuf, String> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(|p| PathBuf::from(p).join(".dreamina_cli/version.json"))
        .ok_or("无法定位即梦用户目录".into())
}

pub(super) fn display_version(kind: Transport, backend: Backend, raw: String) -> String {
    if kind == Transport::Codex {
        return raw.strip_prefix("codex-cli ").unwrap_or(&raw).to_owned();
    }
    if kind != Transport::Dreamina || stable(&raw).is_ok() {
        return raw;
    }
    // Older Dreamina binaries report a commit hash. The official installer records the release separately.
    let data = match backend {
        Backend::Native => metadata_path()
            .ok()
            .and_then(|p| fs::read_to_string(p).ok()),
        #[cfg(windows)]
        Backend::Wsl => ubuntu(r#"cat "$HOME/.dreamina_cli/version.json""#, &[], 8).ok(),
    };
    data.and_then(|s| version_field(&s).ok()).unwrap_or(raw)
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
        Transport::Dreamina => Ok(format!("{DREAMINA}/version.json")),
        _ => Err("请选择可更新的 CLI".into()),
    }
}

fn fetch(url: &str, seconds: u64, limit: u64) -> Result<Vec<u8>, String> {
    let response = Client::builder()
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

fn inspect(kind: Transport) -> Result<(Backend, Update, Vec<u8>), String> {
    if matches!(kind, Transport::Http | Transport::Flow) {
        return Err("请选择可更新的 CLI".into());
    }
    let (backend, raw) = detect(kind)?;
    let current = display_version(kind, backend, raw);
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
        data,
    ))
}

#[tauri::command]
pub async fn check_cli_update(transport: Transport) -> Result<Update, String> {
    tauri::async_runtime::spawn_blocking(move || inspect(transport).map(|(_, info, _)| info))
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
        let (backend, info, data) = inspect(transport)?;
        if !info.available {
            return Ok(());
        }
        if info.latest != expected.latest
            || info.current != expected.current
            || info.environment != expected.environment
        {
            return Err("版本或安装环境已变化，请重新检查更新".into());
        }
        if transport == Transport::Dreamina {
            install_dreamina(backend, &data)?;
        } else {
            let mut cmd = command(transport, backend);
            cmd.arg("update");
            checked(cmd, 300)?;
        }
        let installed = display_version(transport, backend, version(transport, backend)?);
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

fn install_dreamina(backend: Backend, manifest: &[u8]) -> Result<(), String> {
    let platform = platform(backend)?;
    let ext = if platform.starts_with("windows") {
        ".exe"
    } else {
        ""
    };
    let url = format!("{DREAMINA}/dreamina_cli_beta/dreamina_cli_{platform}{ext}");
    let bytes = fetch(&url, 180, 128 * OUTPUT_LIMIT)?;
    if !bytes.starts_with(if ext.is_empty() {
        b"\x7fELF".as_slice()
    } else {
        b"MZ".as_slice()
    }) && !platform.starts_with("darwin")
    {
        return Err("即梦更新文件格式错误".into());
    }
    let dir = RunDirectory::create()?;
    let binary = dir.0.join(format!("dreamina{ext}"));
    let metadata = dir.0.join("version.json");
    fs::write(&binary, bytes)
        .and_then(|_| fs::write(&metadata, manifest))
        .map_err(|e| e.to_string())?;
    match backend {
        #[cfg(windows)]
        Backend::Wsl => {
            ubuntu(
                WSL_INSTALL,
                &[
                    &process_path(backend, &binary)?,
                    &process_path(backend, &metadata)?,
                ],
                45,
            )?;
            Ok(())
        }
        Backend::Native => install_native(&binary, &metadata),
    }
}

#[cfg(windows)]
const WSL_INSTALL: &str = r#"
export PATH="$HOME/.local/bin:$HOME/bin:$PATH"
target=$(command -v dreamina)
test -f "$target" && test ! -L "$target" || exit 1
meta="$HOME/.dreamina_cli"
mkdir -p "$meta"
tmp=$(mktemp -d "$(dirname "$target")/.dreamina.XXXXXXXX")
trap 'rm -f "$tmp/new" "$tmp/old" "$tmp/version.json"; rmdir "$tmp"' EXIT
cp "$1" "$tmp/new"
chmod 755 "$tmp/new"
"$tmp/new" --version >/dev/null
cp "$2" "$tmp/version.json"
ln "$target" "$tmp/old"
mv -f "$tmp/new" "$target"
if ! "$target" --version >/dev/null || ! mv -f "$tmp/version.json" "$meta/version.json"; then
    mv -f "$tmp/old" "$target"
    exit 1
fi
"#;

fn install_native(binary: &Path, metadata: &Path) -> Result<(), String> {
    let target = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute())
        .map(|p| p.join(binary.file_name().unwrap()))
        .find(|p| p.is_file())
        .ok_or("未找到即梦安装位置")?;
    if target.is_symlink() {
        return Err("请通过原安装渠道更新即梦链接".into());
    }
    replace_native(&target, &metadata_path()?, binary, metadata, |staged| {
        let mut cmd = Command::new(staged);
        cmd.arg("--version");
        checked(cmd, 15).map(|_| ())
    })
}

fn replace_native(
    target: &Path,
    meta: &Path,
    binary: &Path,
    metadata: &Path,
    verify: impl Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let id = uuid::Uuid::new_v4();
    let staged = target.with_file_name(format!("dreamina-{id}{}", std::env::consts::EXE_SUFFIX));
    let backup = target.with_extension(format!("{id}.bak"));
    let pending = meta.with_extension(format!("{id}.tmp"));
    let io = |e: std::io::Error| format!("写入即梦更新失败：{e}");
    let mut keep_backup = false;
    let result = (|| {
        fs::create_dir_all(meta.parent().unwrap()).map_err(io)?;
        fs::copy(metadata, &pending).map_err(io)?;
        fs::copy(binary, &staged).map_err(io)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&staged, fs::Permissions::from_mode(0o755)).map_err(io)?;
        }
        verify(&staged)?;
        fs::copy(target, &backup).map_err(io)?;
        fs::rename(&staged, target).map_err(io)?;
        if let Err(e) = fs::rename(&pending, meta) {
            fs::rename(&backup, target).map_err(|_| {
                keep_backup = true;
                format!("请从 {} 恢复即梦", backup.display())
            })?;
            return Err(io(e));
        }
        Ok(())
    })();
    let _ = fs::remove_file(staged);
    let _ = fs::remove_file(pending);
    if !keep_backup {
        let _ = fs::remove_file(backup);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_install_preserves_login_and_rolls_back() {
        let dir = RunDirectory::create().unwrap();
        let file = |name: &str| dir.0.join(name);
        let target = file("dreamina.exe");
        let meta = file("version.json");
        fs::write(&target, "old").unwrap();
        fs::write(&meta, "1").unwrap();
        fs::write(file("login"), "session").unwrap();
        fs::write(file("new"), "new").unwrap();
        fs::write(file("release"), "2").unwrap();
        let apply = |path: &Path| {
            replace_native(&target, path, &file("new"), &file("release"), |p| {
                assert_eq!(fs::read(p).unwrap(), b"new");
                Ok(())
            })
        };
        fs::create_dir(file("blocked")).unwrap();
        assert!(apply(&file("blocked")).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"old");
        apply(&meta).unwrap();
        assert_eq!(fs::read(target).unwrap(), b"new");
        assert_eq!(fs::read(meta).unwrap(), b"2");
        assert_eq!(fs::read(file("login")).unwrap(), b"session");
    }
    #[test]
    fn compares_stable_versions() {
        assert!(stable("1.5.30").unwrap() > stable("1.5.9").unwrap());
        assert_eq!(
            display_version(
                Transport::Codex,
                Backend::Native,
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
        for t in [Transport::Flow, Transport::Http] {
            assert!(inspect(t).is_err())
        }
    }
    #[test]
    #[ignore = "requires local CLI installations and internet"]
    fn live_versions() {
        for t in [
            Transport::Dreamina,
            Transport::Codex,
            Transport::Antigravity,
        ] {
            println!("{t:?} {:?}", inspect(t).unwrap().1);
        }
    }
}
