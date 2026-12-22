use std::collections::HashSet;

use rusqlite::{Connection, params};

use crate::db::now;
use crate::error::AppResult;

fn path_key(path: &str) -> String {
    let path = path.trim().replace('/', "\\");
    path.strip_prefix(r"\\?\").unwrap_or(&path).to_lowercase()
}

// Include recoverable canvases and every input, not just the first preview.
// json_tree reads nested node data and fails the entire check on invalid JSON.
const REFERENCES: &str = "
    WITH records(payload) AS (
        SELECT graph_json FROM canvases
        UNION ALL SELECT graph_json FROM canvas_workflows
        UNION ALL SELECT graph FROM comfy_workflows
        UNION ALL SELECT form_fields FROM comfy_workflows WHERE form_fields IS NOT NULL
        UNION ALL SELECT snapshot FROM canvas_layer_jobs
        UNION ALL SELECT reference_paths FROM tasks
        UNION ALL SELECT result_paths FROM tasks
        UNION ALL SELECT params FROM tasks
        UNION ALL SELECT attachments FROM chat_messages
        UNION ALL SELECT image_paths FROM video_workbench_groups
        UNION ALL SELECT image_paths FROM video_workbench_jobs
        UNION ALL SELECT params_json FROM video_workbench_jobs
        UNION ALL SELECT payload_json FROM ecommerce_presets
    )
    SELECT field.atom FROM records, json_tree(records.payload) AS field WHERE field.type = 'text'
    UNION ALL SELECT source_path FROM canvas_layer_jobs
    UNION ALL SELECT result_path FROM video_workbench_jobs WHERE result_path IS NOT NULL";

pub fn unreferenced_ids(conn: &Connection, ids: &[String]) -> AppResult<Vec<String>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT id, path, folder FROM assets
         WHERE deleted_at IS NULL AND favorite = 0 AND collection_project_id IS NULL
           AND id IN (SELECT value FROM json_each(?1))
           AND id NOT IN (SELECT asset_id FROM web_media_results)",
    )?;
    let mut rows = stmt.query([serde_json::json!(ids).to_string()])?;
    let mut candidates = Vec::new();
    let mut paths = HashSet::new();
    while let Some(row) = rows.next()? {
        let path = path_key(&row.get::<_, String>(1)?);
        let folder = path_key(&row.get::<_, String>(2)?);
        if path.contains(r"\canvas-favorites\") || folder.split('\\').next() == Some("灵感收藏")
        {
            continue;
        }
        paths.insert(path.clone());
        candidates.push((row.get::<_, String>(0)?, path));
    }
    let mut stmt = conn.prepare(REFERENCES)?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let value: String = row.get(0)?;
        if !value.starts_with("data:") {
            paths.remove(&path_key(&value));
        }
    }
    Ok(candidates
        .into_iter()
        .filter_map(|(id, path)| paths.contains(&path).then_some(id))
        .collect())
}

pub fn trash_unreferenced(conn: &Connection, confirmed: &[String]) -> AppResult<usize> {
    // Never extend the confirmed list. A task or bookmark may have arrived during confirmation.
    let tx = conn.unchecked_transaction()?;
    let ids = unreferenced_ids(&tx, confirmed)?;
    let count = tx.execute(
        "UPDATE assets SET deleted_at = ?1 WHERE id IN (SELECT value FROM json_each(?2))",
        params![now(), serde_json::json!(ids).to_string()],
    )?;
    tx.commit()?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn seed(conn: &Connection, names: &[&str]) -> Vec<String> {
        for name in names {
            conn.execute(
                "INSERT INTO assets (id, name, path, imported_at) VALUES (?1, ?1, ?2, 1)",
                params![name, format!(r"D:\图库\{name}.png")],
            )
            .unwrap();
        }
        names.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn protects_references_and_collections_even_without_loaded_previews() {
        let conn = open_in_memory().unwrap();
        let ids = seed(
            &conn,
            &[
                "input",
                "output",
                "canvas",
                "video",
                "frame",
                "chat",
                "group",
                "star",
                "album",
                "inspiration",
                "copy",
                "unused",
            ],
        );
        conn.execute_batch(r#"
            INSERT INTO providers (id, name, base_url, created_at, updated_at) VALUES ('p','p','',1,1);
            INSERT INTO tasks (id,kind,status,provider_id,model,prompt,reference_paths,result_paths,created_at,updated_at)
                VALUES ('t','image2image','succeeded','p','m','test','["d:/图库/INPUT.png"]','["a.png","D:/图库/output.png"]',1,1);
            INSERT INTO canvases (id,title,graph_json,created_at,updated_at,deleted_at)
                VALUES ('c','c','{"nodes":[{"data":{"items":[{"path":"D:/图库/canvas.png"}]}}]}',1,1,2);
            INSERT INTO video_workbench_jobs (id,group_name,model,prompt,image_paths,result_path,created_at,updated_at)
                VALUES ('v','v','m','test','["a.png","D:/图库/frame.png"]','d:/图库/video.png',1,1);
            INSERT INTO video_workbench_groups VALUES ('g','g','["D:/图库/group.png"]',1,1);
            INSERT INTO chat_sessions (id,title,provider_id,model,created_at,updated_at) VALUES ('s','s','p','m',1,1);
            INSERT INTO chat_messages (id,seq,session_id,role,attachments,created_at)
                VALUES ('msg',1,'s','user','["D:/图库/chat.png"]',1);
            UPDATE assets SET favorite=1 WHERE id='star';
            UPDATE assets SET collection_project_id='' WHERE id='album';
            UPDATE assets SET folder='灵感收藏' WHERE id='inspiration';
            UPDATE assets SET path='D:/canvas-favorites/1.png' WHERE id='copy';
        "#).unwrap();
        assert_eq!(unreferenced_ids(&conn, &ids).unwrap(), ["unused"]);
        assert_eq!(trash_unreferenced(&conn, &ids).unwrap(), 1);
        assert!(unreferenced_ids(&conn, &ids).unwrap().is_empty());
    }

    #[test]
    fn rechecks_the_confirmed_subset_and_aborts_on_unreadable_graphs() {
        let conn = open_in_memory().unwrap();
        let ids = seed(&conn, &["new-ref", "new-star", "unused"]);
        let confirmed = unreferenced_ids(&conn, &ids).unwrap();
        seed(&conn, &["added-later"]);
        conn.execute_batch("INSERT INTO canvas_workflows (id,title,graph_json,created_at) VALUES ('w','w','{',1);")
            .unwrap();
        assert!(trash_unreferenced(&conn, &confirmed).is_err());
        assert_eq!(crate::assets::list(&conn, false).unwrap().len(), 4);
        conn.execute_batch(
            r#"
            UPDATE canvas_workflows SET graph_json='{"path":"D:/图库/new-ref.png"}';
            UPDATE assets SET favorite=1 WHERE id='new-star';
        "#,
        )
        .unwrap();
        assert_eq!(trash_unreferenced(&conn, &confirmed).unwrap(), 1);
        assert!(
            crate::assets::get(&conn, "unused")
                .unwrap()
                .deleted_at
                .is_some()
        );
        assert_eq!(crate::assets::list(&conn, false).unwrap().len(), 3);
    }
}
