use super::*;

pub fn list_groups(conn: &Connection) -> AppResult<Vec<VideoAssetGroup>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, image_paths, created_at, updated_at
         FROM video_workbench_groups
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], map_group)?;
    let mut groups = Vec::new();
    for row in rows {
        groups.push(row?);
    }
    Ok(groups)
}

pub fn create_group(
    conn: &Connection,
    id: &str,
    input: VideoAssetGroupInput,
) -> AppResult<VideoAssetGroup> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("素材组名称不能为空".into()));
    }
    if name.chars().count() > 80 {
        return Err(AppError::Invalid("素材组名称不能超过 80 个字符".into()));
    }
    let now = crate::db::now();
    let paths_json = serde_json::to_string(&input.image_paths)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO video_workbench_groups (id, name, image_paths, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, name, paths_json, now, now],
    )?;
    Ok(VideoAssetGroup {
        id: id.to_string(),
        name: name.to_string(),
        image_paths: input.image_paths,
        created_at: now,
        updated_at: now,
    })
}

pub fn update_group(
    conn: &Connection,
    id: &str,
    input: VideoAssetGroupInput,
) -> AppResult<VideoAssetGroup> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("素材组名称不能为空".into()));
    }
    let now = crate::db::now();
    let paths_json = serde_json::to_string(&input.image_paths)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    let affected = conn.execute(
        "UPDATE video_workbench_groups SET name = ?1, image_paths = ?2, updated_at = ?3 WHERE id = ?4",
        params![name, paths_json, now, id],
    )?;
    if affected == 0 {
        return Err(AppError::NotFound("素材组不存在".into()));
    }
    let created_at: i64 = conn.query_row(
        "SELECT created_at FROM video_workbench_groups WHERE id = ?1",
        params![id],
        |row| row.get(0),
    )?;
    Ok(VideoAssetGroup {
        id: id.to_string(),
        name: name.to_string(),
        image_paths: input.image_paths,
        created_at,
        updated_at: now,
    })
}

pub fn delete_group(conn: &Connection, id: &str) -> AppResult<()> {
    let affected = conn.execute(
        "DELETE FROM video_workbench_groups WHERE id = ?1",
        params![id],
    )?;
    if affected == 0 {
        return Err(AppError::NotFound("素材组不存在".into()));
    }
    Ok(())
}

/// 扫描本地素材目录下的直接子文件夹，将含图片的子目录同步为素材组（已有同名组时合并新图）。
pub fn scan_directory_groups(conn: &Connection, root: &Path) -> AppResult<usize> {
    if !root.exists() || !root.is_dir() {
        return Ok(0);
    }
    let existing = list_groups(conn)?;
    let mut added = 0usize;
    let entries = std::fs::read_dir(root)?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let mut images = Vec::new();
        if let Ok(sub) = std::fs::read_dir(&path) {
            for file in sub.flatten() {
                let fp = file.path();
                if fp.is_file() && is_supported_image(&fp) {
                    images.push(fp.to_string_lossy().into_owned());
                }
            }
        }
        images.sort();
        if images.is_empty() {
            continue;
        }
        if let Some(found) = existing.iter().find(|g| g.name == name) {
            let mut merged = found.image_paths.clone();
            let before = merged.len();
            for img in images {
                if !merged.contains(&img) {
                    merged.push(img);
                }
            }
            if merged.len() > before {
                update_group(
                    conn,
                    &found.id,
                    VideoAssetGroupInput {
                        name: found.name.clone(),
                        image_paths: merged,
                    },
                )?;
                added += 1;
            }
        } else {
            create_group(
                conn,
                &uuid::Uuid::new_v4().to_string(),
                VideoAssetGroupInput {
                    name: name.to_string(),
                    image_paths: images,
                },
            )?;
            added += 1;
        }
    }
    Ok(added)
}

fn is_supported_image(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif")
    )
}
