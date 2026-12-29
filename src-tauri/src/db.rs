use std::path::Path;

use rusqlite::Connection;

use crate::error::AppResult;

const SCHEMA_VERSION: i64 = 22;

const SCHEMA_V1: &str = "
CREATE TABLE providers (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    base_url    TEXT NOT NULL,
    models      TEXT NOT NULL DEFAULT '[]',
    has_key     INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE TABLE tasks (
    id              TEXT PRIMARY KEY,
    kind            TEXT NOT NULL,
    status          TEXT NOT NULL,
    provider_id     TEXT NOT NULL REFERENCES providers(id),
    model           TEXT NOT NULL,
    prompt          TEXT NOT NULL,
    params          TEXT NOT NULL DEFAULT '{}',
    reference_paths TEXT NOT NULL DEFAULT '[]',
    result_paths    TEXT NOT NULL DEFAULT '[]',
    error           TEXT,
    attempts        INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);
CREATE INDEX tasks_status_created ON tasks(status, created_at);

CREATE TABLE prompt_templates (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    tags        TEXT NOT NULL DEFAULT '[]',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE TABLE assets (
    id          TEXT PRIMARY KEY,
    path        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    folder      TEXT NOT NULL DEFAULT '',
    width       INTEGER,
    height      INTEGER,
    size        INTEGER NOT NULL DEFAULT 0,
    imported_at INTEGER NOT NULL,
    deleted_at  INTEGER
);
";

pub fn open(path: &Path) -> AppResult<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&conn)?;
    crate::providers::ensure_default_providers(&conn)?;
    crate::providers::migrate_legacy_keys(&conn)?;
    Ok(conn)
}

