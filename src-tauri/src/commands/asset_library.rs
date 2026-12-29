use super::*;

#[tauri::command]
pub async fn read_image_data_url(path: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::Engine;
        let bytes = std::fs::read(&path)?;
        let mime = match std::path::Path::new(&path)
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref()
        {
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            Some("gif") => "image/gif",
            _ => "image/png",
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{mime};base64,{encoded}"))
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn register_canvas_original(
    registry: State<'_, Arc<assets::PreviewRegistry>>,
    path: String,
) -> AppResult<String> {
    let registry = registry.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        assets::register_canvas_original(Path::new(&path), &registry)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn read_canvas_image_preview(
    state: State<'_, AppState>,
    registry: State<'_, Arc<assets::PreviewRegistry>>,
    path: String,
    max_edge: Option<u32>,
    inline: Option<bool>,
) -> AppResult<assets::AssetPreview> {
    let cache_dir = state.0.data_dir.join("preview-cache");
    let registry = registry.inner().clone();
    let max_edge = max_edge.unwrap_or(1200);
    tauri::async_runtime::spawn_blocking(move || {
        if inline == Some(true) {
            // Re-render a bounded PNG without relying on the protocol or disk cache.
            return assets::preview(Path::new(&path), false);
        }
        assets::canvas_preview_for_protocol(
            std::path::Path::new(&path),
            &cache_dir,
            max_edge,
            &registry,
        )
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn read_canvas_video_poster(path: String) -> AppResult<assets::AssetPreview> {
    tauri::async_runtime::spawn_blocking(move || assets::canvas_video_poster(Path::new(&path)))
        .await
        .map_err(|error| AppError::Invalid(error.to_string()))?
}

#[tauri::command]
pub fn list_prompt_templates(state: State<'_, AppState>) -> AppResult<Vec<PromptTemplate>> {
    let conn = lock(&state)?;
    prompts::list(&conn)
}

#[tauri::command]
pub fn create_prompt_template(
    state: State<'_, AppState>,
    input: PromptTemplateInput,
) -> AppResult<PromptTemplate> {
    let conn = lock(&state)?;
    prompts::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn update_prompt_template(
    state: State<'_, AppState>,
    id: String,
    input: PromptTemplateInput,
) -> AppResult<PromptTemplate> {
    let conn = lock(&state)?;
    prompts::update(&conn, &id, input)
}

#[tauri::command]
pub fn delete_prompt_template(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    prompts::delete(&conn, &id)
}

#[tauri::command]
pub async fn list_assets(state: State<'_, AppState>, include_deleted: bool) -> AppResult<Vec<Asset>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = {
            let conn = lock(&state)?;
            assets::list(&conn, include_deleted)?
        };
        // Disk access must not block other commands holding the shared database.
        assets::retain_available(&mut items);
        Ok(items)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn list_asset_folders(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    let conn = lock(&state)?;
    assets::list_folders(&conn)
}

#[tauri::command]
pub fn save_asset_folder(state: State<'_, AppState>, name: String, previous: Option<String>) -> AppResult<()> {
    let conn = lock(&state)?;
    assets::save_folder(&conn, &name, previous.as_deref())
}

#[tauri::command]
pub fn trash_asset_folder(state: State<'_, AppState>, name: String, ids: Vec<String>) -> AppResult<()> {
    let conn = lock(&state)?;
    assets::trash_folder(&conn, &name, &ids)
}

#[tauri::command]
pub async fn save_canvas_asset(state: State<'_, AppState>, path: String, folder: String, project_id: Option<String>) -> AppResult<Asset> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::save_canvas_image(
            &conn,
            &state.0.data_dir.join("canvas-favorites"),
            std::path::Path::new(&path),
            folder,
            project_id.as_deref(),
        )
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

#[derive(serde::Serialize)]
pub struct AssetScan {
    added: usize,
    skipped: usize,
}

#[tauri::command]
pub async fn scan_asset_directory(state: State<'_, AppState>) -> AppResult<AssetScan> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (root, indexed) = {
            let conn = lock(&state)?;
            (state.current_output_dir(), assets::indexed_paths(&conn)?)
        };
        if root == state.0.data_dir.join("outputs") {
            std::fs::create_dir_all(&root)?;
        }
        let (images, skipped) = assets::scan_directory(&root, &indexed)?;
        let conn = lock(&state)?;
        if root != state.current_output_dir() {
            return Err(AppError::State("素材目录已更改，请重新刷新素材库".into()));
        }
        let added = assets::register_discovered(&conn, images)?;
        Ok(AssetScan { added, skipped })
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn read_asset_preview(
    state: State<'_, AppState>,
    id: String,
    thumbnail: bool,
) -> AppResult<assets::AssetPreview> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = {
            let conn = lock(&state)?;
            assets::get(&conn, &id)?.path
        };
        assets::preview(std::path::Path::new(&path), thumbnail)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn import_asset(state: State<'_, AppState>, input: AssetImportInput) -> AppResult<Asset> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::import_to_library(&conn, &state.current_output_dir(), &new_id(), input)
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn update_asset(
    state: State<'_, AppState>,
    id: String,
    input: AssetUpdateInput,
) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::update(&conn, &id, input)
}

#[tauri::command]
pub fn move_collection_asset(state: State<'_, AppState>, id: String, project_id: String) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::move_collection_asset(&conn, &id, &project_id)
}

#[tauri::command]
pub async fn list_unreferenced_assets(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<Vec<String>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::cleanup::unreferenced_ids(&conn, &ids)
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn trash_unreferenced_assets(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<usize> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::cleanup::trash_unreferenced(&conn, &ids)
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn trash_asset(state: State<'_, AppState>, id: String) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::trash(&conn, &id)
}

#[tauri::command]
pub fn restore_asset(state: State<'_, AppState>, id: String) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::restore(&conn, &id)
}

#[tauri::command]
pub fn purge_asset(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    assets::purge(&conn, &id)
}

#[tauri::command]
pub fn canvas_clipboard_files() -> AppResult<Vec<String>> {
    #[cfg(not(windows))]
    return Ok(Vec::new());
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::DataExchange::{
            CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        };
        const CF_HDROP: u32 = 15;
        struct ClipboardGuard;
        impl Drop for ClipboardGuard {
            fn drop(&mut self) {
                unsafe { CloseClipboard(); }
            }
        }
        // The shell owns the drop handle. Only query it while the clipboard is open.
        unsafe {
            if IsClipboardFormatAvailable(CF_HDROP) == 0 {
                return Ok(Vec::new());
            }
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return Err(AppError::State("剪贴板正忙，请重新粘贴".into()));
            }
            let _guard = ClipboardGuard;
            let drop = GetClipboardData(CF_HDROP);
            if drop.is_null() {
                return Err(AppError::State("无法读取剪贴板文件".into()));
            }
            Ok(clipboard_drop_paths(drop))
        }
    }
}

#[cfg(windows)]
unsafe fn clipboard_drop_paths(drop: windows_sys::Win32::UI::Shell::HDROP) -> Vec<String> {
    use windows_sys::Win32::UI::Shell::DragQueryFileW;
    let count = unsafe { DragQueryFileW(drop, u32::MAX, std::ptr::null_mut(), 0) };
    let mut paths = Vec::new();
    for index in 0..count {
        let len = unsafe { DragQueryFileW(drop, index, std::ptr::null_mut(), 0) };
        if len == 0 || len > 32767 {
            continue;
        }
        let mut buffer = vec![0u16; len as usize + 1];
        if unsafe { DragQueryFileW(drop, index, buffer.as_mut_ptr(), len + 1) } == len {
            paths.push(String::from_utf16_lossy(&buffer[..len as usize]));
        }
    }
    paths
}

#[tauri::command]
pub async fn save_canvas_clipboard_image(state: State<'_, AppState>, data: String) -> AppResult<String> {
    let directory = state.current_output_dir().join("上传素材").join("图片");
    tauri::async_runtime::spawn_blocking(move || {
        let (extension, bytes) = decode_canvas_clipboard_image(&data)?;
        std::fs::create_dir_all(&directory)?;
        let path = directory.join(format!("{}.{}", new_id(), extension));
        std::fs::write(&path, bytes)?;
        Ok(path.to_string_lossy().into_owned())
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

pub(crate) fn decode_canvas_clipboard_image(data: &str) -> AppResult<(&'static str, Vec<u8>)> {
    use base64::Engine;
    const MAX_BYTES: usize = 50 * 1024 * 1024;
    let (mime, encoded) = data.split_once(";base64,")
        .ok_or_else(|| AppError::Invalid("无法读取剪贴板图片".into()))?;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(AppError::Invalid("图片超过 50 MB".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(encoded)
        .map_err(|_| AppError::Invalid("无法读取剪贴板图片".into()))?;
    if bytes.len() > MAX_BYTES {
        return Err(AppError::Invalid("图片超过 50 MB".into()));
    }
    let extension = match mime {
        "data:image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
        "data:image/jpeg" if bytes.starts_with(b"\xff\xd8\xff") => "jpg",
        "data:image/webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => "webp",
        _ => return Err(AppError::Invalid("请选择 PNG、JPEG 或 WebP 图片".into())),
    };
    Ok((extension, bytes))
}

#[cfg(test)]
mod canvas_clipboard_tests {
    use super::decode_canvas_clipboard_image;

    #[cfg(windows)]
    #[test]
    fn shell_drop_preserves_unicode_and_file_order() {
        use windows_sys::Win32::{
            Foundation::GlobalFree,
            System::Memory::{GlobalAlloc, GPTR},
            UI::Shell::DROPFILES,
        };
        let paths: Vec<_> = (1..=5).map(|i| format!(r"C:\测试 目录\主图_{i:02}.jpg")).collect();
        let names: Vec<u16> = (paths.join("\0") + "\0\0").encode_utf16().collect();
        let offset = std::mem::size_of::<DROPFILES>();
        unsafe {
            let block = GlobalAlloc(GPTR, offset + names.len() * 2);
            assert!(!block.is_null());
            let header = block.cast::<DROPFILES>();
            (*header).pFiles = offset as u32;
            (*header).fWide = 1;
            std::ptr::copy_nonoverlapping(names.as_ptr(), block.byte_add(offset).cast(), names.len());
            let actual = super::clipboard_drop_paths(block);
            GlobalFree(block);
            assert_eq!(actual, paths);
        }
    }

    #[test]
    fn identifies_png_and_rejects_invalid_or_mislabeled_images() {
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=";
        let (extension, bytes) = decode_canvas_clipboard_image(&format!("data:image/png;base64,{png}")).unwrap();
        assert_eq!(extension, "png");
        assert!(bytes.starts_with(b"\x89PNG"));
        assert!(decode_canvas_clipboard_image(&format!("data:image/jpeg;base64,{png}")).is_err());
        assert!(decode_canvas_clipboard_image("data:image/png;base64,@@@").is_err());
    }
}

#[tauri::command]
pub fn pick_image_files(multiple: bool, media: Option<bool>) -> AppResult<Vec<String>> {
    let dialog = if media == Some(true) {
        rfd::FileDialog::new().set_title("选择素材").add_filter("图片、视频和音频", &assets::media_extensions())
    } else {
        rfd::FileDialog::new().set_title("选择图片文件").add_filter("图片文件", &["png", "jpg", "jpeg", "webp"])
    };
    let paths = if multiple {
        dialog.pick_files().unwrap_or_default()
    } else {
        dialog.pick_file().into_iter().collect()
    };
    Ok(paths
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}
