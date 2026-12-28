use super::*;

pub fn register_video_result(conn: &Connection, path: &Path) -> AppResult<()> {
    let size = fs::metadata(path)?.len();
    if size > 0 {
        conn.execute(
            "INSERT INTO assets (id, path, name, folder, size, imported_at)
             SELECT ?1, ?2, ?3, '生成素材/视频工作台', ?4, ?5
             WHERE NOT EXISTS (SELECT 1 FROM asset_index_exclusions WHERE path = ?2)
             ON CONFLICT(path) DO NOTHING",
            params![
                uuid::Uuid::new_v4().to_string(),
                path.to_string_lossy(),
                path.file_name().unwrap_or_default().to_string_lossy(),
                size as i64,
                now()
            ],
        )?;
    }
    Ok(())
}

pub fn scan_directory(
    root: &Path,
    indexed: &HashSet<PathBuf>,
) -> AppResult<(Vec<DiscoveredAsset>, usize)> {
    let root_error =
        |err| AppError::Invalid(format!("无法读取素材目录（{}）：{err}", root.display()));
    let root_entries = fs::read_dir(root).map_err(root_error)?;
    let canonical_root = root.canonicalize().map_err(root_error)?;
    let mut visited = HashSet::from([canonical_root.clone()]);
    let mut directories = vec![root_entries];
    let mut assets = Vec::new();
    let mut skipped = 0;

    while let Some(entries) = directories.pop() {
        for entry in entries {
            let Ok((entry, kind)) = entry.and_then(|entry| {
                let kind = entry.file_type()?;
                Ok((entry, kind))
            }) else {
                skipped += 1;
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                match path.canonicalize() {
                    Ok(target)
                        if target.starts_with(&canonical_root)
                            && visited.insert(target.clone()) =>
                    {
                        match fs::read_dir(&path) {
                            Ok(children) => directories.push(children),
                            Err(_) => skipped += 1,
                        }
                    }
                    Ok(_) => {}
                    Err(_) => skipped += 1,
                }
                continue;
            }
            if !kind.is_file() || indexed.contains(&path) {
                continue;
            }
            let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
                continue;
            };
            if !matches!(
                ext.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "gif"
                    | "mp4" | "mov" | "webm" | "mkv" | "avi" | "m4v"
            ) {
                continue;
            }
            match entry.metadata() {
                Ok(metadata) if metadata.len() > 0 => {
                    let folder = path
                        .parent()
                        .and_then(|parent| parent.strip_prefix(root).ok())
                        .map(|relative| relative.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    assets.push(DiscoveredAsset {
                        path: path.to_string_lossy().into_owned(),
                        name: entry.file_name().to_string_lossy().into_owned(),
                        folder,
                        size: metadata.len() as i64,
                    });
                }
                _ => skipped += 1,
            }
        }
    }
    Ok((assets, skipped))
}

pub fn register_discovered(conn: &Connection, images: Vec<DiscoveredAsset>) -> AppResult<usize> {
    if images.is_empty() {
        return Ok(0);
    }
    let indexed = indexed_paths(conn)?;
    let tx = conn.unchecked_transaction()?;
    let imported_at = now();
    let mut added = 0;
    {
        let mut insert = tx.prepare(
            "INSERT INTO assets (id, path, name, folder, size, imported_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(path) DO NOTHING",
        )?;
        for image in images {
            if !indexed.contains(Path::new(&image.path)) {
                added += insert.execute(params![
                    uuid::Uuid::new_v4().to_string(),
                    image.path,
                    image.name,
                    image.folder,
                    image.size,
                    imported_at
                ])?;
            }
        }
    }
    tx.commit()?;
    Ok(added)
}
