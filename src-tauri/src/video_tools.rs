use crate::error::{AppError, AppResult};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Cursor, Read},
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock},
    time::Duration,
};

const URL: &str = "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip";
const MIRROR: &str =
    "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip";
const SHA256: &str = "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd";
const BINARIES: [&str; 2] = ["ffmpeg.exe", "ffprobe.exe"];
static DIRECTORY: OnceLock<PathBuf> = OnceLock::new();
static INSTALL: Mutex<()> = Mutex::new(());

pub fn init(local: PathBuf) {
    DIRECTORY.get_or_init(|| local.join("video-tools").join("ffmpeg-9.1"));
}

pub fn command(name: &str) -> Command {
    if let Some(dir) = DIRECTORY.get() {
        let path = dir.join(format!("{name}.exe"));
        if matches!(name, "ffmpeg" | "ffprobe") && path.is_file() {
            return Command::new(path);
        }
    }
    Command::new(name)
}

fn invalid(message: &str) -> AppError {
    AppError::Invalid(message.into())
}

fn ready(dir: &Path) -> bool {
    BINARIES.iter().all(|name| {
        let mut cmd = Command::new(dir.join(name));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.arg("-version")
            .output()
            .is_ok_and(|out| out.status.success())
    })
}

fn unpack(bytes: &[u8], stage: &Path) -> AppResult<()> {
    if format!("{:x}", Sha256::digest(bytes)) != SHA256 {
        return Err(invalid("下载包校验失败，请重新安装"));
    }
    let mut archive =
        zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid("无法读取 FFmpeg 安装包"))?;
    for name in BINARIES {
        let mut entry = archive
            .by_name(&format!("ffmpeg-9.1-essentials_build/bin/{name}"))
            .map_err(|_| invalid("安装包缺少视频工具"))?;
        io::copy(&mut entry, &mut fs::File::create_new(stage.join(name))?)?;
    }
    Ok(())
}

fn rename(from: &Path, to: &Path) -> io::Result<()> {
    // Windows may briefly keep handles open while scanning new executables.
    for _ in 0..20 {
        match fs::rename(from, to) {
            Err(e)
                if e.kind() == io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(32) =>
            {
                std::thread::sleep(Duration::from_millis(150))
            }
            result => return result,
        }
    }
    fs::rename(from, to)
}

fn download(progress: impl Fn(u8)) -> AppResult<Vec<u8>> {
    fetch_package(MIRROR, &progress).or_else(|_| {
        progress(0);
        fetch_package(URL, &progress)
    })
}

fn fetch_package(url: &str, progress: &impl Fn(u8)) -> AppResult<Vec<u8>> {
    const SIZE: usize = 119_467_219;
    let mut response = crate::network::blocking()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(if url == MIRROR { 180 } else { 1800 }))
        .build()
        .and_then(|client| client.get(url).send())
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|e| invalid(&format!("FFmpeg 下载失败，请检查网络后重试（{e}）")))?;
    let mut bytes = Vec::with_capacity(SIZE);
    let mut buffer = [0; 65536];
    let mut last = 0;
    loop {
        let n = response.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        if bytes.len() + n > SIZE {
            return Err(invalid("下载包大小异常"));
        }
        bytes.extend_from_slice(&buffer[..n]);
        let percent = (bytes.len() * 100 / SIZE) as u8;
        if last != percent {
            progress(percent);
            last = percent;
        }
    }
    if bytes.len() != SIZE {
        return Err(invalid("下载中断，请重试"));
    }
    Ok(bytes)
}

fn install(dir: &Path, fetch: impl FnOnce() -> AppResult<Vec<u8>>) -> AppResult<()> {
    let _guard = INSTALL.lock().map_err(|_| invalid("请重启后重试安装"))?;
    if ready(dir) {
        return Ok(());
    }
    let bytes = fetch()?;
    let id = uuid::Uuid::new_v4();
    let stage = dir.with_extension(format!("tmp-{id}"));
    fs::create_dir_all(&stage)?;
    let result = unpack(&bytes, &stage).and_then(|()| {
        let old = dir.with_extension(format!("old-{id}"));
        let replace = dir.exists();
        if replace {
            rename(dir, &old)?;
        }
        if let Err(err) = rename(&stage, dir) {
            if replace {
                rename(&old, dir)?;
            }
            return Err(err.into());
        }
        if !ready(dir) {
            rename(dir, &stage)?;
            if replace {
                rename(&old, dir)?;
            }
            return Err(invalid(
                "FFmpeg 或 FFprobe 启动失败，请检查系统兼容性和安全软件设置",
            ));
        }
        if replace {
            for name in BINARIES {
                let _ = fs::remove_file(old.join(name));
            }
            let _ = fs::remove_dir(old);
        }
        Ok(())
    });
    if result.is_err() {
        let _ = fs::remove_dir_all(stage);
    }
    result
}

#[tauri::command]
pub async fn install_video_tools(progress: tauri::ipc::Channel<u8>) -> AppResult<()> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err(invalid("一键安装仅支持 Windows x64，请使用官方下载页"));
    }
    let dir = DIRECTORY
        .get()
        .ok_or_else(|| invalid("安装目录尚未初始化"))?;
    crate::canvas_nodes::worker(move || {
        install(dir, || {
            download(|percent| {
                let _ = progress.send(percent);
            })
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_untrusted_package() {
        assert!(
            unpack(b"bad", Path::new("."))
                .unwrap_err()
                .to_string()
                .contains("校验失败")
        );
    }

    #[test]
    #[ignore = "downloads Windows FFmpeg into a temporary directory"]
    fn install_and_verify() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        install(&dir, || match std::env::var_os("XIAOMEI_TEST_FFMPEG_ZIP") {
            Some(file) => Ok(fs::read(file)?),
            None => download(|_| {}),
        })
        .unwrap();
        assert!(ready(&dir));
        install(&dir, || panic!("unexpected second download")).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }
}
