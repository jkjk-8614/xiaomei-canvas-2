use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};
use crate::image_client::{model_kind, ModelKind};
use crate::local_cli;
use crate::secrets;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Transport {
    Http,
    DreaminaCanvas,
    Flow,
    Doubao,
    DoubaoCli,
    Codex,
    Antigravity,
}

impl Transport {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Http => "http",
            Self::Flow => "flow",
            Self::DoubaoCli => "doubao_cli",
            Self::Doubao => "doubao",
            Self::DreaminaCanvas => "dreamina_canvas",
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
    pub model_kinds: BTreeMap<String, ModelKind>,
    pub has_key: bool,
    pub keys: Vec<ProviderKey>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderKey {
    pub id: String,
    pub label: String,
    pub hint: String,
    pub active: bool,
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    pub name: String,
    pub base_url: String,
    pub models: Vec<String>,
    pub model_kinds: Option<BTreeMap<String, ModelKind>>,
}

fn row_to_provider(row: &Row) -> rusqlite::Result<Provider> {
    let models_text: String = row.get("models")?;
    let raw_models: Vec<String> = serde_json::from_str(&models_text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let models = normalized_models(&raw_models);
    let kinds_text: String = row.get("model_kinds")?;
    let mut model_kinds: BTreeMap<String, ModelKind> = serde_json::from_str(&kinds_text)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))?;
    let transport = match row.get::<_, String>("transport")?.as_str() {
        "flow" => Transport::Flow,
        "doubao_cli" => Transport::DoubaoCli,
        "doubao" => Transport::Doubao,
        "dreamina_canvas" => Transport::DreaminaCanvas,
        "codex" => Transport::Codex,
        "antigravity" => Transport::Antigravity,
        _ => Transport::Http,
    };
    model_kinds.retain(|id, _| models.iter().any(|model| model == id));
    for id in &models {
        model_kinds.entry(id.clone()).or_insert_with(|| default_model_kind(transport, id));
    }
    Ok(Provider {
        id: row.get("id")?,
        name: row.get("name")?,
        base_url: row.get("base_url")?,
        transport,
        models,
        model_kinds,
        has_key: row.get::<_, i64>("has_key")? != 0,
        keys: Vec::new(),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn default_model_kind(transport: Transport, id: &str) -> ModelKind {
    match transport {
        Transport::DoubaoCli => match id {
            local_cli::DOUBAO_IMAGE => ModelKind::Image,
            local_cli::DOUBAO_VIDEO => ModelKind::Video,
            _ => ModelKind::Chat,
        },
        Transport::DreaminaCanvas | Transport::Flow | Transport::Doubao => ModelKind::Image,
        Transport::Codex | Transport::Antigravity => ModelKind::Chat,
        Transport::Http => model_kind(id, &[]),
    }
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
        if !t.is_empty() && !out.contains(&t) {
            out.push(t);
        }
    }
    if out.iter().any(|m| m != local_cli::PLACEHOLDER_MODEL) {
        out.retain(|m| m != local_cli::PLACEHOLDER_MODEL);
    }
    out
}

pub fn list(conn: &Connection) -> AppResult<Vec<Provider>> {
    let mut stmt = conn.prepare("SELECT * FROM providers WHERE transport NOT IN ('doubao','dreamina') ORDER BY created_at, rowid")?;
    let rows = stmt.query_map([], row_to_provider)?;
    let mut providers = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    for provider in &mut providers {
        provider.keys = list_keys(conn, &provider.id)?;
    }
    Ok(providers)
}

fn align_legacy_cli_models(conn: &Connection) -> AppResult<()> {
    let done: Option<String> = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'cli_default_models_v2'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if done.is_some() {
        return Ok(());
    }
    for (transport, seeded) in [
        (Transport::Antigravity, r#"["gemini-3.8-flash-high","gemini-2.5-pro"]"#),
        (Transport::Codex, r#"["gpt-5-codex","o4-mini"]"#),
    ] {
        let models = serde_json::to_string(local_cli::profile(transport).1)
            .map_err(|e| AppError::Invalid(e.to_string()))?;
        conn.execute(
            "UPDATE providers SET models = ?2, updated_at = ?3 WHERE id = ?1 AND models = ?4",
            params![transport.as_str(), models, now(), seeded],
        )?;
    }
    conn.execute(
        "INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES ('cli_default_models_v2', '1', ?1)",
        params![now()],
    )?;
    Ok(())
}

pub fn ensure_default_providers(conn: &Connection) -> AppResult<()> {
    align_legacy_cli_models(conn)?;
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
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO providers (id, name, base_url, created_at, updated_at)
         SELECT 'preset-6789api', '6789API', 'https://www.6789api.top', ?1, ?1
         WHERE NOT EXISTS (SELECT 1 FROM providers)",
        params![now()],
    )?;
    tx.execute(
        "INSERT INTO kv_store (key, value, updated_at) VALUES ('default_providers_seeded_v1', '1', ?1)",
        params![now()],
    )?;
    tx.commit()?;
    Ok(())
}


pub fn get(conn: &Connection, id: &str) -> AppResult<Provider> {
    let mut provider = conn
        .query_row("SELECT * FROM providers WHERE id = ?1 AND transport != 'dreamina'", params![id], row_to_provider)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("平台 {id}")))?;
    provider.keys = list_keys(conn, id)?;
    Ok(provider)
}

pub fn create(conn: &Connection, id: &str, input: ProviderInput) -> AppResult<Provider> {
    validate(&input)?;
    let models = normalized_models(&input.models);
    let model_kinds = input.model_kinds.unwrap_or_default();
    let ts = now();
    conn.execute(
        "INSERT INTO providers (id, name, base_url, models, has_key, created_at, updated_at, model_kinds)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5, ?6)",
        params![
            id,
            input.name.trim(),
            input.base_url.trim(),
            serde_json::to_string(&models).unwrap_or_else(|_| "[]".into()),
            ts,
            model_kinds_json(&models, &model_kinds),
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
    let model_kinds = input.model_kinds.unwrap_or(current.model_kinds);
    let base = if current.transport == Transport::Http { input.base_url.trim() } else { "" };
    let changed = conn.execute(
        "UPDATE providers SET name = ?2, base_url = ?3, models = ?4, updated_at = ?5, model_kinds = ?6 WHERE id = ?1",
        params![
            id,
            input.name.trim(),
            base,
            serde_json::to_string(&models).unwrap_or_else(|_| "[]".into()),
            now(),
            model_kinds_json(&models, &model_kinds),
        ],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("平台 {id}")));
    }
    get(conn, id)
}

fn model_kinds_json(models: &[String], kinds: &BTreeMap<String, ModelKind>) -> String {
    let saved: BTreeMap<_, _> = models.iter()
        .filter_map(|id| kinds.get(id).map(|kind| (id, kind)))
        .collect();
    serde_json::to_string(&saved).expect("model kinds serialize to strings")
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

pub fn list_keys(conn: &Connection, provider_id: &str) -> AppResult<Vec<ProviderKey>> {
    let mut stmt = conn.prepare(
        "SELECT id, label, hint, active, created_at FROM provider_keys
         WHERE provider_id = ?1 ORDER BY created_at, rowid",
    )?;
    let rows = stmt.query_map(params![provider_id], |row| {
        Ok(ProviderKey {
            id: row.get(0)?,
            label: row.get(1)?,
            hint: row.get(2)?,
            active: row.get::<_, i64>(3)? != 0,
            created_at: row.get(4)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

/// 升级旧版本时把系统凭据库里已有的单 Key 登记成「默认 Key」，不搬运密钥本身。
pub fn migrate_legacy_keys(conn: &Connection) -> AppResult<()> {
    for provider in list(conn)? {
        if provider.transport != Transport::Http || !provider.keys.is_empty() {
            continue;
        }
        let Ok(key) = secrets::read_key(&provider.id) else {
            continue;
        };
        let hint = secrets::hint(&key);
        conn.execute(
            "INSERT OR IGNORE INTO provider_keys (provider_id, id, label, hint, active, created_at)
             VALUES (?1, 'default', '默认 Key', ?2, 1, ?3)",
            params![provider.id, hint, now()],
        )?;
    }
    Ok(())
}

/// 读取某个平台的全部 Key，首次使用时补登记旧版单 Key。
pub fn ensure_keys(conn: &Connection, provider_id: &str) -> AppResult<Vec<ProviderKey>> {
    let mut keys = list_keys(conn, provider_id)?;
    if keys.is_empty()
        && let Ok(key) = secrets::read_key(provider_id)
    {
        let hint = secrets::hint(&key);
        conn.execute(
            "INSERT OR IGNORE INTO provider_keys (provider_id, id, label, hint, active, created_at)
             VALUES (?1, 'default', '默认 Key', ?2, 1, ?3)",
            params![provider_id, hint, now()],
        )?;
        keys = list_keys(conn, provider_id)?;
    }
    if !keys.is_empty() && !keys.iter().any(|key| key.active) {
        let newest = keys.last().map(|key| key.id.clone()).unwrap_or_default();
        set_active_key(conn, provider_id, &newest)?;
        keys = list_keys(conn, provider_id)?;
    }
    Ok(keys)
}

pub fn insert_key(
    conn: &Connection,
    provider_id: &str,
    key_id: &str,
    label: &str,
    hint: &str,
) -> AppResult<()> {
    conn.execute(
        "UPDATE provider_keys SET active = 0 WHERE provider_id = ?1",
        params![provider_id],
    )?;
    conn.execute(
        "INSERT INTO provider_keys (provider_id, id, label, hint, active, created_at)
         VALUES (?1, ?2, ?3, ?4, 1, ?5)",
        params![provider_id, key_id, label, hint, now()],
    )?;
    Ok(())
}

pub fn set_active_key(conn: &Connection, provider_id: &str, key_id: &str) -> AppResult<()> {
    let exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM provider_keys WHERE provider_id = ?1 AND id = ?2",
        params![provider_id, key_id],
        |row| row.get(0),
    )?;
    if exists == 0 {
        return Err(AppError::NotFound(format!("Key {key_id}")));
    }
    conn.execute(
        "UPDATE provider_keys SET active = CASE WHEN id = ?2 THEN 1 ELSE 0 END
         WHERE provider_id = ?1",
        params![provider_id, key_id],
    )?;
    Ok(())
}

/// 删除一条 Key 记录，返回它原本是否为当前使用的 Key。
pub fn delete_key(conn: &Connection, provider_id: &str, key_id: &str) -> AppResult<bool> {
    let active: Option<i64> = conn
        .query_row(
            "SELECT active FROM provider_keys WHERE provider_id = ?1 AND id = ?2",
            params![provider_id, key_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(active) = active else {
        return Err(AppError::NotFound(format!("Key {key_id}")));
    };
    conn.execute(
        "DELETE FROM provider_keys WHERE provider_id = ?1 AND id = ?2",
        params![provider_id, key_id],
    )?;
    Ok(active != 0)
}

pub fn delete_keys(conn: &Connection, provider_id: &str) -> AppResult<Vec<String>> {
    let ids = list_keys(conn, provider_id)?
        .into_iter()
        .map(|key| key.id)
        .collect::<Vec<_>>();
    conn.execute(
        "DELETE FROM provider_keys WHERE provider_id = ?1",
        params![provider_id],
    )?;
    Ok(ids)
}

/// 当前生效的 Key；没有登记记录时回退到旧版单 Key 凭据。
impl Provider {
    pub(crate) fn active_key_id(&self) -> Option<&str> {
        self.keys.iter().find(|key| key.active).or_else(|| self.keys.last()).map(|key| key.id.as_str())
    }

    pub(crate) fn active_key(&self) -> Option<String> {
        if let Some(id) = self.active_key_id() {
            return secrets::read_key_for(&self.id, id).ok();
        }
        secrets::read_key(&self.id).ok().or_else(|| {
            crate::yanzu::Channel::from_base(&self.base_url)?.env_key()
        })
    }
}

pub fn read_active_key(conn: &Connection, provider_id: &str) -> AppResult<Option<String>> {
    Ok(get(conn, provider_id)?.active_key())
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
            model_kinds: None,
        }
    }

    #[test]
    fn a_clean_profile_starts_with_only_the_public_6789_api() {
        let conn = open_in_memory().unwrap();
        ensure_default_providers(&conn).unwrap();
        ensure_default_providers(&conn).unwrap();

        let providers = list(&conn).unwrap();
        assert_eq!(providers.len(), 1);
        let provider = &providers[0];
        assert_eq!(provider.id, "preset-6789api");
        assert_eq!(provider.name, "6789API");
        assert_eq!(provider.base_url, "https://www.6789api.top");
        assert_eq!(provider.transport, Transport::Http);
        assert!(provider.models.is_empty());
        assert!(!provider.has_key);
        assert!(provider.keys.is_empty());
    }

    #[test]
    fn changing_the_default_catalog_preserves_existing_local_providers() {
        let conn = open_in_memory().unwrap();
        let existing = create(&conn, "custom", input("自定义平台", "https://api.example.com")).unwrap();
        ensure_default_providers(&conn).unwrap();
        assert_eq!(list(&conn).unwrap(), vec![existing]);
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

    #[test]
    fn infers_old_model_kinds_and_persists_explicit_groups() {
        let conn = open_in_memory().unwrap();
        let mut old = input("平台", "https://api.example.com");
        old.models = vec!["gpt-image-1".into(), "opaque-id".into()];
        let provider = create(&conn, "p1", old).unwrap();
        assert_eq!(provider.model_kinds["gpt-image-1"], ModelKind::Image);
        assert_eq!(provider.model_kinds["opaque-id"], ModelKind::Other);

        let mut edited = input("平台", "https://api.example.com");
        edited.models = vec!["opaque-id".into()];
        edited.model_kinds = Some(BTreeMap::from([
            ("opaque-id".into(), ModelKind::Video),
            ("gpt-image-1".into(), ModelKind::Image),
        ]));
        update(&conn, "p1", edited).unwrap();
        let provider = get(&conn, "p1").unwrap();
        assert_eq!(provider.models, vec!["opaque-id"]);
        assert_eq!(provider.model_kinds, BTreeMap::from([("opaque-id".into(), ModelKind::Video)]));
    }

    #[test]
    fn classifies_cli_models_by_capability() {
        assert_eq!(default_model_kind(Transport::DreaminaCanvas, "seedream_5.5"), ModelKind::Image);
        assert_eq!(default_model_kind(Transport::Antigravity, "gpt-oss-120b-medium"), ModelKind::Chat);
        assert_eq!(default_model_kind(Transport::Http, "opaque-id"), ModelKind::Other);
    }

    #[test]
    fn canvas_cli_replaces_the_old_entry_without_overwriting_selected_models() {
        let conn = open_in_memory().unwrap();
        conn.execute("INSERT INTO providers (id,name,base_url,transport,models,created_at,updated_at)
            VALUES ('dreamina','old','','dreamina','[]',1,1)", []).unwrap();
        enable_cli(&conn, Transport::DreaminaCanvas, "新版", &["seedream_5.5"]).unwrap();
        ensure_default_providers(&conn).unwrap();
        assert!(get(&conn, "dreamina").is_err());
        assert!(list(&conn).unwrap().iter().all(|p| p.id != "dreamina"));
        assert_eq!(get(&conn,"dreamina_canvas").unwrap().models, vec!["seedream_5.5"]);
        delete(&conn, "dreamina_canvas").unwrap();
        ensure_default_providers(&conn).unwrap();
        assert!(get(&conn,"dreamina_canvas").is_err());
    }

    #[test]
    fn flow_seed_preserves_an_existing_model_selection() {
        let conn = open_in_memory().unwrap();
        enable_cli(&conn, Transport::Flow, "Google Flow", &["Nano Banana 2 Lite"]).unwrap();
        ensure_default_providers(&conn).unwrap();
        assert_eq!(get(&conn, "flow").unwrap().models, vec!["Nano Banana 2 Lite"]);
    }

    #[test]
    fn replaces_untouched_cli_seed_models_once() {
        let conn = open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO providers (id, name, base_url, transport, models, created_at, updated_at)
             VALUES ('antigravity', 'Antigravity CLI', '', 'antigravity', ?1, 0, 0)",
            params![r#"["gemini-3.8-flash-high","gemini-2.5-pro"]"#],
        )
        .unwrap();
        ensure_default_providers(&conn).unwrap();
        assert_eq!(get(&conn, "antigravity").unwrap().models, vec!["默认模型"]);

        conn.execute(
            "UPDATE providers SET models = ?1 WHERE id = 'antigravity'",
            params![r#"["gemini-3.8-flash-high"]"#],
        )
        .unwrap();
        ensure_default_providers(&conn).unwrap();
        assert_eq!(get(&conn, "antigravity").unwrap().models, vec!["gemini-3.8-flash-high"]);
    }

    #[test]
    fn stores_and_switches_multiple_keys_per_provider() {
        let conn = open_in_memory().unwrap();
        create(&conn, "p1", input("平台", "https://api.example.com")).unwrap();

        insert_key(&conn, "p1", "k1", "主力", "sk-…1111").unwrap();
        let keys = list_keys(&conn, "p1").unwrap();
        assert_eq!(keys.len(), 1);
        assert!(keys[0].active);

        insert_key(&conn, "p1", "k2", "备用", "sk-…2222").unwrap();
        let keys = list_keys(&conn, "p1").unwrap();
        assert_eq!(keys.len(), 2);
        assert!(keys.iter().find(|key| key.id == "k2").unwrap().active);
        assert!(!keys.iter().find(|key| key.id == "k1").unwrap().active);
        assert_eq!(get(&conn, "p1").unwrap().keys.len(), 2);

        set_active_key(&conn, "p1", "k1").unwrap();
        let keys = list_keys(&conn, "p1").unwrap();
        assert!(keys.iter().find(|key| key.id == "k1").unwrap().active);

        assert!(delete_key(&conn, "p1", "k1").unwrap());
        assert_eq!(list_keys(&conn, "p1").unwrap().len(), 1);
        assert!(delete_key(&conn, "p1", "missing").is_err());
    }

    #[test]
    fn deleting_a_provider_cascades_its_key_records() {
        let conn = open_in_memory().unwrap();
        create(&conn, "p1", input("平台", "https://api.example.com")).unwrap();
        insert_key(&conn, "p1", "k1", "主力", "sk-…1111").unwrap();
        delete(&conn, "p1").unwrap();
        assert!(list_keys(&conn, "p1").unwrap().is_empty());
    }

    #[test]
    fn strips_placeholder_model_once_real_models_exist() {
        let conn = open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO providers (id, name, base_url, transport, models, created_at, updated_at)
             VALUES ('antigravity', 'Antigravity CLI', '', 'antigravity', ?1, 0, 0)",
            params![r#"["默认模型","gemini-4-neon-xhigh","gemini-4-hydrogen-xhigh"]"#],
        )
        .unwrap();
        let loaded = get(&conn, "antigravity").unwrap();
        assert_eq!(loaded.models, vec!["gemini-4-neon-xhigh", "gemini-4-hydrogen-xhigh"]);
        assert!(!loaded.model_kinds.contains_key("默认模型"));

        let updated = update(
            &conn,
            "antigravity",
            ProviderInput {
                name: "Antigravity CLI".into(),
                base_url: "".into(),
                models: vec!["默认模型".into(), "gemini-4-carbon-high".into()],
                model_kinds: None,
            },
        )
        .unwrap();
        assert_eq!(updated.models, vec!["gemini-4-carbon-high"]);
    }
}
