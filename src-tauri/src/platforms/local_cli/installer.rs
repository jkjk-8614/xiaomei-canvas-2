use super::*;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;

struct Package {
    folder: &'static str,
    exe: &'static str,
    url: &'static str,
    sha256: &'static str,
}

fn package(kind: Transport) -> Result<Package, String> {
    match kind {
        Transport::DreaminaCanvas => Ok(Package {
            folder: "dreamina",
            exe: "dreamina-canvas.exe",
            url: "https://jimeng.jianying.com/canvas-cli/install/1_6_0_625649026/dreamina-canvas_windows_amd64.exe",
            sha256: "19D6C6CD2EF850F04208E72F898F985ED06338EA788BF86BAD58FFC793B58816",
        }),
        Transport::DoubaoCli => Ok(Package {
            folder: "doubao",
            exe: "doubao.exe",
            url: "https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao_cli/2.41.1/doubao-cli-2.41.1-win-x64-signed.zip",
            sha256: "DBF4681FFD4EC730D30F5932C6283805623A78985BFCE2668A84634D9BD12935",
        }),
        Transport::Codex => Ok(Package {
            folder: "codex",
            exe: "bin/codex.exe",
            url: "https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-win32-x64.tgz",
            sha256: "A268036769577A16341C3ADFA83671AD659D18E955F8293EF803EF8ADA7774ED",
        }),
        Transport::Antigravity => Ok(Package {
            folder: "antigravity",
            exe: "agy.exe",
            url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.2-5702762789470208/windows-x64/cli_windows_x64.exe",
            sha256: "3F01A04DFF7563F0D88090016DE55A3EFCBC30FCE91B129B0E74565474EB1054",
        }),
        _ => Err("请选择本机 CLI".into()),
    }
}

fn root() -> Result<PathBuf, String> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .map(|p| p.join("XiaomeiCanvas/cli"))
        .ok_or_else(|| "无法定位本机应用目录".into())
}

pub(crate) fn installed(kind: Transport) -> Option<PathBuf> {
    let p = package(kind).ok()?;
    let file = root().ok()?.join(p.folder).join(p.exe);
    file.is_file().then_some(file)
}

fn save_verified(mut input: impl Read, path: &Path, expected: &str) -> Result<(), String> {
    let mut file = fs::File::create_new(path).map_err(|e| format!("无法创建安装文件：{e}"))?;
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    let mut total = 0;
    loop {
        let n = input
            .read(&mut buffer)
            .map_err(|e| format!("下载中断：{e}"))?;
        if n == 0 {
            break;
        }
        total += n;
        if total > 512 * 1024 * 1024 {
            return Err("安装包大小异常".into());
        }
        hash.update(&buffer[..n]);
        file.write_all(&buffer[..n])
            .map_err(|e| format!("写入安装包失败：{e}"))?;
    }
    if format!("{:X}", hash.finalize()) != expected {
        return Err("安装包校验失败，请重新下载".into());
    }
    Ok(())
}

fn stage(kind: Transport, p: &Package, dir: &Path, input: impl Read) -> Result<(), String> {
    let archive = dir.join("download");
    let exe = dir.join(p.exe);
    let strip = match kind {
        Transport::DoubaoCli => Some("1"),
        Transport::Codex => Some("3"),
        _ => None,
    };
    if let Some(count) = strip {
        save_verified(input, &archive, p.sha256)?;
        let system = std::env::var_os("SystemRoot").ok_or("无法定位 Windows 系统目录")?;
        let mut tar = Command::new(PathBuf::from(system).join("System32/tar.exe"));
        tar.current_dir(dir)
            .args(["-xf", "download", "--strip-components", count]);
        checked(tar, 180).map_err(|e| format!("解压失败，请检查系统 tar 和磁盘空间：{e}"))?;
        fs::remove_file(archive).map_err(|e| e.to_string())?;
    } else {
        save_verified(input, &exe, p.sha256)?;
    }
    let mut probe = Command::new(exe);
    if kind == Transport::DreaminaCanvas {
        probe.args(["--format", "json", "--non-interactive", "version"]);
    } else {
        probe.arg("--version");
    }
    checked(probe, 30).map_err(|e| format!("无法运行下载的 CLI：{e}"))?;
    Ok(())
}

fn install(kind: Transport) -> Result<(), String> {
    let p = package(kind)?;
    let _guard = updates::INSTALL
        .try_lock()
        .map_err(|_| "已有 CLI 正在安装或更新，请稍后重试")?;
    if detect(kind).is_ok() {
        return Ok(());
    }
    let base = root()?;
    let target = base.join(p.folder);
    if target.exists() {
        return Err(format!("已有安装目录，请检查后重试：{}", target.display()));
    }
    let response = crate::network::blocking()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(900))
        .build()
        .and_then(|client| client.get(p.url).send())
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("官方下载失败，请检查网络后重试：{e}"))?;
    let dir = base.join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&base)
        .and_then(|_| fs::create_dir(&dir))
        .map_err(|e| e.to_string())?;
    let result = stage(kind, &p, &dir, response)
        .and_then(|_| fs::rename(&dir, &target).map_err(|e| format!("安装失败：{e}")));
    if result.is_err() {
        let _ = fs::remove_dir_all(&dir);
    }
    result
}

#[tauri::command]
pub async fn install_local_cli(transport: Transport) -> Result<(), String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("一键安装仅支持 Windows x64，请查看安装与更新说明".into());
    }
    tauri::async_runtime::spawn_blocking(move || install(transport))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_web_and_invalid_downloads() {
        for kind in [Transport::Http, Transport::Flow, Transport::Doubao] {
            assert!(package(kind).is_err());
        }
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        assert!(save_verified(
            &b"bad"[..],
            &path,
            package(Transport::Codex).unwrap().sha256
        )
        .unwrap_err()
        .contains("校验"));
        fs::remove_file(path).unwrap();
    }

    #[test]
    #[ignore = "requires official packages in XM_CLI_FIXTURES"]
    fn verify_windows_packages() {
        let fixtures = PathBuf::from(std::env::var_os("XM_CLI_FIXTURES").unwrap());
        for (kind, name) in [
            (Transport::DreaminaCanvas, "jm.exe"),
            (Transport::Codex, "gpt.tgz"),
            (Transport::DoubaoCli, "db.zip"),
            (Transport::Antigravity, "agy.exe"),
        ] {
            let dir = fixtures.join(uuid::Uuid::new_v4().to_string());
            fs::create_dir(&dir).unwrap();
            let result = stage(
                kind,
                &package(kind).unwrap(),
                &dir,
                fs::File::open(fixtures.join(name)).unwrap(),
            );
            fs::remove_dir_all(dir).unwrap();
            println!("{kind:?}: {result:?}");
            result.unwrap();
        }
    }
}
