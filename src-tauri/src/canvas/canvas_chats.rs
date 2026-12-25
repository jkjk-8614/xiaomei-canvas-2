use crate::{
    commands::{AppState, lock},
    error::{AppError, AppResult},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use uuid::Uuid;

fn history(
    conn: &Connection,
    canvas: &str,
    select: Option<String>,
    create: bool,
) -> AppResult<Value> {
    let tx = conn.unchecked_transaction()?;
    let result = load_history(&tx, canvas, select, create)?;
    tx.commit()?;
    Ok(result)
}

fn delete_chat(conn: &Connection, canvas: &str, id: &str, active: String) -> AppResult<Value> {
    let tx = conn.unchecked_transaction()?;
    if tx.execute(
        "DELETE FROM canvas_codex_chats WHERE canvas_id=?1 AND id=?2",
        params![canvas, id],
    )? != 1 {
        return Err(AppError::NotFound("当前画布的对话".into()));
    }
    let select = (active != id).then_some(active);
    let result = load_history(&tx, canvas, select, false)?;
    tx.commit()?;
    Ok(result)
}

fn load_history(
    conn: &Connection,
    canvas: &str,
    select: Option<String>,
    create: bool,
) -> AppResult<Value> {
    let now = chrono::Utc::now().timestamp_millis();
    let recent: Option<(String,i64)> = conn.query_row(
        "SELECT id,opened FROM canvas_codex_chats WHERE canvas_id=?1 ORDER BY opened DESC LIMIT 1",
        [canvas], |r| Ok((r.get(0)?,r.get(1)?))).optional()?;
    let opened = recent.as_ref().map_or(now, |(_, last)| now.max(last + 1));
    let active = if let Some(id) = select {
        id
    } else if create || recent.is_none() {
        let blank = conn.query_row(
            "SELECT id FROM canvas_codex_chats WHERE canvas_id=?1 AND messages='[]' AND draft='' LIMIT 1",
            [canvas], |r| r.get::<_,String>(0)).optional()?;
        if let Some(id) = blank {
            id
        } else {
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO canvas_codex_chats(id,canvas_id,updated,opened) VALUES (?1,?2,?3,?4)",
                params![id, canvas, now, opened],
            )?;
            id
        }
    } else {
        recent.unwrap().0
    };
    let (messages, draft): (String, String) = conn.query_row(
        "SELECT messages,draft FROM canvas_codex_chats WHERE canvas_id=?1 AND id=?2",
        params![canvas, active],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let items: Vec<Value> = serde_json::from_str(&messages)
        .map_err(|_| AppError::Invalid("无法读取对话记录".into()))?;
    conn.execute(
        "UPDATE canvas_codex_chats SET opened=?3 WHERE canvas_id=?1 AND id=?2",
        params![canvas, active, opened],
    )?;
    let chats=conn.prepare("SELECT id,title,updated FROM canvas_codex_chats WHERE canvas_id=?1 AND (id=?2 OR messages!='[]' OR draft!='') ORDER BY updated DESC, opened DESC")?
        .query_map(params![canvas,active], |r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"updated":r.get::<_,i64>(2)?})))?
        .collect::<Result<Vec<_>,_>>()?;
    Ok(json!({"active":active,"messages":items,"draft":draft,"chats":chats}))
}

fn save(
    conn: &Connection,
    canvas: &str,
    id: &str,
    messages: Vec<Value>,
    draft: String,
) -> AppResult<()> {
    let title: String = messages
        .iter()
        .find(|m| m["from"] == "user")
        .and_then(|m| m["text"].as_str())
        .unwrap_or(&draft)
        .trim()
        .chars()
        .take(48)
        .collect();
    let changed=conn.execute("UPDATE canvas_codex_chats SET title=?3, messages=?4, draft=?5, updated=?6 WHERE canvas_id=?1 AND id=?2",
        params![canvas,id,title,Value::Array(messages).to_string(),draft,chrono::Utc::now().timestamp_millis()])?;
    if changed != 1 {
        return Err(AppError::NotFound("当前画布的对话".into()));
    }
    Ok(())
}

