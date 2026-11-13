use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub system_prompt: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInput {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub system_prompt: String,
}

fn row_to_skill(row: &Row) -> rusqlite::Result<Skill> {
    Ok(Skill {
        id: row.get("id")?,
        name: row.get("name")?,
        description: row.get("description")?,
        system_prompt: row.get("system_prompt")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn ensure_default_skills(conn: &Connection) -> AppResult<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM skills", [], |r| r.get(0))?;
    if count > 0 {
        return Ok(());
    }
    let defaults = [
        (
            "skill-ref-swap",
            "多图对比与局部替换指导",
            "对比图1与图2的材质、光影和结构差异，输出精准修图与替换提示词",
            "你是资深商业视觉修图总监。请对比输入的多张参考图，分为「一、画面修改方案解析」和「二、可直接用于生图的完整提示词」两部分输出，明确指出保留项与替换项的材质、色泽、光影与透视关系。",
        ),
        (
            "skill-prompt-polish",
            "提示词助手（电商高质感润色）",
            "将简短需求扩写为包含主体、材质、布光、镜头与背景的高清生图提示词",
            "你是电商商业摄影提示词专家。请将用户的简短意图扩写为结构清晰的生图提示词，包含：主体细节、材质纹理、光影布置、景深镜头与色调氛围，只输出最终提示词正文。",
        ),
        (
            "skill-selling-points",
            "商品核心卖点与主图分镜策划",
            "从商品原图和描述中提炼5张高点击主图策划方案",
            "你是天猫/京东资深视觉策划。请根据商品图与用户需求，输出：1. 目标受众痛点；2. 5张主图分镜脚本（每张含主标题文案、副标题文案、画面构图与生图提示词）。",
        ),
    ];
    let ts = now();
    for (id, name, desc, prompt) in defaults {
        conn.execute(
            "INSERT INTO skills (id, name, description, system_prompt, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, name, desc, prompt, ts],
        )?;
    }
    Ok(())
}

pub fn list(conn: &Connection) -> AppResult<Vec<Skill>> {
    ensure_default_skills(conn)?;
    let mut stmt = conn.prepare("SELECT * FROM skills ORDER BY updated_at DESC, name ASC")?;
    let rows = stmt.query_map([], row_to_skill)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Skill> {
    conn.query_row("SELECT * FROM skills WHERE id = ?1", params![id], row_to_skill)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Skill {id}")))
}

pub fn create(conn: &Connection, id: &str, input: SkillInput) -> AppResult<Skill> {
    if input.name.trim().is_empty() {
        return Err(AppError::Invalid("Skill 名称不能为空".into()));
    }
    if input.system_prompt.trim().is_empty() {
        return Err(AppError::Invalid("Skill 系统提示词不能为空".into()));
    }
    let ts = now();
    conn.execute(
        "INSERT INTO skills (id, name, description, system_prompt, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![
            id,
            input.name.trim(),
            input.description.trim(),
            input.system_prompt.trim(),
            ts
        ],
    )?;
    get(conn, id)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM skills WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("Skill {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    #[test]
    fn seeds_and_manages_skills() {
        let conn = open_in_memory().unwrap();
        let initial = list(&conn).unwrap();
        assert_eq!(initial.len(), 3);

        let created = create(
            &conn,
            "s-custom",
            SkillInput {
                name: "珠宝微距布光".into(),
                description: "钻石火彩与金属反光控制".into(),
                system_prompt: "输出微距珠宝摄影提示词".into(),
            },
        )
        .unwrap();
        assert_eq!(created.name, "珠宝微距布光");
        assert_eq!(list(&conn).unwrap().len(), 4);

        delete(&conn, "s-custom").unwrap();
        assert_eq!(list(&conn).unwrap().len(), 3);
    }
}
