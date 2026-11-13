use std::path::Path;

use rusqlite::Connection;

use crate::error::AppResult;

const SCHEMA_VERSION: i64 = 5;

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
    conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.commit()?;
    Ok(())
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