#[tauri::command]
pub fn canvas_codex_history(
    state: tauri::State<AppState>,
    canvas_id: String,
    select: Option<String>,
    create: bool,
) -> AppResult<Value> {
    let conn = lock(&state)?;
    history(&conn, &canvas_id, select, create)
}

#[tauri::command]
pub fn canvas_codex_delete_chat(
    state: tauri::State<AppState>,
    canvas_id: String,
    chat_id: String,
    active: String,
) -> AppResult<Value> {
    let conn = lock(&state)?;
    delete_chat(&conn, &canvas_id, &chat_id, active)
}

#[tauri::command]
pub fn canvas_codex_save(
    state: tauri::State<AppState>,
    canvas_id: String,
    chat_id: String,
    messages: Vec<Value>,
    draft: String,
) -> AppResult<()> {
    let conn = lock(&state)?;
    save(&conn, &canvas_id, &chat_id, messages, draft)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delete_is_scoped_and_restores_or_replaces_the_active_chat() {
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute("INSERT INTO canvases(id,title,graph_json,created_at,updated_at) VALUES('a','test','{}',0,0)", []).unwrap();
        let create = |draft: &str| {
            let chat = history(&conn, "a", None, true).unwrap();
            let id = chat["active"].as_str().unwrap().to_owned();
            save(&conn, "a", &id, vec![], draft.into()).unwrap();
            id
        };
        let first = create("保留");
        let second = create("旧对话");
        let third = create("当前");
        assert!(delete_chat(&conn, "b", &second, third.clone()).is_err());
        assert!(delete_chat(&conn, "a", &second, "missing".into()).is_err());
        let kept = delete_chat(&conn, "a", &second, third.clone()).unwrap();
        assert_eq!(kept["active"], third);
        assert_eq!(kept["chats"].as_array().unwrap().len(), 2);
        let restored = delete_chat(&conn, "a", &third, third.clone()).unwrap();
        assert_eq!(restored["active"], first);
        assert_eq!(restored["draft"], "保留");
        let blank = delete_chat(&conn, "a", &first, first.clone()).unwrap();
        assert_ne!(blank["active"], first);
        assert_eq!(blank["draft"], "");
        assert_eq!(blank["messages"], json!([]));
        assert!(save(&conn, "a", &first, vec![], "迟到".into()).is_err());
        assert_eq!(history(&conn, "a", None, false).unwrap(), blank);
    }

    #[test]
    fn restores_last_selected_per_canvas_and_cascades_delete() {
        let conn = crate::db::open_in_memory().unwrap();
        for id in ["a", "b"] {
            conn.execute("INSERT INTO canvases(id,title,graph_json,created_at,updated_at) VALUES(?1,'test','{}',0,0)",[id]).unwrap();
        }
        let open = |canvas, create| history(&conn, canvas, None, create).unwrap();
        let a = open("a", false);
        let id = a["active"].as_str().unwrap();
        assert_eq!(open("a", true)["active"], id);
        let messages = vec![json!({"id":"1","from":"user","text":"第一轮"})];
        save(&conn, "a", id, messages.clone(), "草稿".into()).unwrap();
        assert_ne!(open("a", true)["active"], id);
        assert!(save(&conn, "b", id, vec![], String::new()).is_err());
        assert!(history(&conn, "b", Some(id.into()), false).is_err());
        assert_eq!(open("b", false)["chats"].as_array().unwrap().len(), 1);
        history(&conn, "a", Some(id.into()), false).unwrap();
        let restored = open("a", false);
        assert_eq!(restored["messages"], json!(messages));
        assert_eq!(restored["draft"], "草稿");
        conn.execute("DELETE FROM canvases WHERE id='a'", [])
            .unwrap();
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM canvas_codex_chats", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
