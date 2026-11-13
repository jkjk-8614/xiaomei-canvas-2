use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Transport {
    Http,
    Dreamina,
    Codex,
    Antigravity,
}

impl Transport {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Http => "http",
            Self::Dreamina => "dreamina",
            Self::Codex => "codex",
            Self::Antigravity => "antigravity",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub transport: Transport,
    pub models: Vec<String>,
    pub has_key: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    pub name: String,
    pub base_url: String,
    pub models: Vec<String>,
}

fn row_to_provider(row: &Row) -> rusqlite::Result<Provider> {
    let models_text: String = row.get("models")?;
    let models: Vec<String> = serde_json::from_str(&models_text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(Provider {
        id: row.get("id")?,
        name: row.get("name")?,
        base_url: row.get("base_url")?,
        transport: match row.get::<_, String>("transport")?.as_str() {
            "dreamina" => Transport::Dreamina,
            "codex" => Transport::Codex,
            "antigravity" => Transport::Antigravity,
            _ => Transport::Http,
        },
        models,
        has_key: row.get::<_, i64>("has_key")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn validate(input: &ProviderInput) -> AppResult<()> {
    if input.name.trim().is_empty() {
        return Err(AppError::Invalid("平台名称不能为空".into()));
    }
    let url = reqwest::Url::parse(input.base_url.trim())
        .map_err(|_| AppError::Invalid("请输入有效的 HTTP 或 HTTPS 请求地址".into()))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none()
        || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some()
    {
        return Err(AppError::Invalid("请求地址须使用 HTTP 或 HTTPS，且不含凭据、查询参数或片段".into()));
    }
    if input.models.iter().any(|m| m.trim().is_empty()) {
        return Err(AppError::Invalid("模型名称不能为空".into()));
    }
    Ok(())
}

fn normalized_models(models: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for m in models {
        let t = m.trim().to_string();
        if !out.contains(&t) {
            out.push(t);
        }
    }
    out
}

pub fn list(conn: &Connection) -> AppResult<Vec<Provider>> {
    let mut stmt = conn.prepare("SELECT * FROM providers ORDER BY created_at, rowid")?;
    let rows = stmt.query_map([], row_to_provider)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn ensure_default_providers(conn: &Connection) -> AppResult<()> {
    let seeded: Option<String> = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'default_providers_seeded_v1'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if seeded.is_some() {
        return Ok(());
    }
    let existing_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM providers", [], |row| row.get(0))?;
    if existing_count == 0 {
        let defaults: &[(&str, &str, &str, &str, &[&str])] = &[
            (
                "preset-6789api",
                "6789API",
                "https://www.6789api.top",
                "http",
                &["gpt-image-1", "gemini-2.5-flash", "gpt-4o"],
            ),
            (
                "preset-comfly",
                "comfly",
                "https://ai.comfly.org",
                "http",
                &["gpt-image-1", "flux-kontext-pro", "gpt-4o"],
            ),
            (
                "antigravity",
                "Antigravity CLI",
                "",
                "antigravity",
                &["gemini-3.8-flash-high", "gemini-2.5-pro"],
            ),
            (
                "codex",
                "GPT CLI",
                "",
                "codex",
                &["gpt-5-codex", "o4-mini"],
            ),
            (
                "preset-openrouter",
                "openrouter",
                "https://openrouter.ai/api/v1",
                "http",
                &["openai/gpt-4o", "google/gemini-2.5-pro"],
            ),
            (
                "preset-qianwen",
                "千问",
                "https://maas.qianwenaiapi.com/compatible-mode/v1",
                "http",
                &["qwen-vl-max", "qwen-plus"],
            ),
            (
                "preset-soon",
                "soon",
                "https://api.soonstudio.ai/v1",
                "http",
                &["gpt-image-1"],
            ),
            (
                "preset-scnet",
                "超算互联网",
                "https://api.scnet.cn/api/llm/v1",
                "http",
                &["DeepSeek-R1", "Qwen2.5-VL-72B"],
            ),
            (
                "preset-amd",
                "amd",
                "https://developer.amd.com.cn/radeon/api/v1",
                "http",
                &["DeepSeek-R1"],
            ),
            (
                "preset-inferx",
                "inferx",
                "https://model.inferx.net/endpoints/v1",
                "http",
                &["DeepSeek-V3"],
            ),
            (
                "dreamina",
                "即梦 CLI",
                "",
                "dreamina",
                &["jimeng-3.0"],
            ),
        ];
        let base_ts = now();
        for (idx, (id, name, url, transport, models)) in defaults.iter().enumerate() {
            let ts = base_ts + idx as i64;
            conn.execute(
                "INSERT OR IGNORE INTO providers (id, name, base_url, transport, models, has_key, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
                params![
                    id,
                    name,
                    url,
                    transport,
                    serde_json::to_string(models).unwrap_or_else(|_| "[]".into()),
                    ts
                ],
            )?;
        }
    }
    conn.execute(
        "INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES ('default_providers_seeded_v1', '1', ?1)",
        params![now()],
    )?;
    Ok(())
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Provider> {
    conn.query_row("SELECT * FROM providers WHERE id = ?1", params![id], row_to_provider)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("平台 {id}")))
}

pub fn create(conn: &Connection, id: &str, input: ProviderInput) -> AppResult<Provider> {
    validate(&input)?;
    let models = normalized_models(&input.models);
    let ts = now();
    conn.execute(
        "INSERT INTO providers (id, name, base_url, models, has_key, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
        params![
            id,
            input.name.trim(),
            input.base_url.trim(),
            serde_json::to_string(&models).unwrap_or_else(|_| "[]".into()),
            ts
        ],
    )?;
    get(conn, id)
}

pub fn update(conn: &Connection, id: &str, input: ProviderInput) -> AppResult<Provider> {
    let current = get(conn, id)?;
    if current.transport == Transport::Http {
        validate(&input)?;
    } else if input.name.trim().is_empty() {
        return Err(AppError::Invalid("平台名称不能为空".into()));
    }
    let models = normalized_models(&input.models);
    let base = if current.transport == Transport::Http { input.base_url.trim() } else { "" };
    let changed = conn.execute(
        "UPDATE providers SET name = ?2, base_url = ?3, models = ?4, updated_at = ?5 WHERE id = ?1",
        params![
            id,
            input.name.trim(),
            base,
            serde_json::to_string(&models).unwrap_or_else(|_| "[]".into()),
            now()
        ],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("平台 {id}")));
    }
    get(conn, id)
}

pub fn enable_cli(conn: &Connection, transport: Transport, name: &str, models: &[&str]) -> AppResult<Provider> {
    if transport == Transport::Http {
        return Err(AppError::Invalid("请选择 CLI 平台".into()));
    }
    let kind = transport.as_str();
    conn.execute(
        "INSERT INTO providers (id, name, base_url, transport, models, created_at, updated_at)
         VALUES (?1, ?2, '', ?1, ?3, ?4, ?4)
         ON CONFLICT(id) DO NOTHING",
        params![kind, name, serde_json::to_string(models).unwrap(), now()],
    )?;
    get(conn, kind)
}

pub fn set_has_key(conn: &Connection, id: &str, has_key: bool) -> AppResult<Provider> {
    let changed = conn.execute(
        "UPDATE providers SET has_key = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, has_key as i64, now()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("平台 {id}")));
    }
    get(conn, id)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM providers WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("平台 {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn input(name: &str, url: &str) -> ProviderInput {
        ProviderInput {
            name: name.into(),
            base_url: url.into(),
            models: vec!["m1".into(), " m1 ".into(), "m2".into()],
        }
    }

    #[test]
    fn create_list_update_delete() {
        let conn = open_in_memory().unwrap();
        let p = create(&conn, "p1", input("平台A", "https://api.example.com")).unwrap();
        assert_eq!(p.models, vec!["m1", "m2"]);
        assert!(!p.has_key);

        let p = set_has_key(&conn, "p1", true).unwrap();
        assert!(p.has_key);

        let p = update(&conn, "p1", input("平台B", "http://localhost:8080")).unwrap();
        assert_eq!(p.name, "平台B");
        assert!(p.has_key);

        assert_eq!(list(&conn).unwrap().len(), 1);
        delete(&conn, "p1").unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }

    #[test]
    fn rejects_bad_input() {
        let conn = open_in_memory().unwrap();
        assert!(create(&conn, "x", input("  ", "https://a")).is_err());
        assert!(create(&conn, "x", input("a", "ftp://a")).is_err());
        assert!(get(&conn, "missing").is_err());
    }
}
