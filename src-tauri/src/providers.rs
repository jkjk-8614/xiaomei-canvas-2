use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub base_url: String,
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
    let url = input.base_url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(AppError::Invalid("接口地址必须以 http:// 或 https:// 开头".into()));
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
    let mut stmt = conn.prepare("SELECT * FROM providers ORDER BY created_at, name")?;
    let rows = stmt.query_map([], row_to_provider)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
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
    validate(&input)?;
    let models = normalized_models(&input.models);
    let changed = conn.execute(
        "UPDATE providers SET name = ?2, base_url = ?3, models = ?4, updated_at = ?5 WHERE id = ?1",
        params![
            id,
            input.name.trim(),
            input.base_url.trim(),
            serde_json::to_string(&models).unwrap_or_else(|_| "[]".into()),
            now()
        ],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("平台 {id}")));
    }
    get(conn, id)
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
