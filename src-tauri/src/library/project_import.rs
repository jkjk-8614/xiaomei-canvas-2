use crate::{commands::AppState, db};
use rusqlite::{Connection, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

type Result<T> = std::result::Result<T, String>;

fn read<T: serde::de::DeserializeOwned>(file: &Path) -> Result<T> {
    let bytes = fs::read(file).map_err(|e| e.to_string())?;
    serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes))
        .map_err(|e| e.to_string())
}

fn data_dir(folder: Option<String>) -> Result<PathBuf> {
    let mut roots = Vec::new();
    if let Some(path) = folder {
        roots.push(PathBuf::from(path));
    } else if let Some(base) = std::env::var_os("LOCALAPPDATA") {
        for name in ["小美画布", "XiaomeiCanvas"] {
            roots.push(PathBuf::from(&base).join(name));
        }
    }
    roots
        .into_iter()
        .flat_map(|root| [root.join("data"), root])
        .find(|p| p.join("canvases").is_dir() && p.join("projects.json").is_file())
        .ok_or_else(|| {
            "未找到 1.0 项目，请选择包含 projects.json 和 canvases 的 data 文件夹。".into()
        })
}

#[derive(Deserialize)]
struct Header {
    id: String,
    kind: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    project: String,
}
fn valid(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}
fn active(v: &Value) -> bool {
    !["deleted_at", "trashed_at", "deleted", "trashed"]
        .iter()
        .any(|k| match &v[*k] {
            Value::Bool(b) => *b,
            Value::Number(n) => n.as_i64() != Some(0),
            Value::String(s) => !s.is_empty(),
            _ => false,
        })
}
fn legacy_id(id: &str) -> String {
    format!("classic-project-{id}")
}
fn folder_id(id: &str) -> String {
    if id == "default" {
        id.into()
    } else {
        legacy_id(id)
    }
}

fn scan(root: &Path, existing: HashSet<String>) -> Result<Value> {
    let index: Value = read(&root.join("projects.json"))?;
    let projects = index["projects"].as_array().ok_or("项目列表格式错误")?;
    let mut names = HashMap::new();
    let mut trash = HashSet::new();
    for p in projects {
        if let Some(id) = p["id"].as_str() {
            if active(p) {
                names.insert(id, p["name"].as_str().unwrap_or(id));
            } else {
                trash.insert(id);
            }
        }
    }
    let mut items = vec![];
    let mut errors = vec![];
    let mut other = 0;
    for entry in fs::read_dir(root.join("canvases")).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let parsed = (|| -> Result<()> {
            let obj: Value = read(&path)?;
            if !active(&obj) {
                return Ok(());
            }
            let h: Header = serde_json::from_value(obj).map_err(|e| e.to_string())?;
            if h.kind != "smart" {
                other += 1;
                return Ok(());
            }
            if !valid(&h.id) || path.file_stem().and_then(|s| s.to_str()) != Some(&h.id) {
                return Err("画布标识无效".into());
            }
            let project = if h.project.is_empty() {
                "default"
            } else {
                &h.project
            };
            if trash.contains(project) {
                return Ok(());
            }
            let name = names
                .get(project)
                .copied()
                .unwrap_or(if project == "default" {
                    "默认项目"
                } else {
                    project
                });
            items.push(json!({"id":h.id,"title":h.title,"project":project,"name":name,"exists":existing.contains(&legacy_id(&h.id))}));
            Ok(())
        })();
        if let Err(e) = parsed {
            errors.push(format!("{} · {e}", entry_name(&path)))
        }
    }
    items.sort_by(|a, b| {
        a["name"]
            .as_str()
            .cmp(&b["name"].as_str())
            .then(a["title"].as_str().cmp(&b["title"].as_str()))
    });
    Ok(json!({"root":root,"items":items,"errors":errors,"other":other}))
}
fn entry_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

#[tauri::command]
pub async fn scan_classic_projects(
    state: tauri::State<'_, AppState>,
    folder: Option<String>,
) -> Result<Value> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let existing = {
            let conn = shared.db.lock().map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare("SELECT id FROM canvases WHERE id LIKE 'classic-project-%'")
                .map_err(|e| e.to_string())?;
            stmt.query_map([], |r| r.get(0))
                .and_then(|rows| rows.collect())
                .map_err(|e| e.to_string())?
        };
        scan(&data_dir(folder)?, existing)
    })
    .await
    .map_err(|e| e.to_string())?
}

