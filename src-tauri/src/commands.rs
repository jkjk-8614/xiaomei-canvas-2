use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::Connection;
use tauri::State;

use crate::assets::{self, Asset, AssetImportInput, AssetUpdateInput};
use crate::canvases::{self, CanvasCreateInput, CanvasProject};
use crate::chat_client::{self, ChatRequest, ChatResponse};
use crate::error::{AppError, AppResult};
use crate::image_client;
use crate::prompts::{self, PromptTemplate, PromptTemplateInput};
use crate::providers::{self, Provider, ProviderInput};
use crate::secrets;
use crate::skills::{self, Skill, SkillInput};
use crate::tasks::{self, Task, TaskInput, TaskStatus};

pub struct SharedState {
    pub db: Mutex<Connection>,
    pub wake: Condvar,
    pub output_dir: Mutex<PathBuf>,
}

#[derive(Clone)]
pub struct AppState(pub Arc<SharedState>);

impl AppState {
    pub fn new(conn: Connection, output_dir: PathBuf) -> Self {
        Self(Arc::new(SharedState {
            db: Mutex::new(conn),
            wake: Condvar::new(),
            output_dir: Mutex::new(output_dir),
        }))
    }

    pub fn notify(&self) {
        self.0.wake.notify_one();
    }

    pub fn current_output_dir(&self) -> PathBuf {
        self.0
            .output_dir
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| std::env::temp_dir())
    }
}

