use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub path: String,
    pub name: String,
    pub folder: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub size: i64,
    pub imported_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetImportInput {
    pub path: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub folder: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetUpdateInput {
    pub name: String,
    pub folder: String,
}

fn row_to_asset(row: &Row) -> rusqlite::Result<Asset> {
    Ok(Asset {
        id: row.get("id")?,
        path: row.get("path")?,
        name: row.get("name")?,
        folder: row.get("folder")?,
        width: row.get("width")?,
        height: row.get("height")?,
        size: row.get("size")?,
        imported_at: row.get("imported_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

pub fn probe_dimensions(bytes: &[u8]) -> Option<(i64, i64)> {
    // PNG: 8-byte signature + IHDR chunk (width @ 16..20, height @ 20..24)
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]) as i64;
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]) as i64;
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG: scan SOF0..SOF3 markers
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            if matches!(marker, 0xC0..=0xC3) && i + 8 < bytes.len() {
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as i64;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as i64;
                return Some((w, h));
            }
            if seg_len < 2 {
                break;
            }
            i += 2 + seg_len;
        }
    }
    None
}

pub fn list(conn: &Connection, include_deleted: bool) -> AppResult<Vec<Asset>> {
    let sql = if include_deleted {
        "SELECT * FROM assets ORDER BY imported_at DESC, name ASC"
    } else {
        "SELECT * FROM assets WHERE deleted_at IS NULL ORDER BY imported_at DESC, name ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], row_to_asset)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Asset> {
    conn.query_row("SELECT * FROM assets WHERE id = ?1", params![id], row_to_asset)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("素材 {id}")))
}

pub fn import(conn: &Connection, id: &str, input: AssetImportInput) -> AppResult<Asset> {
    let trimmed_path = input.path.trim();
    if trimmed_path.is_empty() {
        return Err(AppError::Invalid("素材路径不能为空".into()));
    }
    let file_path = Path::new(trimmed_path);
    let bytes = std::fs::read(file_path)
        .map_err(|e| AppError::Invalid(format!("无法读取素材文件（{trimmed_path}）：{e}")))?;
    let size = bytes.len() as i64;
    let (width, height) = match probe_dimensions(&bytes) {
        Some((w, h)) => (Some(w), Some(h)),
        None => (None, None),
    };
    let default_name = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名素材")
        .to_string();
    let name = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_name)
        .to_string();
    let folder = input.folder.trim().to_string();

    if let Some(existing_id) = conn
        .query_row(
            "SELECT id FROM assets WHERE path = ?1",
            params![trimmed_path],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        conn.execute(
            "UPDATE assets
             SET name = ?2, folder = ?3, width = ?4, height = ?5, size = ?6, deleted_at = NULL
             WHERE id = ?1",
            params![existing_id, name, folder, width, height, size],
        )?;
        return get(conn, &existing_id);
    }

    conn.execute(
        "INSERT INTO assets (id, path, name, folder, width, height, size, imported_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL)",
        params![id, trimmed_path, name, folder, width, height, size, now()],
    )?;
    get(conn, id)
}

pub fn update(conn: &Connection, id: &str, input: AssetUpdateInput) -> AppResult<Asset> {
    if input.name.trim().is_empty() {
        return Err(AppError::Invalid("素材名称不能为空".into()));
    }
    let changed = conn.execute(
        "UPDATE assets SET name = ?2, folder = ?3 WHERE id = ?1",
        params![id, input.name.trim(), input.folder.trim()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn trash(conn: &Connection, id: &str) -> AppResult<Asset> {
    let changed = conn.execute(
        "UPDATE assets SET deleted_at = ?2 WHERE id = ?1",
        params![id, now()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn restore(conn: &Connection, id: &str) -> AppResult<Asset> {
    let changed = conn.execute(
        "UPDATE assets SET deleted_at = NULL WHERE id = ?1",
        params![id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    get(conn, id)
}

pub fn purge(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM assets WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("素材 {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn tiny_png() -> Vec<u8> {
        let mut v = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
        v.extend_from_slice(&320u32.to_be_bytes());
        v.extend_from_slice(&240u32.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    #[test]
    fn import_update_trash_restore_purge() {
        let dir = std::env::temp_dir().join(format!("xm-asset-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("商品图.png");
        std::fs::write(&file, tiny_png()).unwrap();

        let conn = open_in_memory().unwrap();
        let asset = import(
            &conn,
            "a1",
            AssetImportInput {
                path: file.to_string_lossy().into_owned(),
                name: None,
                folder: "美妆".into(),
            },
        )
        .unwrap();
        assert_eq!(asset.name, "商品图.png");
        assert_eq!(asset.folder, "美妆");
        assert_eq!(asset.width, Some(320));
        assert_eq!(asset.height, Some(240));

        let updated = update(
            &conn,
            "a1",
            AssetUpdateInput {
                name: "精华液主图".into(),
                folder: "护肤".into(),
            },
        )
        .unwrap();
        assert_eq!(updated.name, "精华液主图");
        assert_eq!(updated.folder, "护肤");

        trash(&conn, "a1").unwrap();
        assert!(list(&conn, false).unwrap().is_empty());
        assert_eq!(list(&conn, true).unwrap().len(), 1);

        restore(&conn, "a1").unwrap();
        assert_eq!(list(&conn, false).unwrap().len(), 1);

        purge(&conn, "a1").unwrap();
        assert!(list(&conn, true).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
