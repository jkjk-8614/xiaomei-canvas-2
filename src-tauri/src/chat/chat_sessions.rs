use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const DEFAULT_GROUP: &str = "未分组";
pub const NEW_SESSION_TITLE: &str = "新会话";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: String,
    pub title: String,
    pub group_name: String,
    pub provider_id: String,
    pub model: String,
    pub system_prompt: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatUsage {
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub total_tokens: i64,
}

impl ChatUsage {
    pub fn add(&mut self, other: &ChatUsage) {
        self.prompt_tokens += other.prompt_tokens;
        self.completion_tokens += other.completion_tokens;
        self.total_tokens += other.total_tokens;
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub seq: i64,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub status: String,
    pub error: Option<String>,
    pub model: String,
    pub provider_id: String,
    pub attachments: Vec<String>,
    pub usage: ChatUsage,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HistoryMessage {
    pub role: String,
    pub content: String,
    pub attachments: Vec<String>,
}

fn row_to_session(row: &Row<'_>) -> rusqlite::Result<ChatSession> {
    Ok(ChatSession {
        id: row.get("id")?,
        title: row.get("title")?,
        group_name: row.get("group_name")?,
        provider_id: row.get("provider_id")?,
        model: row.get("model")?,
        system_prompt: row.get("system_prompt")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn row_to_message(row: &Row<'_>) -> rusqlite::Result<ChatMessage> {
    let attachments_text: String = row.get("attachments")?;
    let usage_text: String = row.get("usage")?;
    Ok(ChatMessage {
        id: row.get("id")?,
        seq: row.get("seq")?,
        session_id: row.get("session_id")?,
        role: row.get("role")?,
        content: row.get("content")?,
        status: row.get("status")?,
        error: row.get("error")?,
        model: row.get("model")?,
        provider_id: row.get("provider_id")?,
        attachments: serde_json::from_str(&attachments_text).unwrap_or_default(),
        usage: serde_json::from_str(&usage_text).unwrap_or_default(),
        created_at: row.get("created_at")?,
    })
}

fn require(conn: &Connection, id: &str) -> AppResult<ChatSession> {
    conn.query_row(
        "SELECT * FROM chat_sessions WHERE id = ?1 AND deleted_at IS NULL",
        params![id],
        row_to_session,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("会话 {id}")))
}

pub fn get(conn: &Connection, id: &str) -> AppResult<ChatSession> {
    require(conn, id)
}

pub fn list(conn: &Connection) -> AppResult<Vec<ChatSession>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM chat_sessions WHERE deleted_at IS NULL ORDER BY updated_at DESC, rowid DESC",
    )?;
    let rows = stmt.query_map([], row_to_session)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn create(conn: &Connection, provider_id: &str, model: &str) -> AppResult<ChatSession> {
    let id = uuid::Uuid::new_v4().to_string();
    let ts = crate::db::now();
    conn.execute(
        "INSERT INTO chat_sessions
            (id, title, group_name, provider_id, model, system_prompt, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, '', ?6, ?6, NULL)",
        params![id, NEW_SESSION_TITLE, DEFAULT_GROUP, provider_id, model, ts],
    )?;
    require(conn, &id)
}

pub fn rename(conn: &Connection, id: &str, title: &str) -> AppResult<ChatSession> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(AppError::Invalid("会话标题不能为空".into()));
    }
    let ts = crate::db::now();
    conn.execute(
        "UPDATE chat_sessions SET title = ?2, updated_at = ?3 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, trimmed, ts],
    )?;
    require(conn, id)
}

pub fn update_model(
    conn: &Connection,
    id: &str,
    provider_id: &str,
    model: &str,
) -> AppResult<ChatSession> {
    if provider_id.trim().is_empty() {
        return Err(AppError::Invalid("请选择对话平台".into()));
    }
    if model.trim().is_empty() {
        return Err(AppError::Invalid("请选择对话模型".into()));
    }
    conn.execute(
        "UPDATE chat_sessions SET provider_id = ?2, model = ?3, updated_at = ?4
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, provider_id.trim(), model.trim(), crate::db::now()],
    )?;
    require(conn, id)
}

pub fn update_system_prompt(
    conn: &Connection,
    id: &str,
    prompt: &str,
) -> AppResult<ChatSession> {
    conn.execute(
        "UPDATE chat_sessions SET system_prompt = ?2, updated_at = ?3
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, prompt, crate::db::now()],
    )?;
    require(conn, id)
}