#[cfg(test)]
pub fn open_in_memory() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    let conn = &tx;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version < 1 {
        conn.execute_batch(SCHEMA_V1)?;
    }
    if version < 2 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS kv_store (
                key        TEXT PRIMARY KEY,
                value      TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );",
        )?;
    }
    if version < 3 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS canvases (
                id          TEXT PRIMARY KEY,
                title       TEXT NOT NULL,
                graph_json  TEXT NOT NULL,
                created_at  INTEGER NOT NULL,
                updated_at  INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS skills (
                id            TEXT PRIMARY KEY,
                name          TEXT NOT NULL,
                description   TEXT NOT NULL DEFAULT '',
                system_prompt TEXT NOT NULL,
                created_at    INTEGER NOT NULL,
                updated_at    INTEGER NOT NULL
            );",
        )?;
    }
    if version < 4 {
        conn.execute_batch(
            "CREATE TABLE canvas_folders (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                deleted_at INTEGER
            );
            INSERT INTO canvas_folders (id, title, created_at) VALUES ('default', '默认项目', 0);
            ALTER TABLE canvases ADD COLUMN folder_id TEXT REFERENCES canvas_folders(id);
            ALTER TABLE canvases ADD COLUMN deleted_at INTEGER;
            UPDATE canvases SET folder_id = 'default';
            CREATE INDEX canvases_folder ON canvases(folder_id);
            CREATE TABLE canvas_workflows (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                graph_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            INSERT INTO canvases (id, title, graph_json, created_at, updated_at, folder_id)
            SELECT 'recovered-draft', '画布草稿', value, updated_at, updated_at, 'default'
            FROM kv_store
            WHERE key = 'canvas_graph'
              AND NOT EXISTS (SELECT 1 FROM canvases WHERE graph_json = kv_store.value);",
        )?;
    }
    if version < 5 {
        conn.execute_batch(
            "ALTER TABLE providers ADD COLUMN transport TEXT NOT NULL DEFAULT 'http';
             CREATE UNIQUE INDEX providers_cli ON providers(transport) WHERE transport <> 'http';
             ALTER TABLE tasks ADD COLUMN remote_id TEXT;",
        )?;
    }
    if version < 6 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS comfy_workflows (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                graph TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        )?;
    }
    if version < 7
        && !conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('providers') WHERE name = 'model_kinds')",
            [],
            |row| row.get::<_, bool>(0),
        )?
    {
        conn.execute_batch("ALTER TABLE providers ADD COLUMN model_kinds TEXT NOT NULL DEFAULT '{}';")?;
    }
    if version < 8 {
        conn.execute_batch(
            "CREATE TABLE product_studio (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);
             CREATE TABLE product_studio_media (id TEXT PRIMARY KEY, data BLOB NOT NULL);",
        )?;
    }
    if version < 9 {
        conn.execute_batch(
            "CREATE TABLE chat_sessions (
                id            TEXT PRIMARY KEY,
                title         TEXT NOT NULL,
                group_name    TEXT NOT NULL DEFAULT '未分组',
                provider_id   TEXT NOT NULL,
                model         TEXT NOT NULL,
                system_prompt TEXT NOT NULL DEFAULT '',
                created_at    INTEGER NOT NULL,
                updated_at    INTEGER NOT NULL,
                deleted_at    INTEGER
            );
            CREATE INDEX chat_sessions_updated ON chat_sessions(updated_at);
            CREATE TABLE chat_messages (
                id          TEXT PRIMARY KEY,
                seq         INTEGER NOT NULL,
                session_id  TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
                role        TEXT NOT NULL,
                content     TEXT NOT NULL DEFAULT '',
                status      TEXT NOT NULL DEFAULT 'done',
                error       TEXT,
                model       TEXT NOT NULL DEFAULT '',
                provider_id TEXT NOT NULL DEFAULT '',
                attachments TEXT NOT NULL DEFAULT '[]',
                usage       TEXT NOT NULL DEFAULT '{}',
                created_at  INTEGER NOT NULL
            );
            CREATE INDEX chat_messages_session ON chat_messages(session_id, seq);",
        )?;
    }
    if version < 10 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS asset_index_exclusions (path TEXT PRIMARY KEY NOT NULL);",
        )?;
    }
    if version < 11 {
        if !conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('tasks') WHERE name = 'canvas_log_hidden')",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            conn.execute_batch("ALTER TABLE tasks ADD COLUMN canvas_log_hidden INTEGER NOT NULL DEFAULT 0;")?;
        }
        if !conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('tasks') WHERE name = 'started_at')",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            conn.execute_batch("ALTER TABLE tasks ADD COLUMN started_at INTEGER;")?;
        }
        if !conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('assets') WHERE name = 'updated_at')",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            conn.execute_batch("ALTER TABLE assets ADD COLUMN updated_at INTEGER;")?;
        }
        conn.execute_batch("CREATE TABLE IF NOT EXISTS asset_folders (name TEXT PRIMARY KEY NOT NULL);")?;
    }
    if version < 12 && !conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('comfy_workflows') WHERE name = 'form_fields')",
        [],
        |row| row.get::<_, bool>(0),
    )? {
        conn.execute_batch("ALTER TABLE comfy_workflows ADD COLUMN form_fields TEXT;")?;
    }
    if version < 13 && !conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('skills') WHERE name = 'favorite')",
        [],
        |row| row.get::<_, bool>(0),
    )? {
        conn.execute_batch("ALTER TABLE skills ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;")?;
    }
    if version < 14 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS provider_keys (
                provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
                id          TEXT NOT NULL,
                label       TEXT NOT NULL DEFAULT '',
                hint        TEXT NOT NULL DEFAULT '',
                active      INTEGER NOT NULL DEFAULT 0,
                created_at  INTEGER NOT NULL,
                PRIMARY KEY (provider_id, id)
            );
            CREATE INDEX IF NOT EXISTS provider_keys_provider ON provider_keys(provider_id);",
        )?;
    }
    if version < 15 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS canvas_layer_jobs (
                id TEXT PRIMARY KEY,
                canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
                source_node_id TEXT NOT NULL,
                source_path TEXT NOT NULL,
                active INTEGER NOT NULL CHECK (active IN (0, 1)),
                updated_at INTEGER NOT NULL,
                snapshot TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS canvas_layer_history
                ON canvas_layer_jobs(canvas_id, source_node_id, source_path, updated_at DESC);
            CREATE UNIQUE INDEX IF NOT EXISTS canvas_layer_active_source
                ON canvas_layer_jobs(canvas_id, source_node_id, source_path) WHERE active = 1;",
        )?;
    }
    if version < 16 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS ecommerce_presets (
                id           TEXT PRIMARY KEY,
                workflow     TEXT NOT NULL,
                name         TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at   INTEGER NOT NULL,
                updated_at   INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ecommerce_presets_workflow
                ON ecommerce_presets(workflow, updated_at DESC);
            CREATE TABLE IF NOT EXISTS video_workbench_groups (
                id          TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                image_paths TEXT NOT NULL DEFAULT '[]',
                created_at  INTEGER NOT NULL,
                updated_at  INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS video_workbench_jobs (
                id          TEXT PRIMARY KEY,
                group_id    TEXT NOT NULL DEFAULT '',
                group_name  TEXT NOT NULL,
                image_paths TEXT NOT NULL DEFAULT '[]',
                provider_id TEXT NOT NULL DEFAULT '',
                model       TEXT NOT NULL,
                prompt      TEXT NOT NULL,
                params_json TEXT NOT NULL DEFAULT '{}',
                status      TEXT NOT NULL DEFAULT 'queued',
                remote_id   TEXT,
                result_path TEXT,
                error       TEXT,
                created_at  INTEGER NOT NULL,
                updated_at  INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS video_workbench_jobs_created
                ON video_workbench_jobs(created_at DESC);",
        )?;
        ensure_column(conn, "prompt_templates", "negative_body", "TEXT NOT NULL DEFAULT ''")?;
        ensure_column(conn, "prompt_templates", "category", "TEXT NOT NULL DEFAULT ''")?;
        ensure_column(conn, "prompt_templates", "favorite", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "assets", "favorite", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "assets", "source_bucket", "TEXT NOT NULL DEFAULT ''")?;
        ensure_column(conn, "skills", "category", "TEXT NOT NULL DEFAULT '自定义'")?;
        ensure_column(conn, "skills", "disabled", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "canvas_workflows", "group_name", "TEXT NOT NULL DEFAULT '默认分组'")?;
        ensure_column(conn, "canvas_workflows", "favorite", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "tasks", "source_module", "TEXT NOT NULL DEFAULT 'canvas'")?;
    }
    if version < 17 {
        ensure_column(conn, "video_workbench_jobs", "attempts", "INTEGER NOT NULL DEFAULT 1")?;
    }
    if version < 18 {
        ensure_column(conn, "prompt_templates", "description", "TEXT NOT NULL DEFAULT ''")?;
        ensure_column(conn, "prompt_templates", "parameters", "TEXT NOT NULL DEFAULT ''")?;
    }
    if version < 19 {
        conn.execute_batch("CREATE TABLE IF NOT EXISTS web_media_results (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            digest TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE(provider, digest)
        );
        CREATE TABLE IF NOT EXISTS web_download_receipts (
            provider TEXT NOT NULL,
            download_id TEXT NOT NULL,
            PRIMARY KEY(provider, download_id)
        );")?;
    }
    if version < 20 {
        ensure_column(conn, "assets", "collection_project_id", "TEXT")?;
    }
    if version < 21 {
        conn.execute_batch("CREATE TABLE IF NOT EXISTS canvas_codex_chats (
            id TEXT PRIMARY KEY,
            canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
            title TEXT NOT NULL DEFAULT '',
            messages TEXT NOT NULL DEFAULT '[]',
            draft TEXT NOT NULL DEFAULT '',
            updated INTEGER NOT NULL,
            opened INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS codex_chats_canvas ON canvas_codex_chats(canvas_id, opened DESC);")?;
    }
    if version < 22 {
        ensure_column(conn, "tasks", "transfer_details", "TEXT")?;
    }
    conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.commit()?;
    Ok(())
}

fn ensure_column(conn: &Connection, table: &str, column: &str, definition: &str) -> AppResult<()> {
    let exists: bool = conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1)"),
        [column],
        |row| row.get(0),
    )?;
    if !exists {
        conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition};"))?;
    }
    Ok(())
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_v5_with_existing_workflows_and_model_kinds() {
        let conn = open_in_memory().unwrap();
        conn.execute_batch(
            "ALTER TABLE tasks DROP COLUMN canvas_log_hidden;
             ALTER TABLE tasks DROP COLUMN started_at;
             ALTER TABLE assets DROP COLUMN updated_at;
             DROP TABLE asset_folders;
             DROP TABLE chat_messages;
             DROP TABLE chat_sessions;
             DROP TABLE product_studio_media;
             DROP TABLE product_studio;
             ALTER TABLE comfy_workflows DROP COLUMN form_fields;
             ALTER TABLE skills DROP COLUMN favorite;
             INSERT INTO skills (id, name, description, system_prompt, created_at, updated_at)
             VALUES ('test-skill', 'Test Skill', '', 'Test skill instruction', 0, 0);
             INSERT INTO comfy_workflows (id, title, graph, created_at) VALUES ('workflow', 'Workflow', '{}', 0);
             INSERT INTO providers (id, name, base_url, created_at, updated_at, model_kinds)
             VALUES ('provider', 'Provider', 'https://example.test', 0, 0, '{\"test-model\":\"chat\"}');
             PRAGMA user_version = 5;",
        )
        .unwrap();

        migrate(&conn).unwrap();

        let (version, workflow, model_kinds, new_tables): (i64, String, String, i64) = conn
            .query_row(
                "SELECT (SELECT user_version FROM pragma_user_version),
                        (SELECT graph FROM comfy_workflows WHERE id = 'workflow'),
                        (SELECT model_kinds FROM providers WHERE id = 'provider'),
                        (SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name IN
                            ('chat_sessions', 'chat_messages', 'product_studio', 'product_studio_media', 'asset_folders'))",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert_eq!(workflow, "{}");
        let skill = crate::skills::get(&conn, "test-skill").unwrap();
        assert_eq!(skill.system_prompt, "Test skill instruction");
        assert!(!skill.favorite);
        let fields: Option<String> = conn.query_row(
            "SELECT form_fields FROM comfy_workflows WHERE id = 'workflow'",
            [],
            |row| row.get(0),
        ).unwrap();
        assert!(fields.is_none());
        assert_eq!(model_kinds, r#"{"test-model":"chat"}"#);
        assert_eq!(new_tables, 5);
    }

    #[test]
    fn upgrades_partially_applied_schema_without_duplicate_columns() {
        let conn = open_in_memory().unwrap();
        conn.execute_batch("PRAGMA user_version = 11;").unwrap();

        migrate(&conn).unwrap();

        let (version, keys_table): (i64, i64) = conn
            .query_row(
                "SELECT (SELECT user_version FROM pragma_user_version),
                        (SELECT COUNT(*) FROM sqlite_schema WHERE type = 'table' AND name = 'provider_keys')",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert_eq!(keys_table, 1);
    }
}
