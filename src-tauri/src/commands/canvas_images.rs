use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRequest {
    path: String,
    task_id: Option<String>,
}

#[derive(serde::Serialize)]
pub struct ImageCopy {
    missing: bool,
    path: Option<PathBuf>,
    error: Option<String>,
}

pub(super) fn protect(data: &Path, source: &Path, task: Option<&str>) -> AppResult<PathBuf> {
    let root = data.join("canvas-images");
    let name = source
        .file_name()
        .ok_or_else(|| AppError::Invalid("无效的图片路径".into()))?;
    let ext = source
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Err(AppError::Invalid("不支持的图片类型".into()));
    }
    if source.starts_with(&root) && source.is_file() {
        return Ok(source.to_owned());
    }
    // Task outputs have immutable identities. Resolve a previous copy even
    // after the history file is removed. Imports can change at the same path.
    let generated = task.map(|id| {
        let key = Sha256::digest(format!("{id}\0{}", source.display()));
        root.join(format!("result-{key:x}")).join(name)
    });
    if let Some(path) = &generated
        && path.is_file()
    {
        return Ok(path.clone());
    }
    let mut input = fs::File::open(source)?;
    let meta = input.metadata()?;
    if !meta.is_file() || meta.len() == 0 {
        return Err(AppError::Invalid("图片为空或不是文件".into()));
    }
    fs::create_dir_all(&root)?;
    let temp = root.join(format!("{}.part", new_id()));
    let mut output = fs::File::create_new(&temp)?;
    let result = (move || -> AppResult<PathBuf> {
        let mut hash = Sha256::new();
        let mut buf = vec![0; 128 * 1024];
        loop {
            let n = input.read(&mut buf)?;
            if n == 0 {
                break;
            }
            if generated.is_none() {
                hash.update(&buf[..n]);
            }
            output.write_all(&buf[..n])?;
        }
        output.sync_all()?;
        if output.metadata()?.len() != meta.len()
            || input.metadata()?.modified()? != meta.modified()?
        {
            return Err(AppError::Invalid("复制时原图发生变化，请重新导入".into()));
        }
        drop(output);
        let path =
            generated.unwrap_or_else(|| root.join(format!("{:x}", hash.finalize())).join(name));
        fs::create_dir_all(path.parent().unwrap())?;
        Ok(path)
    })();
    let result = result.and_then(|path| {
        if !path.is_file()
            && let Err(err) = fs::rename(&temp, &path)
            && !path.is_file()
        {
            return Err(err.into());
        }
        Ok(path)
    });
    let _ = fs::remove_file(temp);
    result
}

#[tauri::command]
pub async fn protect_canvas_images(
    state: State<'_, AppState>,
    items: Vec<ImageRequest>,
) -> AppResult<Vec<ImageCopy>> {
    let dir = state.0.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        items
            .into_iter()
            .map(
                |item| match protect(&dir, Path::new(&item.path), item.task_id.as_deref()) {
                    Ok(path) => ImageCopy {
                        missing: false,
                        path: Some(path),
                        error: None,
                    },
                    Err(e) => ImageCopy {
                        missing: matches!(&e, AppError::Io(err) if err.kind() == std::io::ErrorKind::NotFound)
                            && matches!(Path::new(&item.path).try_exists(), Ok(false)),
                        path: None,
                        error: Some(e.to_string()),
                    },
                },
            )
            .collect()
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))
}

