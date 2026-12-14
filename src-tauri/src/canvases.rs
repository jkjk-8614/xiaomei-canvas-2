use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasProject {
    pub id: String,
    pub title: String,
    pub folder_id: String,
    pub deleted_at: Option<i64>,
    pub graph_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasFolder {
    pub id: String,
    pub title: String,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWorkspace {
    pub folders: Vec<CanvasFolder>,
    pub canvases: Vec<CanvasProject>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWorkflow {
    pub id: String,
    pub title: String,
    pub graph_json: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasCreateInput {
    pub title: String,
    #[serde(default)]
    pub folder_id: Option<String>,
    #[serde(default)]
    pub graph_json: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CanvasAction {
    Trash,
    Restore,
    Purge,
    Move { folder_id: String },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FolderAction {
    Create { title: String },
    Rename { id: String, title: String },
    Trash { id: String },
    Restore { id: String },
    Purge { id: String },
}

fn row_to_canvas(row: &Row) -> rusqlite::Result<CanvasProject> {
    Ok(CanvasProject {
        id: row.get("id")?,
        title: row.get("title")?,
        folder_id: row.get::<_, Option<String>>("folder_id")?.unwrap_or_else(|| "default".into()),
        deleted_at: row.get("deleted_at")?,
        graph_json: row.get("graph_json")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn row_to_folder(row: &Row) -> rusqlite::Result<CanvasFolder> {
    Ok(CanvasFolder {
        id: row.get("id")?,
        title: row.get("title")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn row_to_workflow(row: &Row) -> rusqlite::Result<CanvasWorkflow> {
    Ok(CanvasWorkflow {
        id: row.get("id")?,
        title: row.get("title")?,
        graph_json: row.get("graph_json")?,
    })
}

fn clean_title(title: &str, field: &str) -> AppResult<String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(AppError::Invalid(format!("{field}不能为空")));
    }
    Ok(trimmed.to_string())
}

pub fn workspace(conn: &Connection) -> AppResult<CanvasWorkspace> {
    let mut folder_stmt =
        conn.prepare("SELECT id, title, deleted_at FROM canvas_folders ORDER BY created_at, rowid")?;
    let folders = folder_stmt
        .query_map([], row_to_folder)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut canvas_stmt = conn.prepare(
        "SELECT id, title, folder_id, deleted_at, graph_json, created_at, updated_at
         FROM canvases ORDER BY updated_at DESC, rowid DESC",
    )?;
    let canvases = canvas_stmt
        .query_map([], row_to_canvas)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    Ok(CanvasWorkspace { folders, canvases })
}

pub fn list(conn: &Connection) -> AppResult<Vec<CanvasProject>> {
    Ok(workspace(conn)?.canvases)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<CanvasProject> {
    conn.query_row(
        "SELECT id, title, folder_id, deleted_at, graph_json, created_at, updated_at
         FROM canvases WHERE id = ?1",
        params![id],
        row_to_canvas,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("画布 {id}")))
}

pub fn create(conn: &Connection, id: &str, input: CanvasCreateInput) -> AppResult<CanvasProject> {
    let title = clean_title(&input.title, "画布名称")?;
    let folder_id = input
        .folder_id
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "default".into());
    let graph = input.graph_json.unwrap_or_else(|| "{}".into());
    let ts = now();
    conn.execute(
        "INSERT INTO canvases (id, title, folder_id, deleted_at, graph_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?5)",
        params![id, title, folder_id, graph, ts],
    )?;
    get(conn, id)
}

pub fn rename(conn: &Connection, id: &str, title: &str) -> AppResult<CanvasProject> {
    let title = clean_title(title, "画布名称")?;
    let changed = conn.execute(
        "UPDATE canvases SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, title, now()],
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

pub fn trash_canvases(conn: &mut Connection, ids: &[String]) -> AppResult<()> {
    let tx = conn.transaction()?;
    let deleted_at = now();
    {
        let mut update = tx.prepare(
            "UPDATE canvases SET deleted_at = ?2
             WHERE id = ?1 AND deleted_at IS NULL
             AND folder_id IN (SELECT id FROM canvas_folders WHERE deleted_at IS NULL)",
        )?;
        for id in ids {
            if update.execute(params![id, deleted_at])? == 0 {
                return Err(AppError::NotFound("画布列表已变化，请刷新后重试".into()));
            }
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn canvas_action(conn: &Connection, id: &str, action: CanvasAction) -> AppResult<()> {
    get(conn, id)?;
    match action {
        CanvasAction::Trash => {
            conn.execute(
                "UPDATE canvases SET deleted_at = ?2 WHERE id = ?1",
                params![id, now()],
            )?;
        }
        CanvasAction::Restore => {
            conn.execute(
                "UPDATE canvases SET deleted_at = NULL WHERE id = ?1",
                params![id],
            )?;
        }
        CanvasAction::Purge => {
            conn.execute("DELETE FROM canvases WHERE id = ?1", params![id])?;
        }
        CanvasAction::Move { folder_id } => {
            let exists: Option<String> = conn
                .query_row(
                    "SELECT id FROM canvas_folders WHERE id = ?1",
                    params![folder_id],
                    |row| row.get(0),
                )
                .optional()?;
            if exists.is_none() {
                return Err(AppError::NotFound(format!("项目 {folder_id}")));
            }
            conn.execute(
                "UPDATE canvases SET folder_id = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, folder_id, now()],
            )?;
        }
    }
    Ok(())
}

pub fn folder_action(conn: &Connection, action: FolderAction) -> AppResult<Option<String>> {
    match action {
        FolderAction::Create { title } => {
            let title = clean_title(&title, "项目名称")?;
            let id = format!("folder-{}", uuid::Uuid::new_v4());
            conn.execute(
                "INSERT INTO canvas_folders (id, title, created_at, deleted_at) VALUES (?1, ?2, ?3, NULL)",
                params![id, title, now()],
            )?;
            Ok(Some(id))
        }
        FolderAction::Rename { id, title } => {
            let title = clean_title(&title, "项目名称")?;
            let changed = conn.execute(
                "UPDATE canvas_folders SET title = ?2 WHERE id = ?1",
                params![id, title],
            )?;
            if changed == 0 {
                return Err(AppError::NotFound(format!("项目 {id}")));
            }
            Ok(None)
        }
        FolderAction::Trash { id } => {
            if id == "default" {
                return Err(AppError::Invalid("默认项目不能删除".into()));
            }
            conn.execute(
                "UPDATE canvas_folders SET deleted_at = ?2 WHERE id = ?1",
                params![id, now()],
            )?;
            Ok(None)
        }
        FolderAction::Restore { id } => {
            conn.execute(
                "UPDATE canvas_folders SET deleted_at = NULL WHERE id = ?1",
                params![id],
            )?;
            Ok(None)
        }
        FolderAction::Purge { id } => {
            if id == "default" {
                return Err(AppError::Invalid("默认项目不能删除".into()));
            }
            let remaining: i64 = conn.query_row(
                "SELECT COUNT(*) FROM canvases WHERE folder_id = ?1",
                params![id],
                |row| row.get(0),
            )?;
            if remaining > 0 {
                return Err(AppError::State("项目内还有画布，请先移走或彻底删除".into()));
            }
            conn.execute("DELETE FROM canvas_folders WHERE id = ?1", params![id])?;
            Ok(None)
        }
    }
}

pub fn list_workflows(conn: &Connection) -> AppResult<Vec<CanvasWorkflow>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, graph_json FROM canvas_workflows ORDER BY created_at DESC, rowid DESC",
    )?;
    let rows = stmt.query_map([], row_to_workflow)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn save_workflow(conn: &Connection, id: &str, title: &str, graph_json: &str) -> AppResult<()> {
    let title = clean_title(title, "工作流名称")?;
    conn.execute(
        "INSERT INTO canvas_workflows (id, title, graph_json, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, title, graph_json, now()],
    )?;
    Ok(())
}

pub fn delete_workflow(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM canvas_workflows WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("工作流 {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn create_input(title: &str) -> CanvasCreateInput {
        CanvasCreateInput {
            title: title.into(),
            folder_id: None,
            graph_json: None,
        }
    }

    #[test]
    fn batch_trash_is_atomic_and_recoverable() {
        let mut conn = open_in_memory().unwrap();
        for id in ["a", "b", "c"] {
            create(&conn, id, create_input(id)).unwrap();
        }
        assert!(trash_canvases(&mut conn, &["a".into(), "missing".into()]).is_err());
        assert!(get(&conn, "a").unwrap().deleted_at.is_none());
        trash_canvases(&mut conn, &["a".into(), "b".into()]).unwrap();
        for id in ["a", "b"] {
            assert!(get(&conn, id).unwrap().deleted_at.is_some());
        }
        assert!(get(&conn, "c").unwrap().deleted_at.is_none());
        canvas_action(&conn, "a", CanvasAction::Restore).unwrap();
        assert!(get(&conn, "a").unwrap().deleted_at.is_none());
    }

    #[test]
    fn canvas_lifecycle_and_trash() {
        let conn = open_in_memory().unwrap();
        let c = create(&conn, "c1", create_input(" 春季礼盒 ")).unwrap();
        assert_eq!(c.title, "春季礼盒");
        assert_eq!(c.folder_id, "default");
        assert!(c.deleted_at.is_none());

        let renamed = rename(&conn, "c1", "母亲节礼盒").unwrap();
        assert_eq!(renamed.title, "母亲节礼盒");

        let saved = save_graph(&conn, "c1", r#"{"nodes":[]}"#).unwrap();
        assert_eq!(saved.graph_json, r#"{"nodes":[]}"#);

        canvas_action(&conn, "c1", CanvasAction::Trash).unwrap();
        assert!(get(&conn, "c1").unwrap().deleted_at.is_some());
        canvas_action(&conn, "c1", CanvasAction::Restore).unwrap();
        assert!(get(&conn, "c1").unwrap().deleted_at.is_none());
        canvas_action(&conn, "c1", CanvasAction::Purge).unwrap();
        assert!(get(&conn, "c1").is_err());
    }

    #[test]
    fn folders_and_move() {
        let conn = open_in_memory().unwrap();
        let folder = folder_action(&conn, FolderAction::Create { title: "春季".into() })
            .unwrap()
            .unwrap();
        let canvas = create(&conn, "c1", create_input("礼盒")).unwrap();

        canvas_action(&conn, "c1", CanvasAction::Move { folder_id: folder.clone() }).unwrap();
        assert_eq!(get(&conn, "c1").unwrap().folder_id, folder);

        let ws = workspace(&conn).unwrap();
        assert!(ws.folders.iter().any(|f| f.title == "春季"));
        assert_eq!(ws.canvases.len(), 1);

        assert!(folder_action(&conn, FolderAction::Purge { id: folder.clone() }).is_err());
        canvas_action(&conn, "c1", CanvasAction::Purge).unwrap();
        folder_action(&conn, FolderAction::Purge { id: folder }).unwrap();
        assert_eq!(workspace(&conn).unwrap().folders.len(), 1);
        let _ = canvas.id;
    }

    #[test]
    fn workflows_roundtrip() {
        let conn = open_in_memory().unwrap();
        save_workflow(&conn, "w1", " 我的工作流 ", r#"{"nodes":[]}"#).unwrap();
        let list = list_workflows(&conn).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "我的工作流");
        delete_workflow(&conn, "w1").unwrap();
        assert!(list_workflows(&conn).unwrap().is_empty());
    }

    #[test]
    fn rejects_empty_titles() {
        let conn = open_in_memory().unwrap();
        assert!(create(&conn, "c1", create_input("   ")).is_err());
        assert!(folder_action(&conn, FolderAction::Create { title: " ".into() }).is_err());
    }
}