pub fn update_target(
    conn: &Connection,
    message_id: &str,
    provider_id: &str,
    model: &str,
) -> AppResult<()> {
    conn.execute(
        "UPDATE chat_messages SET provider_id = ?2, model = ?3 WHERE id = ?1",
        params![message_id, provider_id, model],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    require(conn, id)?;
    conn.execute("DELETE FROM chat_messages WHERE session_id = ?1", params![id])?;
    conn.execute("DELETE FROM chat_sessions WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn messages(conn: &Connection, session_id: &str) -> AppResult<Vec<ChatMessage>> {
    require(conn, session_id)?;
    let mut stmt = conn.prepare(
        "SELECT * FROM chat_messages WHERE session_id = ?1 ORDER BY seq ASC",
    )?;
    let rows = stmt.query_map(params![session_id], row_to_message)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn next_seq(conn: &Connection, session_id: &str) -> i64 {
    conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE session_id = ?1",
        params![session_id],
        |row| row.get(0),
    )
    .unwrap_or(1)
}

pub fn append(
    conn: &Connection,
    session_id: &str,
    role: &str,
    content: &str,
    provider_id: &str,
    model: &str,
    attachments: &[String],
    status: &str,
) -> AppResult<ChatMessage> {
    let id = uuid::Uuid::new_v4().to_string();
    let seq = next_seq(conn, session_id);
    let attachments_json =
        serde_json::to_string(attachments).map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO chat_messages
            (id, seq, session_id, role, content, status, error, model, provider_id, attachments, usage, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9, '{}', ?10)",
        params![
            id,
            seq,
            session_id,
            role,
            content,
            status,
            model,
            provider_id,
            attachments_json,
            crate::db::now()
        ],
    )?;
    let message = conn.query_row(
        "SELECT * FROM chat_messages WHERE id = ?1",
        params![id],
        row_to_message,
    )?;
    Ok(message)
}

pub fn set_status(
    conn: &Connection,
    message_id: &str,
    status: &str,
    error: Option<&str>,
) -> AppResult<()> {
    conn.execute(
        "UPDATE chat_messages SET status = ?2, error = ?3 WHERE id = ?1",
        params![message_id, status, error],
    )?;
    Ok(())
}

pub fn finish(
    conn: &Connection,
    message_id: &str,
    content: &str,
    status: &str,
    error: Option<&str>,
    usage: &ChatUsage,
) -> AppResult<ChatMessage> {
    let usage_json =
        serde_json::to_string(usage).map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "UPDATE chat_messages SET content = ?2, status = ?3, error = ?4, usage = ?5 WHERE id = ?1",
        params![message_id, content, status, error, usage_json],
    )?;
    message(conn, message_id)
}

pub fn message(conn: &Connection, message_id: &str) -> AppResult<ChatMessage> {
    conn.query_row(
        "SELECT * FROM chat_messages WHERE id = ?1",
        params![message_id],
        row_to_message,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("消息 {message_id}")))
}

pub fn reset_for_retry(conn: &Connection, message_id: &str) -> AppResult<ChatMessage> {
    let current = message(conn, message_id)?;
    if current.role != "assistant" {
        return Err(AppError::Invalid("只能重试助手消息".into()));
    }
    conn.execute(
        "UPDATE chat_messages SET content = '', status = 'streaming', error = NULL, usage = '{}'
         WHERE id = ?1",
        params![message_id],
    )?;
    message(conn, message_id)
}

/// 请求上下文：包含当前用户消息之前的所有有效对话，跳过失败的助手占位。
pub fn history_before(conn: &Connection, session_id: &str, seq: i64) -> AppResult<Vec<HistoryMessage>> {
    let mut stmt = conn.prepare(
        "SELECT role, content, attachments, status FROM chat_messages
         WHERE session_id = ?1 AND seq < ?2 ORDER BY seq ASC",
    )?;
    let rows = stmt.query_map(params![session_id, seq], |row| {
        let role: String = row.get("role")?;
        let content: String = row.get("content")?;
        let attachments: String = row.get("attachments")?;
        let status: String = row.get("status")?;
        Ok((role, content, attachments, status))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (role, content, attachments, status) = row?;
        if role == "assistant" && status != "done" {
            continue;
        }
        if content.trim().is_empty() {
            continue;
        }
        let attachments: Vec<String> = serde_json::from_str(&attachments).unwrap_or_default();
        out.push(HistoryMessage {
            role,
            content,
            attachments,
        });
    }
    Ok(out)
}

pub fn touch(conn: &Connection, session_id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE chat_sessions SET updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![session_id, crate::db::now()],
    )?;
    Ok(())
}

pub fn auto_title(conn: &Connection, session_id: &str, first_message: &str) {
    let preview = first_message.trim();
    if preview.is_empty() {
        return;
    }
    let title: String = preview.chars().take(24).collect();
    let _ = conn.execute(
        "UPDATE chat_sessions SET title = ?2
         WHERE id = ?1 AND deleted_at IS NULL AND title = ?3",
        params![session_id, title, NEW_SESSION_TITLE],
    );
}