// A background job can finish after its canvas was closed. Before history
// cleanup, fill in the snapshot that an open editor would normally save.
pub(super) fn before_cleanup(conn: &Connection, dir: &Path, id: &str) -> AppResult<()> {
    let mut task = tasks::get(conn, id)?;
    if task.status != TaskStatus::Succeeded
        || task.kind == tasks::TaskKind::Video
        || task.result_paths.is_empty()
    {
        return Ok(());
    }
    task.transfer_details = None;
    let tx = conn.unchecked_transaction()?;
    let candidates = tx
        .prepare("SELECT id, graph_json FROM canvases WHERE instr(graph_json, ?1) > 0")?
        .query_map([id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (canvas, raw) in candidates {
        let Ok(mut graph) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let Some(nodes) = graph.get_mut("nodes").and_then(|n| n.as_array_mut()) else {
            continue;
        };
        let mut changed = false;
        for node in nodes {
            if node["type"] != "paintNode" || node["data"]["lastTaskId"] != id {
                continue;
            }
            let data = &mut node["data"];
            if data["savedGeneration"]["id"] != id {
                data["savedGeneration"] = serde_json::json!(task);
                changed = true;
            }
            for path in &task.result_paths {
                if data["resultReplacements"][path].is_string() {
                    continue;
                }
                match protect(dir, Path::new(path), Some(id)) {
                    Ok(copy) => {
                        if !data["resultReplacements"].is_object() {
                            data["resultReplacements"] = serde_json::json!({});
                        }
                        data["resultReplacements"][path] = serde_json::json!(copy);
                        changed = true;
                    }
                    Err(AppError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e),
                }
            }
        }
        if changed {
            tx.execute(
                "UPDATE canvases SET graph_json = ?1 WHERE id = ?2",
                rusqlite::params![graph.to_string(), canvas],
            )?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_preserves_background_results_and_prompt_in_closed_canvas() {
        let db = crate::db::open_in_memory().unwrap();
        let root = std::env::temp_dir().join(new_id());
        fs::create_dir(&root).unwrap();
        let source = root.join("work-0.png");
        image::RgbImage::new(32, 24).save(&source).unwrap();
        providers::create(
            &db,
            "p",
            ProviderInput {
                name: "test".into(),
                base_url: "https://example.test".into(),
                models: vec!["img-1".into()],
                model_kinds: None,
            },
        )
        .unwrap();
        tasks::create(
            &db,
            "work",
            TaskInput {
                kind: tasks::TaskKind::Text2Image,
                provider_id: "p".into(),
                model: "img-1".into(),
                prompt: "submitted".into(),
                params: serde_json::json!({}),
                reference_paths: vec![],
            },
        )
        .unwrap();
        let graph = serde_json::json!({"nodes":[{"type":"paintNode","data":{"lastTaskId":"work","extraPrompt":"draft"}}],"edges":[]});
        canvases::create(
            &db,
            "board",
            CanvasCreateInput {
                title: "test".into(),
                folder_id: None,
                graph_json: Some(graph.to_string()),
            },
        )
        .unwrap();
        tasks::transition(&db, "work", TaskStatus::Running, None).unwrap();
        tasks::finish(&db, "work", Ok(vec![source.display().to_string()])).unwrap();
        before_cleanup(&db, &root, "work").unwrap();
        tasks::remove_canvas_log(&db, "work", true).unwrap();
        assert!(!source.exists());
        let saved: serde_json::Value =
            serde_json::from_str(&canvases::get(&db, "board").unwrap().graph_json).unwrap();
        let data = &saved["nodes"][0]["data"];
        assert_eq!(data["extraPrompt"], "draft");
        assert_eq!(data["savedGeneration"]["prompt"], "submitted");
        let copy = data["resultReplacements"][source.display().to_string()]
            .as_str()
            .unwrap();
        assert_eq!(image::image_dimensions(copy).unwrap(), (32, 24));
        assert!(assets::preview(Path::new(copy), false).is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn deleted_import_still_decodes_from_its_canvas_copy() {
        let root = std::env::temp_dir().join(new_id());
        fs::create_dir(&root).unwrap();
        let src = root.join("商品.jpg");
        image::RgbImage::new(31, 73).save(&src).unwrap();
        let copy = protect(&root, &src, None).unwrap();
        fs::remove_file(src).unwrap();
        assert_eq!(image::image_dimensions(&copy).unwrap(), (31, 73));
        assert!(assets::preview(&copy, false).is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copies_survive_source_removal_and_path_reuse() {
        let root = std::env::temp_dir().join(new_id());
        fs::create_dir(&root).unwrap();
        let src = root.join("测试.png");
        fs::write(&src, b"first").unwrap();
        let first = protect(&root, &src, None).unwrap();
        assert_eq!(first, protect(&root, &src, None).unwrap());
        fs::write(&src, b"second").unwrap();
        let second = protect(&root, &src, None).unwrap();
        let generated = protect(&root, &src, Some("a")).unwrap();
        fs::remove_file(&src).unwrap();
        assert_eq!(fs::read(first).unwrap(), b"first");
        assert_eq!(fs::read(second).unwrap(), b"second");
        assert_eq!(generated, protect(&root, &src, Some("a")).unwrap());
        assert_eq!(fs::read(generated).unwrap(), b"second");
        assert!(protect(&root, &src, Some("b")).is_err());
        assert!(protect(&root, &src, None).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