// Decode each URL segment separately. Never follow a parent component or a network address.
fn resolve(root: &Path, settings: &Value, raw: &str) -> Option<PathBuf> {
    let base = root.parent().unwrap_or(root);
    let url = tauri::Url::parse(raw).ok();
    let path = match &url {
        Some(u) if matches!(u.host_str(), Some("127.0.0.1" | "localhost")) => u.path(),
        _ => raw.split(['?', '#']).next()?,
    };
    let (dirs, relative) = if let Some(rest) = path.strip_prefix("/api/storage-files/") {
        let (key, tail) = rest.split_once('/')?;
        let fallback = match key {
            "upload" => "uploads",
            "generated" => "output",
            "local" => "library",
            _ => return None,
        };
        let mut dirs = vec![];
        if let Some(s) = settings[key].as_str() {
            dirs.push(PathBuf::from(s))
        }
        if let Some(old) = settings["legacy_dirs"][key].as_array() {
            dirs.extend(old.iter().filter_map(Value::as_str).map(PathBuf::from))
        }
        dirs.push(base.join("assets").join(fallback));
        if key == "generated" {
            dirs.push(base.join("output"))
        }
        (dirs, tail)
    } else if let Some(tail) = path.strip_prefix("/assets/") {
        (vec![base.join("assets")], tail)
    } else {
        (vec![PathBuf::from(path)], "")
    };
    let mut suffix = PathBuf::new();
    for part in relative.split('/').filter(|s| !s.is_empty()) {
        let encoded = format!(
            "file://localhost/?p={}",
            part.replace('+', "%2B").replace('&', "%26")
        );
        let part = tauri::Url::parse(&encoded)
            .ok()?
            .query_pairs()
            .next()?
            .1
            .into_owned();
        if part == "." || part == ".." || part.contains(['/', '\\', ':', '\0']) {
            return None;
        }
        suffix.push(part)
    }
    for mut p in dirs {
        if !suffix.as_os_str().is_empty() {
            p.push(&suffix)
        }
        if !p.is_absolute()
            || p.to_string_lossy().starts_with('\\')
            || p.to_string_lossy().starts_with("//")
        {
            continue;
        }
        let ext = p.extension()?.to_str()?.to_ascii_lowercase();
        if matches!(
            ext.as_str(),
            "png"
                | "jpg"
                | "jpeg"
                | "webp"
                | "bmp"
                | "gif"
                | "avif"
                | "mp4"
                | "webm"
                | "mov"
                | "mkv"
                | "avi"
                | "wav"
                | "mp3"
                | "m4a"
                | "ogg"
        ) && p.is_file()
        {
            return Some(p);
        }
    }
    None
}

#[tauri::command]
pub async fn resolve_workflow_media(refs: Vec<String>) -> Result<HashMap<String, PathBuf>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(root) = data_dir(None) else {
            return HashMap::new();
        };
        let settings: Value = read(&root.join("storage_settings.json")).unwrap_or_default();
        refs.into_iter()
            .filter(|s| s.starts_with("/api/storage-files/") || s.starts_with("/assets/"))
            .filter_map(|s| resolve(&root, &settings, &s).map(|path| (s, path)))
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

fn load(root: &Path, id: &str, project: &str) -> Result<Value> {
    if !valid(id) {
        return Err("画布标识无效".into());
    }
    let mut v: Value = read(&root.join("canvases").join(format!("{id}.json")))?;
    let group = v["project"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("default");
    if !active(&v) || v["kind"] != "smart" || v["id"] != id || group != project {
        return Err("画布已变化，请重新扫描".into());
    }
    let settings: Value = read(&root.join("storage_settings.json")).unwrap_or_default();
    let nodes = v["nodes"].as_array_mut().ok_or("节点格式错误")?;
    for n in nodes {
        for field in ["images", "manualInputRefs"] {
            if let Some(items) = n.get_mut(field).and_then(Value::as_array_mut) {
                for item in items {
                    let raw = item
                        .as_str()
                        .or_else(|| item["url"].as_str())
                        .or_else(|| item["path"].as_str())
                        .unwrap_or("");
                    let path = resolve(root, &settings, raw);
                    let name = item["name"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| raw.rsplit(['/', '\\']).next().unwrap_or(""));
                    *item = json!({"name":name,"path":path});
                }
            }
        }
    }
    Ok(json!({"nodes":v["nodes"].take(),"connections":v["connections"].take()}))
}

#[tauri::command]
pub async fn read_classic_canvas(root: String, id: String, project: String) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || load(Path::new(&root), &id, &project))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
pub struct ImportRow {
    id: String,
    project: String,
    name: String,
    title: String,
    graph: String,
}

