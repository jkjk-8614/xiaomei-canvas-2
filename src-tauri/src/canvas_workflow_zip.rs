use std::collections::BTreeMap;
use std::io::{Cursor, Read};

use base64::Engine;
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use zip::ZipArchive;

use crate::canvas_nodes::worker;
use crate::error::{AppError, AppResult};

const LIMIT: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
pub struct WorkflowBundle {
    json: String,
    images: BTreeMap<String, String>,
}

fn unpack(bytes: &[u8]) -> AppResult<WorkflowBundle> {
    let invalid = || AppError::Invalid("工作流 ZIP 损坏、加密或压缩格式不支持".into());
    let oversized = || AppError::Invalid("工作流 ZIP 最多 2048 项，解压后最多 64 MB".into());
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid())?;
    if archive.len() > 2048 {
        return Err(oversized());
    }
    let mut remaining = LIMIT;
    let mut images = BTreeMap::new();
    let mut candidates = Vec::new();
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|_| invalid())?;
        let name = entry.name().map_err(|_| invalid())?.replace('\\', "/");
        if entry.is_dir()
            || name.starts_with("__MACOSX/")
            || name.split('/').any(|s| s.starts_with("._"))
        {
            continue;
        }
        // Archive names are lookup keys only. Never extract to paths supplied by the sender.
        let lower = name.to_ascii_lowercase();
        let mime = match lower.rsplit('.').next() {
            Some("json") => None,
            Some("png") => Some("image/png"),
            Some("jpg" | "jpeg") => Some("image/jpeg"),
            Some("webp") => Some("image/webp"),
            _ => continue,
        };
        if entry.size() > remaining {
            return Err(oversized());
        }
        let mut data = Vec::new();
        entry
            .take(remaining + 1)
            .read_to_end(&mut data)
            .map_err(|_| invalid())?;
        remaining = remaining
            .checked_sub(data.len() as u64)
            .ok_or_else(oversized)?;
        if let Some(mime) = mime {
            let encoded = base64::engine::general_purpose::STANDARD.encode(data);
            images.insert(name, format!("data:{mime};base64,{encoded}"));
        } else if let Ok(json) = String::from_utf8(data) {
            let json = json.trim_start_matches('\u{feff}');
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(json) {
                if [
                    "",
                    "/workflow",
                    "/graph",
                    "/canvas",
                    "/data",
                    "/workflow/graph",
                ]
                .iter()
                .any(|prefix| {
                    value
                        .pointer(&format!("{prefix}/nodes"))
                        .is_some_and(|v| v.is_array())
                }) {
                    candidates.push((lower, json.to_string()));
                }
            }
        }
    }
    if candidates.len() > 1 {
        candidates.retain(|(name, _)| name.rsplit('/').next() == Some("workflow.json"));
    }
    if candidates.len() != 1 {
        return Err(AppError::Invalid(
            "ZIP 中找不到唯一的画布工作流，请直接选择工作流 JSON".into(),
        ));
    }
    Ok(WorkflowBundle {
        json: candidates.remove(0).1,
        images,
    })
}

#[tauri::command]
pub async fn read_canvas_workflow_zip(request: Request<'_>) -> AppResult<WorkflowBundle> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Invalid("请选择工作流 ZIP".into()));
    };
    let bytes = bytes.clone();
    worker(move || unpack(&bytes)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{write::SimpleFileOptions, ZipWriter};

    fn package(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn finds_nested_graph_and_media_without_extracting_paths() {
        let json = br#"{"workflow":{"nodes":[]}}"#;
        let bytes = package(&[
            ("meta.json", b"{}"),
            ("folder/workflow.json", json),
            ("assets/a.png", b"abc"),
        ]);
        let bundle = unpack(&bytes).unwrap();
        assert_eq!(bundle.json.as_bytes(), json);
        assert_eq!(bundle.images["assets/a.png"], "data:image/png;base64,YWJj");
    }

    #[test]
    fn rejects_invalid_missing_and_ambiguous_graphs() {
        assert!(unpack(b"bad").is_err());
        assert!(unpack(&package(&[("meta.json", b"{}")])).is_err());
        let json = br#"{"nodes":[]}"#;
        assert!(unpack(&package(&[("a.json", json), ("b.json", json)])).is_err());
    }
}