fn lock<'a>(state: &'a State<'_, AppState>) -> AppResult<MutexGuard<'a, Connection>> {
    state
        .0
        .db
        .lock()
        .map_err(|_| AppError::State("数据库连接不可用".into()))
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn spawn_worker(state: AppState) {
    std::thread::spawn(move || loop {
        let claimed = {
            let Ok(guard) = state.0.db.lock() else {
                return;
            };
            match tasks::claim_next(&guard) {
                Ok(Some(task)) => {
                    let base = providers::get(&guard, &task.provider_id).map(|p| p.base_url);
                    Some((task, base))
                }
                Ok(None) => {
                    let _ = state.0.wake.wait_timeout(guard, Duration::from_secs(2));
                    None
                }
                Err(err) => {
                    log::error!("读取排队任务失败：{err}");
                    let _ = state.0.wake.wait_timeout(guard, Duration::from_secs(2));
                    None
                }
            }
        };

        let Some((task, base_result)) = claimed else {
            continue;
        };

        let out_dir = state.current_output_dir();
        let outcome = match (base_result, secrets::read_key(&task.provider_id)) {
            (Err(e), _) => Err(e.to_string()),
            (_, Err(_)) => Err("未配置该平台的密钥".into()),
            (Ok(base_url), Ok(key)) => image_client::execute(&base_url, &key, &task, &out_dir),
        };

        if let Ok(guard) = state.0.db.lock()
            && let Err(err) = tasks::finish(&guard, &task.id, outcome)
        {
            log::error!("写回任务结果失败：{err}");
        }
    });
}

#[tauri::command]
pub fn list_providers(state: State<'_, AppState>) -> AppResult<Vec<Provider>> {
    let conn = lock(&state)?;
    providers::list(&conn)
}

#[tauri::command]
pub fn create_provider(state: State<'_, AppState>, input: ProviderInput) -> AppResult<Provider> {
    let conn = lock(&state)?;
    providers::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn update_provider(
    state: State<'_, AppState>,
    id: String,
    input: ProviderInput,
) -> AppResult<Provider> {
    let conn = lock(&state)?;
    providers::update(&conn, &id, input)
}

#[tauri::command]
pub fn delete_provider(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    providers::delete(&conn, &id)?;
    secrets::delete_key(&id)
}

#[tauri::command]
pub fn set_provider_key(state: State<'_, AppState>, id: String, key: String) -> AppResult<Provider> {
    if key.trim().is_empty() {
        return Err(AppError::Invalid("密钥不能为空".into()));
    }
    let conn = lock(&state)?;
    providers::get(&conn, &id)?;
    secrets::save_key(&id, key.trim())?;
    providers::set_has_key(&conn, &id, true)
}

#[tauri::command]
pub fn clear_provider_key(state: State<'_, AppState>, id: String) -> AppResult<Provider> {
    let conn = lock(&state)?;
    providers::get(&conn, &id)?;
    secrets::delete_key(&id)?;
    providers::set_has_key(&conn, &id, false)
}

#[tauri::command]
pub fn list_tasks(state: State<'_, AppState>, status: Option<TaskStatus>) -> AppResult<Vec<Task>> {
    let conn = lock(&state)?;
    tasks::list(&conn, status)
}

#[tauri::command]
pub fn create_task(state: State<'_, AppState>, input: TaskInput) -> AppResult<Task> {
    let task = {
        let conn = lock(&state)?;
        tasks::create(&conn, &new_id(), input)?
    };
    state.notify();
    Ok(task)
}

#[tauri::command]
pub fn cancel_task(state: State<'_, AppState>, id: String) -> AppResult<Task> {
    let conn = lock(&state)?;
    tasks::cancel(&conn, &id)
}

#[tauri::command]
pub fn retry_task(state: State<'_, AppState>, id: String) -> AppResult<Task> {
    let task = {
        let conn = lock(&state)?;
        tasks::retry(&conn, &id)?
    };
    state.notify();
    Ok(task)
}

#[tauri::command]
pub fn delete_task(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    tasks::delete(&conn, &id)
}

#[tauri::command]
pub fn fetch_provider_models(state: State<'_, AppState>, id: String) -> AppResult<Provider> {
    let current = {
        let conn = lock(&state)?;
        providers::get(&conn, &id)?
    };
    let key = secrets::read_key(&id).map_err(|_| AppError::Invalid("请先保存该平台的密钥".into()))?;
    let fetched = image_client::fetch_models(&current.base_url, &key).map_err(AppError::Invalid)?;
    let mut merged = current.models.clone();
    for m in fetched {
        if !merged.contains(&m) {
            merged.push(m);
        }
    }
    let conn = lock(&state)?;
    providers::update(
        &conn,
        &id,
        ProviderInput {
            name: current.name,
            base_url: current.base_url,
            models: merged,
        },
    )
}

#[tauri::command]
pub fn read_image_data_url(path: String) -> AppResult<String> {
    use base64::Engine;
    let bytes = std::fs::read(&path)?;
    let mime = match std::path::Path::new(&path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        _ => "image/png",
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

#[tauri::command]
pub fn list_prompt_templates(state: State<'_, AppState>) -> AppResult<Vec<PromptTemplate>> {
    let conn = lock(&state)?;
    prompts::list(&conn)
}

#[tauri::command]
pub fn create_prompt_template(
    state: State<'_, AppState>,
    input: PromptTemplateInput,
) -> AppResult<PromptTemplate> {
    let conn = lock(&state)?;
    prompts::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn update_prompt_template(
    state: State<'_, AppState>,
    id: String,
    input: PromptTemplateInput,
) -> AppResult<PromptTemplate> {
    let conn = lock(&state)?;
    prompts::update(&conn, &id, input)
}

#[tauri::command]
pub fn delete_prompt_template(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    prompts::delete(&conn, &id)
}

#[tauri::command]
pub fn list_assets(state: State<'_, AppState>, include_deleted: bool) -> AppResult<Vec<Asset>> {
    let conn = lock(&state)?;
    assets::list(&conn, include_deleted)
}

#[tauri::command]
pub fn import_asset(state: State<'_, AppState>, input: AssetImportInput) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::import(&conn, &new_id(), input)
}

#[tauri::command]
pub fn update_asset(
    state: State<'_, AppState>,
    id: String,
    input: AssetUpdateInput,
) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::update(&conn, &id, input)
}

#[tauri::command]
pub fn trash_asset(state: State<'_, AppState>, id: String) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::trash(&conn, &id)
}

#[tauri::command]
pub fn restore_asset(state: State<'_, AppState>, id: String) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::restore(&conn, &id)
}

#[tauri::command]
pub fn purge_asset(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    assets::purge(&conn, &id)
}

#[tauri::command]
pub fn pick_image_files(multiple: bool) -> AppResult<Vec<String>> {
    let dialog = rfd::FileDialog::new()
        .set_title("选择图片文件")
        .add_filter("图片文件", &["png", "jpg", "jpeg", "webp"]);
    let paths = if multiple {
        dialog.pick_files().unwrap_or_default()
    } else {
        dialog.pick_file().into_iter().collect()
    };
    Ok(paths
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
pub fn load_canvas_graph(state: State<'_, AppState>) -> AppResult<Option<String>> {
    use rusqlite::OptionalExtension;
    let conn = lock(&state)?;
    let raw = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'canvas_graph'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok(raw)
}

#[tauri::command]
pub fn save_canvas_graph(state: State<'_, AppState>, graph_json: String) -> AppResult<()> {
    let conn = lock(&state)?;
    conn.execute(
        "INSERT INTO kv_store (key, value, updated_at)
         VALUES ('canvas_graph', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![graph_json, crate::db::now()],
    )?;
    Ok(())
}

#[tauri::command]
pub fn list_canvases(state: State<'_, AppState>) -> AppResult<Vec<CanvasProject>> {
    let conn = lock(&state)?;
    canvases::list(&conn)
}

#[tauri::command]
pub fn create_canvas(
    state: State<'_, AppState>,
    input: CanvasCreateInput,
) -> AppResult<CanvasProject> {
    let conn = lock(&state)?;
    canvases::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn rename_canvas(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> AppResult<CanvasProject> {
    let conn = lock(&state)?;
    canvases::rename(&conn, &id, &title)
}

#[tauri::command]
pub fn update_canvas_graph(
    state: State<'_, AppState>,
    id: String,
    graph_json: String,
) -> AppResult<CanvasProject> {
    let conn = lock(&state)?;
    canvases::save_graph(&conn, &id, &graph_json)
}

#[tauri::command]
pub fn delete_canvas(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::delete(&conn, &id)
}

#[tauri::command]
pub fn list_skills(state: State<'_, AppState>) -> AppResult<Vec<Skill>> {
    let conn = lock(&state)?;
    skills::list(&conn)
}

#[tauri::command]
pub fn create_skill(state: State<'_, AppState>, input: SkillInput) -> AppResult<Skill> {
    let conn = lock(&state)?;
    skills::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn delete_skill(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    skills::delete(&conn, &id)
}

#[tauri::command]
pub fn run_multimodal_chat(
    state: State<'_, AppState>,
    input: ChatRequest,
) -> AppResult<ChatResponse> {
    let base_url = {
        let conn = lock(&state)?;
        providers::get(&conn, &input.provider_id)?.base_url
    };
    let api_key = secrets::read_key(&input.provider_id)
        .map_err(|_| AppError::Invalid("未配置该平台的密钥，请先在 API 设置中保存".into()))?;
    chat_client::complete(
        &base_url,
        &api_key,
        &input.model,
        &input.system_prompt,
        &input.user_prompt,
        &input.image_paths,
    )
    .map_err(AppError::Invalid)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub output_dir: String,
    pub auto_index_outputs: bool,
    pub comfy_server_url: String,
    pub comfy_install_dir: String,
    pub comfy_timeout_secs: u64,
    pub theme_mode: String,
    pub ui_scale: u32,
    pub canvas_grid_style: String,
}

impl AppPreferences {
    fn default_with_dir(dir: &std::path::Path) -> Self {
        Self {
            output_dir: dir.to_string_lossy().into_owned(),
            auto_index_outputs: true,
            comfy_server_url: "http://127.0.0.1:8188".into(),
            comfy_install_dir: String::new(),
            comfy_timeout_secs: 180,
            theme_mode: "light".into(),
            ui_scale: 100,
            canvas_grid_style: "dots".into(),
        }
    }
}

#[tauri::command]
pub fn get_app_preferences(state: State<'_, AppState>) -> AppResult<AppPreferences> {
    use rusqlite::OptionalExtension;
    let fallback_dir = state.current_output_dir();
    let conn = lock(&state)?;
    let raw = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'app_preferences'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    if let Some(json) = raw
        && let Ok(prefs) = serde_json::from_str::<AppPreferences>(&json)
    {
        return Ok(prefs);
    }
    Ok(AppPreferences::default_with_dir(&fallback_dir))
}

#[tauri::command]
pub fn save_app_preferences(
    state: State<'_, AppState>,
    prefs: AppPreferences,
) -> AppResult<AppPreferences> {
    let trimmed_dir = prefs.output_dir.trim();
    if trimmed_dir.is_empty() {
        return Err(AppError::Invalid("资产输出目录不能为空".into()));
    }
    let path_buf = PathBuf::from(trimmed_dir);
    std::fs::create_dir_all(&path_buf)?;
    if let Ok(mut guard) = state.0.output_dir.lock() {
        *guard = path_buf;
    }
    let serialized =
        serde_json::to_string(&prefs).map_err(|e| AppError::Invalid(e.to_string()))?;
    let conn = lock(&state)?;
    conn.execute(
        "INSERT INTO kv_store (key, value, updated_at)
         VALUES ('app_preferences', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![serialized, crate::db::now()],
    )?;
    Ok(prefs)
}

#[tauri::command]
pub fn pick_folder() -> AppResult<Option<String>> {
    let picked = rfd::FileDialog::new()
        .set_title("选择文件夹目录")
        .pick_folder();
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn hide_to_tray(window: tauri::Window) -> AppResult<()> {
    let _ = window.minimize();
    Ok(())
}