pub fn usage_totals(conn: &Connection, session_id: &str) -> AppResult<ChatUsage> {
    let mut stmt = conn.prepare(
        "SELECT usage FROM chat_messages WHERE session_id = ?1 AND role = 'assistant'",
    )?;
    let rows = stmt.query_map(params![session_id], |row| {
        let text: String = row.get(0)?;
        Ok(serde_json::from_str::<ChatUsage>(&text).unwrap_or_default())
    })?;
    let mut total = ChatUsage::default();
    for row in rows {
        total.add(&row?);
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn seed() -> (Connection, ChatSession) {
        let conn = open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO providers (id, name, base_url, models, has_key, created_at, updated_at)
             VALUES ('p1', '测试平台', 'https://api.example.com', '[\"m1\"]', 1, 0, 0)",
            [],
        )
        .unwrap();
        let session = create(&conn, "p1", "m1").unwrap();
        (conn, session)
    }

    #[test]
    fn creates_and_lists_sessions() {
        let (conn, session) = seed();
        assert_eq!(session.title, NEW_SESSION_TITLE);
        assert_eq!(session.group_name, DEFAULT_GROUP);
        let all = list(&conn).unwrap();
        assert_eq!(all.len(), 1);
        let renamed = rename(&conn, &session.id, "  新标题  ").unwrap();
        assert_eq!(renamed.title, "新标题");
        assert!(rename(&conn, &session.id, "   ").is_err());
    }

    #[test]
    fn appends_messages_in_order_and_tracks_usage() {
        let (conn, session) = seed();
        let user = append(&conn, &session.id, "user", "你好", "p1", "m1", &[], "done").unwrap();
        let reply = append(&conn, &session.id, "assistant", "", "p1", "m1", &[], "streaming").unwrap();
        assert!(reply.seq > user.seq);
        let usage = ChatUsage {
            prompt_tokens: 10,
            completion_tokens: 20,
            total_tokens: 30,
        };
        finish(&conn, &reply.id, "在的", "done", None, &usage).unwrap();
        let list = messages(&conn, &session.id).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].content, "在的");
        assert_eq!(usage_totals(&conn, &session.id).unwrap().total_tokens, 30);
    }

    #[test]
    fn history_skips_failed_and_empty_assistant_turns() {
        let (conn, session) = seed();
        append(&conn, &session.id, "user", "第一问", "p1", "m1", &[], "done").unwrap();
        let failed = append(&conn, &session.id, "assistant", "", "p1", "m1", &[], "failed").unwrap();
        append(&conn, &session.id, "user", "第二问", "p1", "m1", &[], "done").unwrap();
        let placeholder = append(&conn, &session.id, "assistant", "", "p1", "m1", &[], "streaming").unwrap();
        let history = history_before(&conn, &session.id, placeholder.seq).unwrap();
        assert_eq!(history.len(), 2);
        assert!(history.iter().all(|m| m.content != ""));
        assert!(history.iter().all(|m| m.role == "user"));
        assert!(history_before(&conn, &session.id, failed.seq).unwrap().len() == 1);
    }

    #[test]
    fn retry_resets_assistant_turn() {
        let (conn, session) = seed();
        let user = append(&conn, &session.id, "user", "画一个相框", "p1", "m1", &[], "done").unwrap();
        let reply = append(&conn, &session.id, "assistant", "半截", "p1", "m1", &[], "failed").unwrap();
        let reset = reset_for_retry(&conn, &reply.id).unwrap();
        assert_eq!(reset.content, "");
        assert_eq!(reset.status, "streaming");
        assert!(reset_for_retry(&conn, &user.id).is_err());
    }

    #[test]
    fn auto_title_only_replaces_placeholder() {
        let (conn, session) = seed();
        auto_title(&conn, &session.id, "天猫主图分镜脚本请按五张输出并包含标题文案与副标题卖点");
        let titled = get(&conn, &session.id).unwrap();
        assert_eq!(titled.title.chars().count(), 24);
        rename(&conn, &session.id, "自定义").unwrap();
        auto_title(&conn, &session.id, "新的内容");
        assert_eq!(get(&conn, &session.id).unwrap().title, "自定义");
    }

    #[test]
    fn delete_removes_messages() {
        let (conn, session) = seed();
        append(&conn, &session.id, "user", "你好", "p1", "m1", &[], "done").unwrap();
        delete(&conn, &session.id).unwrap();
        assert!(list(&conn).unwrap().is_empty());
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM chat_messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
        assert!(get(&conn, &session.id).is_err());
    }
}
