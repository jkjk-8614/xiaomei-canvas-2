use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EcommercePreset {
    pub id: String,
    pub workflow: String,
    pub name: String,
    pub payload_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveEcommercePresetInput {
    pub id: Option<String>,
    pub workflow: String,
    pub name: String,
    pub payload_json: String,
}

pub fn list_presets(conn: &Connection, workflow: Option<&str>) -> AppResult<Vec<EcommercePreset>> {
    let mut result = Vec::new();
    if let Some(wf) = workflow.map(str::trim).filter(|s| !s.is_empty()) {
        let mut stmt = conn.prepare(
            "SELECT id, workflow, name, payload_json, created_at, updated_at
             FROM ecommerce_presets
             WHERE workflow = ?1
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map(params![wf], map_preset)?;
        for row in rows {
            result.push(row?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, workflow, name, payload_json, created_at, updated_at
             FROM ecommerce_presets
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], map_preset)?;
        for row in rows {
            result.push(row?);
        }
    }
    Ok(result)
}

pub fn save_preset(
    conn: &Connection,
    generated_id: &str,
    input: SaveEcommercePresetInput,
) -> AppResult<EcommercePreset> {
    let workflow = input.workflow.trim();
    let name = input.name.trim();
    if workflow.is_empty() {
        return Err(AppError::Invalid("工作流类型不能为空".into()));
    }
    if name.is_empty() {
        return Err(AppError::Invalid("预设名称不能为空".into()));
    }
    if name.chars().count() > 80 {
        return Err(AppError::Invalid("预设名称不能超过 80 个字符".into()));
    }
    serde_json::from_str::<serde_json::Value>(&input.payload_json)
        .map_err(|_| AppError::Invalid("预设内容不是有效的 JSON 格式".into()))?;

    let now = crate::db::now();
    let id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(generated_id)
        .to_string();

    let existing_created: Option<i64> = conn
        .query_row(
            "SELECT created_at FROM ecommerce_presets WHERE id = ?1",
            params![&id],
            |row| row.get(0),
        )
        .optional()?;

    let created_at = existing_created.unwrap_or(now);
    conn.execute(
        "INSERT INTO ecommerce_presets (id, workflow, name, payload_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
            workflow = excluded.workflow,
            name = excluded.name,
            payload_json = excluded.payload_json,
            updated_at = excluded.updated_at",
        params![&id, workflow, name, &input.payload_json, created_at, now],
    )?;

    Ok(EcommercePreset {
        id,
        workflow: workflow.to_string(),
        name: name.to_string(),
        payload_json: input.payload_json,
        created_at,
        updated_at: now,
    })
}

pub fn delete_preset(conn: &Connection, id: &str) -> AppResult<()> {
    let affected = conn.execute("DELETE FROM ecommerce_presets WHERE id = ?1", params![id])?;
    if affected == 0 {
        return Err(AppError::NotFound("预设不存在".into()));
    }
    Ok(())
}

fn map_preset(row: &rusqlite::Row<'_>) -> rusqlite::Result<EcommercePreset> {
    Ok(EcommercePreset {
        id: row.get(0)?,
        workflow: row.get(1)?,
        name: row.get(2)?,
        payload_json: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_lists_and_deletes_ecommerce_presets() {
        let conn = crate::db::open_in_memory().unwrap();
        let created = save_preset(
            &conn,
            "preset-1",
            SaveEcommercePresetInput {
                id: None,
                workflow: "main_image".into(),
                name: "淘宝护肤品主图".into(),
                payload_json: r#"{"platform":"淘宝 / 主图","count":5}"#.into(),
            },
        )
        .unwrap();
        assert_eq!(created.id, "preset-1");

        let list = list_presets(&conn, Some("main_image")).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "淘宝护肤品主图");

        let other = list_presets(&conn, Some("detail_page")).unwrap();
        assert!(other.is_empty());

        let updated = save_preset(
            &conn,
            "ignored",
            SaveEcommercePresetInput {
                id: Some("preset-1".into()),
                workflow: "main_image".into(),
                name: "天猫主图预设".into(),
                payload_json: r#"{"platform":"天猫 / 主图","count":6}"#.into(),
            },
        )
        .unwrap();
        assert_eq!(updated.id, "preset-1");
        assert_eq!(updated.name, "天猫主图预设");

        delete_preset(&conn, "preset-1").unwrap();
        assert!(list_presets(&conn, None).unwrap().is_empty());
    }

    #[test]
    fn rejects_invalid_preset_input() {
        let conn = crate::db::open_in_memory().unwrap();
        assert!(save_preset(
            &conn,
            "p1",
            SaveEcommercePresetInput {
                id: None,
                workflow: "main_image".into(),
                name: "   ".into(),
                payload_json: "{}".into(),
            }
        )
        .is_err());
        assert!(save_preset(
            &conn,
            "p2",
            SaveEcommercePresetInput {
                id: None,
                workflow: "main_image".into(),
                name: "坏JSON".into(),
                payload_json: "{not-json}".into(),
            }
        )
        .is_err());
    }
}
