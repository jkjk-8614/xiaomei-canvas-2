use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasProject {
    pub id: String,
    pub title: String,
    pub graph_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasCreateInput {
    pub title: String,
    #[serde(default)]
    pub graph_json: Option<String>,
}

fn row_to_canvas(row: &Row) -> rusqlite::Result<CanvasProject> {
    Ok(CanvasProject {
        id: row.get("id")?,
        title: row.get("title")?,
        graph_json: row.get("graph_json")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<CanvasProject>> {
    let mut stmt = conn.prepare("SELECT * FROM canvases ORDER BY updated_at DESC, title ASC")?;
    let rows = stmt.query_map([], row_to_canvas)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<CanvasProject> {
    conn.query_row(
        "SELECT * FROM canvases WHERE id = ?1",
        params![id],
        row_to_canvas,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("画布 {id}")))
}

pub fn create(
    conn: &Connection,
    id: &str,
    input: CanvasCreateInput,
) -> AppResult<CanvasProject> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(AppError::Invalid("画布名称不能为空".into()));
    }
    let ts = now();
    let graph = input.graph_json.unwrap_or_else(|| "{}".into());
    conn.execute(
        "INSERT INTO canvases (id, title, graph_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)",
        params![id, title, graph, ts],
    )?;
    get(conn, id)
}

pub fn rename(conn: &Connection, id: &str, title: &str) -> AppResult<CanvasProject> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(AppError::Invalid("画布名称不能为空".into()));
    }
    let changed = conn.execute(
        "UPDATE canvases SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, trimmed, now()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("画布 {id}")));
    }
    get(conn, id)
}

pub fn save_graph(conn: &Connection, id: &str, graph_json: &str) -> AppResult<CanvasProject> {
    let changed = conn.execute(
        "UPDATE canvases SET graph_json = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, graph_json, now()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("画布 {id}")));
    }
    get(conn, id)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM canvases WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("画布 {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    #[test]
    fn canvas_lifecycle() {
        let conn = open_in_memory().unwrap();
        let c = create(
            &conn,
            "c1",
            CanvasCreateInput {
                title: " 春季礼盒主图画布 ".into(),
                graph_json: None,
            },
        )
        .unwrap();
        assert_eq!(c.title, "春季礼盒主图画布");

        let renamed = rename(&conn, "c1", "母亲节礼盒套版").unwrap();
        assert_eq!(renamed.title, "母亲节礼盒套版");

        let saved = save_graph(&conn, "c1", r#"{"nodes":[1]}"#).unwrap();
        assert_eq!(saved.graph_json, r#"{"nodes":[1]}"#);

        assert_eq!(list(&conn).unwrap().len(), 1);
        delete(&conn, "c1").unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }
}
