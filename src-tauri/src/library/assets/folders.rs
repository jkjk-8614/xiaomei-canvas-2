use super::*;

pub fn list_folders(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT name FROM asset_folders UNION SELECT folder FROM assets WHERE folder <> '' AND deleted_at IS NULL",
    )?;
    let folders = stmt.query_map([], |row| row.get(0))?;
    Ok(folders.collect::<rusqlite::Result<_>>()?)
}

pub fn save_folder(conn: &Connection, name: &str, previous: Option<&str>) -> AppResult<()> {
    let name = name.trim().replace('/', "\\");
    let previous = previous.map(|value| value.trim().replace('/', "\\"));
    if name.split('\\').any(|part| part.trim().is_empty()) {
        return Err(AppError::Invalid("文件夹名称不能为空".into()));
    }
    if previous.as_ref() == Some(&name) {
        return Ok(());
    }
    let tx = conn.unchecked_transaction()?;
    let destination = format!("{name}\\");
    if list_folders(&tx)?.iter().any(|folder| {
        let folder = folder.replace('/', "\\");
        folder == name || folder.starts_with(&destination)
    }) {
        return Err(AppError::Invalid("已有同名文件夹".into()));
    }
    if let Some(previous) = previous {
        if previous.is_empty() || name.starts_with(&format!("{previous}\\")) {
            return Err(AppError::Invalid("请选择有效的目标文件夹".into()));
        }
        // Match complete path components, including literal % and _ in folder names.
        tx.execute(
            r"UPDATE assets SET folder = ?2 || substr(replace(folder, '/', '\'), length(?1) + 1), updated_at = ?3
              WHERE instr(replace(folder, '/', '\') || '\', ?1 || '\') = 1",
            params![previous, name, now()],
        )?;
        tx.execute(
            r"UPDATE asset_folders SET name = ?2 || substr(replace(name, '/', '\'), length(?1) + 1)
              WHERE instr(replace(name, '/', '\') || '\', ?1 || '\') = 1",
            params![previous, name],
        )?;
    }
    tx.execute("INSERT OR IGNORE INTO asset_folders (name) VALUES (?1)", [name])?;
    tx.commit()?;
    Ok(())
}

pub fn trash_folder(conn: &Connection, name: &str, ids: &[String]) -> AppResult<()> {
    let name = name.trim().replace('/', "\\");
    if !matches!(name.split_once('\\'), Some(("本地素材" | "local", sub)) if !sub.trim().is_empty()) {
        return Err(AppError::Invalid("请选择本地素材子文件夹".into()));
    }
    let tx = conn.unchecked_transaction()?;
    let changed = tx.execute(
        r"UPDATE assets SET deleted_at = ?1 WHERE deleted_at IS NULL
          AND instr(replace(folder, '/', '\') || '\', ?2 || '\') = 1
          AND id IN (SELECT value FROM json_each(?3))",
        params![now(), name, serde_json::json!(ids).to_string()],
    )?;
    if changed != ids.len() {
        return Err(AppError::State("文件夹内容已变化，请刷新后重试".into()));
    }
    tx.execute(
        r"DELETE FROM asset_folders WHERE instr(replace(name, '/', '\') || '\', ?1 || '\') = 1",
        [name],
    )?;
    tx.commit()?;
    Ok(())
}