fn commit(conn: &mut Connection, dir: &Path, rows: Vec<ImportRow>) -> Result<Value> {
    let mut pending = vec![];
    for row in rows {
        if !valid(&row.id) || row.project.is_empty() {
            return Err("无效项目或画布".into());
        }
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM canvases WHERE id=?1)",
                [legacy_id(&row.id)],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !exists {
            pending.push(row)
        }
    }
    if pending.is_empty() {
        return Ok(json!({"added":0,"backup":null}));
    }
    let dir = dir.join("project-migration");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let backup = dir.join(format!(
        "before-{}-{}.sqlite",
        db::now(),
        uuid::Uuid::new_v4()
    ));
    conn.execute("VACUUM INTO ?1", [backup.to_string_lossy().as_ref()])
        .map_err(|e| format!("备份失败，未导入：{e}"))?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut added = 0;
    let now = db::now();
    for row in pending {
        let folder = folder_id(&row.project);
        tx.execute(
            "INSERT INTO canvas_folders(id,title,created_at) VALUES(?1,?2,?3) ON CONFLICT(id) DO NOTHING",
            params![folder,row.name,now],
        ).map_err(|e|e.to_string())?;
        let deleted: bool = tx
            .query_row(
                "SELECT deleted_at IS NOT NULL FROM canvas_folders WHERE id=?1",
                [&folder],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if deleted {
            return Err(format!(
                "请先从回收站恢复项目「{}」，本次未写入画布",
                row.name
            ));
        }
        let title = if row.title.trim().is_empty() {
            "未命名画布"
        } else {
            &row.title
        };
        added += tx
            .execute(
                "INSERT INTO canvases(id,title,folder_id,graph_json,created_at,updated_at)
             VALUES(?1,?2,?3,?4,?5,?5) ON CONFLICT(id) DO NOTHING",
                params![legacy_id(&row.id), title, folder, row.graph, now],
            )
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(json!({"added":added,"backup":backup}))
}

#[tauri::command]
pub async fn import_classic_projects(
    state: tauri::State<'_, AppState>,
    rows: Vec<ImportRow>,
) -> Result<Value> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = shared.db.lock().map_err(|e| e.to_string())?;
        commit(&mut conn, &shared.data_dir, rows)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "read-only check of a user-specified 1.0 data directory"]
    fn verify_local_project_files() {
        let root = data_dir(Some(std::env::var("XIAOMEI_IMPORT_DIR").unwrap())).unwrap();
        let report = scan(&root, HashSet::new()).unwrap();
        let items = report["items"].as_array().unwrap();
        let (mut nodes, mut edges, mut media, mut missing) = (0, 0, 0, 0);
        for item in items {
            let v = load(
                &root,
                item["id"].as_str().unwrap(),
                item["project"].as_str().unwrap(),
            )
            .unwrap();
            edges += v["connections"].as_array().unwrap().len();
            for n in v["nodes"].as_array().unwrap() {
                nodes += 1;
                for key in ["images", "manualInputRefs"] {
                    for m in n[key].as_array().into_iter().flatten() {
                        media += 1;
                        if m["path"].is_null() {
                            missing += 1;
                        }
                    }
                }
            }
        }
        println!(
            "canvases={} nodes={nodes} edges={edges} media={media} missing={missing}",
            items.len()
        );
        assert!(report["errors"].as_array().unwrap().is_empty());
    }
    fn row(id: &str, project: &str) -> ImportRow {
        ImportRow {
            id: id.into(),
            project: project.into(),
            title: "测试".into(),
            name: "项目".into(),
            graph: r#"{"nodes":[],"edges":[]}"#.into(),
        }
    }
    #[test]
    fn backup_skip_and_rollback() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut c = db::open_in_memory().unwrap();
        let report = commit(&mut c, &dir, vec![row("a", "p"), row("b", "default")]).unwrap();
        assert_eq!(report["added"], 2);
        let backup = Connection::open(report["backup"].as_str().unwrap()).unwrap();
        assert_eq!(
            backup
                .query_row("select count(*) from canvases", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        drop(backup);
        c.execute_batch("UPDATE canvases SET title='edited'; UPDATE canvas_folders SET deleted_at=1 WHERE id='classic-project-p'").unwrap();
        assert_eq!(
            commit(&mut c, &dir, vec![row("a", "p")]).unwrap()["added"],
            0
        );
        assert!(commit(&mut c, &dir, vec![row("c", "default"), row("d", "p")]).is_err());
        assert_eq!(
            c.query_row(
                "select count(*) from canvases where title='edited'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            2
        );
        assert_eq!(
            c.query_row("select count(*) from canvases", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn scans_user_data_and_resolves_local_files() {
        let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let root = base.join("data");
        let files = root.join("canvases");
        fs::create_dir_all(&files).unwrap();
        fs::create_dir_all(base.join("assets/uploads")).unwrap();
        fs::write(base.join("assets/uploads/a b.png"), []).unwrap();
        fs::write(
            root.join("projects.json"),
            r#"{"projects":[{"id":"p","name":"项目"}]}"#,
        )
        .unwrap();
        fs::write(files.join("a.json"),r#"{"id":"a","kind":"smart","project":"p","nodes":[{"images":[{"url":"/api/storage-files/upload/a%20b.png"},{"url":"/assets/missing.png"}]}],"connections":[]}"#).unwrap();
        fs::write(files.join("b.json"), r#"{"id":"b","kind":"classic"}"#).unwrap();
        fs::write(files.join("bad.json"), "{").unwrap();
        let scan = scan(&root, HashSet::from([legacy_id("a")])).unwrap();
        assert_eq!(scan["items"][0]["exists"], true);
        assert_eq!(scan["other"], 1);
        assert_eq!(scan["errors"].as_array().unwrap().len(), 1);
        let data = load(&root, "a", "p").unwrap();
        assert!(data["nodes"][0]["images"][0]["path"].is_string());
        assert!(data["nodes"][0]["images"][1]["path"].is_null());
        assert!(
            resolve(
                &root,
                &Value::Null,
                "/assets/%2e%2e/assets/uploads/a%20b.png"
            )
            .is_none()
        );
        assert!(load(&root, "../a", "p").is_err());
        fs::remove_dir_all(base).unwrap();
    }
}
