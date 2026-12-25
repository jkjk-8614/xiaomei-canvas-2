use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptTemplate {
    pub id: String,
    pub title: String,
    pub description: String,
    pub parameters: String,
    pub body: String,
    pub negative_body: String,
    pub category: String,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptTemplateInput {
    pub description: Option<String>,
    pub parameters: Option<String>,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub negative_body: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub favorite: Option<bool>,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn row_to_template(row: &Row) -> rusqlite::Result<PromptTemplate> {
    let tags_text: String = row.get("tags")?;
    let tags: Vec<String> = serde_json::from_str(&tags_text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(PromptTemplate {
        description: row.get("description")?,
        parameters: row.get("parameters")?,
        id: row.get("id")?,
        title: row.get("title")?,
        body: row.get("body")?,
        negative_body: row.get::<_, Option<String>>("negative_body")?.unwrap_or_default(),
        category: row.get::<_, Option<String>>("category")?.unwrap_or_default(),
        favorite: row.get::<_, Option<bool>>("favorite")?.unwrap_or(false),
        tags,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn validate(input: &PromptTemplateInput) -> AppResult<()> {
    if input.title.trim().is_empty() {
        return Err(AppError::Invalid("模板标题不能为空".into()));
    }
    if input.body.trim().is_empty() {
        return Err(AppError::Invalid("模板正文不能为空".into()));
    }
    Ok(())
}

fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let trimmed = t.trim().to_string();
        if !trimmed.is_empty() && !out.contains(&trimmed) {
            out.push(trimmed);
        }
    }
    out
}

pub fn list(conn: &Connection) -> AppResult<Vec<PromptTemplate>> {
    let mut stmt =
        conn.prepare("SELECT * FROM prompt_templates ORDER BY updated_at DESC, title ASC")?;
    let rows = stmt.query_map([], row_to_template)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<PromptTemplate> {
    conn.query_row(
        "SELECT * FROM prompt_templates WHERE id = ?1",
        params![id],
        row_to_template,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("提示词模板 {id}")))
}

pub fn create(
    conn: &Connection,
    id: &str,
    input: PromptTemplateInput,
) -> AppResult<PromptTemplate> {
    validate(&input)?;
    let tags = normalize_tags(&input.tags);
    let ts = now();
    conn.execute(
        "INSERT INTO prompt_templates (id, title, body, negative_body, category, favorite, tags, created_at, updated_at, description, parameters)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10)",
        params![
            id,
            input.title.trim(),
            input.body.trim(),
            input.negative_body.trim(),
            input.category.trim(),
            input.favorite.unwrap_or(false),
            serde_json::to_string(&tags).unwrap_or_else(|_| "[]".into()),
            ts, input.description.unwrap_or_default(), input.parameters.unwrap_or_default()
        ],
    )?;
    get(conn, id)
}

pub fn update(
    conn: &Connection,
    id: &str,
    input: PromptTemplateInput,
) -> AppResult<PromptTemplate> {
    validate(&input)?;
    let tags = normalize_tags(&input.tags);
    let changed = conn.execute(
        "UPDATE prompt_templates
         SET title = ?2, body = ?3, negative_body = ?4, category = ?5,
             favorite = COALESCE(?6, favorite), tags = ?7, updated_at = ?8,
             description = COALESCE(?9, description), parameters = COALESCE(?10, parameters)
         WHERE id = ?1",
        params![
            id,
            input.title.trim(),
            input.body.trim(),
            input.negative_body.trim(),
            input.category.trim(),
            input.favorite,
            serde_json::to_string(&tags).unwrap_or_else(|_| "[]".into()),
            now(), input.description, input.parameters
        ],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("提示词模板 {id}")));
    }
    get(conn, id)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM prompt_templates WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("提示词模板 {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    #[test]
    fn crud_prompt_templates() {
        let conn = open_in_memory().unwrap();
        let created = create(
            &conn,
            "pt1",
            PromptTemplateInput {
                description: Some("说明".into()),
                parameters: Some("{}".into()),
                title: " 电商白底主图 ".into(),
                body: "纯白背景，柔和棚拍光，高清细节".into(),
                negative_body: "杂乱水印、畸变".into(),
                category: "电商视觉".into(),
                favorite: Some(true),
                tags: vec!["电商".into(), " 电商 ".into(), "主图".into()],
            },
        )
        .unwrap();
        assert_eq!(created.title, "电商白底主图");
        assert_eq!(created.negative_body, "杂乱水印、畸变");
        assert!(created.favorite);
        assert_eq!(created.tags, vec!["电商", "主图"]);

        let updated = update(
            &conn,
            "pt1",
            PromptTemplateInput {
                description: None,
                parameters: None,
                title: "极简台面场景".into(),
                body: "水磨石台面，晨光斜射".into(),
                negative_body: String::new(),
                category: "光影".into(),
                favorite: None,
                tags: vec!["场景".into()],
            },
        )
        .unwrap();
        assert_eq!(updated.title, "极简台面场景");
        assert!(updated.favorite);
        assert_eq!(updated.description, "说明");
        assert_eq!(updated.parameters, "{}");
        assert_eq!(list(&conn).unwrap().len(), 1);

        delete(&conn, "pt1").unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }
}
