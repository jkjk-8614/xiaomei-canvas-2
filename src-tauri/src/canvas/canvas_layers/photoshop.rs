use super::*;

pub(super) struct PsdSelection {
    pub(super) size: [u32; 2],
    pub(super) original: Option<PathBuf>,
    pub(super) layers: Vec<(String, String, bool)>,
}

fn select_psd_layers(
    state: &AppState,
    source: &LayerSource,
    job_id: &str,
    selected: &[usize],
) -> AppResult<PsdSelection> {
    let job = {
        let conn = lock(state)?;
        read_job(&conn, source, job_id)?.ok_or_else(|| AppError::NotFound("分层记录".into()))?
    };
    if job.status.active() {
        return Err(invalid("请等待当前图层处理结束"));
    }
    let size = job.size.ok_or_else(|| invalid("没有可导出的图层"))?;
    let original = directory(state, &job.id).join("source.png");
    let layers: Vec<_> = job
        .layers
        .into_iter()
        .enumerate()
        .filter_map(|(index, layer)| {
            if !selected.contains(&index) {
                return None;
            }
            Some((layer.name, layer.path?, layer.hidden))
        })
        .collect();
    if layers.is_empty() {
        return Err(invalid("请至少选择一个已生成图层"));
    }
    Ok(PsdSelection {
        size,
        original: (!job.settings.material_id).then_some(original),
        layers,
    })
}

pub(super) fn save_layer_psd(selection: PsdSelection, path: &Path) -> AppResult<()> {
    let ordered: Vec<_> = selection
        .layers
        .iter()
        .map(|(name, path, hidden)| (name.as_str(), Path::new(path), *hidden))
        .collect();
    let bytes = write_layered_psd(selection.size, selection.original.as_deref(), &ordered)?;
    let partial = path.with_file_name(format!(".{}.psd.part", uuid::Uuid::new_v4()));
    let saved = fs::write(&partial, bytes).and_then(|()| fs::rename(&partial, path));
    if saved.is_err() {
        let _ = fs::remove_file(partial);
    }
    saved?;
    Ok(())
}

#[tauri::command]
pub async fn export_canvas_layer_psd(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
    selected: Vec<usize>,
) -> AppResult<bool> {
    let selection = select_psd_layers(&state, &source, &job_id, &selected)?;
    let stem = Path::new(&source.source_path)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("图片");
    let Some(destination) = rfd::AsyncFileDialog::new()
        .set_file_name(format!("{stem} - AI 分层.psd"))
        .add_filter("Photoshop PSD", &["psd"])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let mut path = destination.path().to_path_buf();
    if path.extension().is_none() {
        path.set_extension("psd");
    }
    worker(move || {
        save_layer_psd(selection, &path)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub async fn open_canvas_layer_photoshop(
    state: State<'_, AppState>,
    source: LayerSource,
    job_id: String,
    selected: Vec<usize>,
) -> AppResult<()> {
    let selection = select_psd_layers(&state, &source, &job_id, &selected)?;
    let path = directory(&state, &job_id).join(format!("AI 分层-{}.psd", uuid::Uuid::new_v4()));
    worker(move || {
        save_layer_psd(selection, &path)?;
        if let Err(error) = launch_photoshop(&path) {
            let _ = fs::remove_file(path);
            return Err(error);
        }
        Ok(())
    })
    .await
}

#[cfg(windows)]
fn registered_photoshop() -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr};
    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{
            RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ,
            RRF_RT_REG_SZ,
        },
    };

    let key: Vec<u16> = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe"
        .encode_utf16()
        .chain([0])
        .collect();
    let mut buffer = vec![0u16; 32_768];
    [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
        .into_iter()
        .find_map(|hive| {
            let mut bytes = (buffer.len() * size_of::<u16>()) as u32;
            let status = unsafe {
                RegGetValueW(
                    hive,
                    key.as_ptr(),
                    ptr::null(),
                    RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
                    ptr::null_mut(),
                    buffer.as_mut_ptr().cast(),
                    &mut bytes,
                )
            };
            if status != ERROR_SUCCESS {
                return None;
            }
            let end = buffer.iter().position(|&code| code == 0)?;
            let program = PathBuf::from(OsString::from_wide(&buffer[..end]));
            (program.is_absolute()
                && program.is_file()
                && program.file_name()?.eq_ignore_ascii_case("Photoshop.exe"))
            .then_some(program)
        })
}

#[cfg(windows)]
fn standard_photoshop() -> Option<PathBuf> {
    let installations = std::env::var_os("ProgramFiles")
        .and_then(|root| fs::read_dir(PathBuf::from(root).join("Adobe")).ok());
    let mut programs = installations
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("Adobe Photoshop")
        })
        .map(|entry| entry.path().join("Photoshop.exe"))
        .filter(|program| program.is_file())
        .collect::<Vec<_>>();
    programs.sort();
    programs.pop()
}

#[cfg(windows)]
pub(super) fn launch_photoshop(path: &Path) -> AppResult<()> {
    let program = registered_photoshop()
        .or_else(standard_photoshop)
        .ok_or_else(|| invalid("未找到 Photoshop，请先下载 PSD，再在 Photoshop 中打开。"))?;
    std::process::Command::new(program)
        .arg(path)
        .spawn()
        .map_err(|error| invalid(format!("无法打开 Photoshop：{error}")))?;
    Ok(())
}

#[cfg(target_os = "macos")]
pub(super) fn launch_photoshop(path: &Path) -> AppResult<()> {
    let status = std::process::Command::new("open")
        .args(["-b", "com.adobe.Photoshop"])
        .arg(path)
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(invalid(
            "未找到 Photoshop，请先下载 PSD，再在 Photoshop 中打开。",
        ))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn launch_photoshop(_path: &Path) -> AppResult<()> {
    Err(invalid("当前系统无法直接打开 Photoshop，请先下载 PSD。"))
}
