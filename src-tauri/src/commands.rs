use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::Connection;
use tauri::State;

use crate::assets::{self, Asset, AssetImportInput, AssetUpdateInput};
use crate::canvases::{self, CanvasAction, CanvasCreateInput, CanvasProject, CanvasWorkflow, CanvasWorkspace, FolderAction};
use crate::chat_client::{self, ChatRequest, ChatResponse};
use crate::error::{AppError, AppResult};
use crate::image_client;
use crate::local_cli;
use crate::prompts::{self, PromptTemplate, PromptTemplateInput};
use crate::providers::{self, Provider, ProviderInput, Transport};
use crate::secrets;
use crate::skills::{self, Skill, SkillInput};
use crate::tasks::{self, Task, TaskInput, TaskStatus};

pub struct SharedState {
    pub db: Mutex<Connection>,
    pub wake: Condvar,
    pub output_dir: Mutex<PathBuf>,
    pub data_dir: PathBuf,
}

#[derive(Clone)]
pub struct AppState(pub Arc<SharedState>);

impl AppState {
    pub fn new(conn: Connection, output_dir: PathBuf, data_dir: PathBuf) -> Self {
        Self(Arc::new(SharedState {
            db: Mutex::new(conn),
            wake: Condvar::new(),
            output_dir: Mutex::new(output_dir),
            data_dir,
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

fn lock(state: &AppState) -> AppResult<MutexGuard<'_, Connection>> {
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
                    let provider = providers::get(&guard, &task.provider_id);
                    Some((task, provider))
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

        let Some((task, provider)) = claimed else {
            continue;
        };

        let out_dir = state.current_output_dir();
        let outcome = match provider {
            Err(err) => Err(err.to_string()),
            Ok(provider) if provider.transport == Transport::Dreamina => local_cli::dreamina(
                &task, &out_dir,
                |remote_id| {
                    let conn = lock(&state).map_err(|err| err.to_string())?;
                    tasks::remember_remote_id(&conn, &task.id, remote_id).map_err(|err| err.to_string())
                },
                || lock(&state).and_then(|conn| tasks::get(&conn, &task.id))
                    .map_or(true, |current| current.status != TaskStatus::Running),
            ),
            Ok(provider) if provider.transport == Transport::Http => match secrets::read_key(&task.provider_id) {
                Ok(key) => image_client::execute(&provider.base_url, &key, &task, &out_dir),
                Err(_) => Err("未配置该平台的密钥".into()),
            },
            Ok(_) => Err("此平台不支持生图".into()),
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
    if providers::get(&conn, &id)?.transport != Transport::Http {
        return Err(AppError::Invalid("CLI 使用本机登录状态".into()));
    }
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
pub async fn fetch_provider_models(state: State<'_, AppState>, id: String) -> AppResult<Provider> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || fetch_models(&state, &id))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

fn fetch_models(state: &AppState, id: &str) -> AppResult<Provider> {
    let current = {
        let conn = lock(state)?;
        providers::get(&conn, id)?
    };
    let fetched = if current.transport == Transport::Http {
        let key = secrets::read_key(id).map_err(|_| AppError::Invalid("请先保存该平台的密钥".into()))?;
        image_client::fetch_models(&current.base_url, &key)
    } else {
        local_cli::models(current.transport)
    }.map_err(AppError::Invalid)?;
    let conn = lock(state)?;
    let latest = providers::get(&conn, id)?;
    if latest.base_url != current.base_url {
        return Err(AppError::State("平台地址已改变，请重新拉取模型".into()));
    }
    let mut merged = latest.models;
    for m in fetched {
        if !merged.contains(&m) {
            merged.push(m);
        }
    }
    providers::update(
        &conn,
        id,
        ProviderInput {
            name: latest.name,
            base_url: latest.base_url,
            models: merged,
        },
    )
}

#[tauri::command]
pub fn enable_cli_provider(state: State<'_, AppState>, transport: Transport) -> AppResult<Provider> {
    let conn = lock(&state)?;
    let (name, models) = local_cli::profile(transport);
    providers::enable_cli(&conn, transport, name, models)
}

#[tauri::command]
pub async fn detect_cli(transport: Transport) -> AppResult<local_cli::CliStatus> {
    if transport == Transport::Http {
        return Err(AppError::Invalid("请选择 CLI 平台".into()));
    }
    tauri::async_runtime::spawn_blocking(move || local_cli::status(transport).map_err(AppError::Invalid))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn open_cli_login(transport: Transport) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || local_cli::open_login(transport).map_err(AppError::Invalid))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

const SEARCH_CREDENTIAL: &str = "search:tavily";

#[tauri::command]
pub fn web_search_key_status() -> AppResult<bool> {
    match secrets::read_key(SEARCH_CREDENTIAL) {
        Ok(_) => Ok(true),
        Err(AppError::Keyring(keyring::Error::NoEntry)) => Ok(false),
        Err(err) => Err(err),
    }
}

#[tauri::command]
pub fn save_web_search_key(key: String) -> AppResult<()> {
    let key = key.trim();
    if key.is_empty() {
        return Err(AppError::Invalid("请输入 Tavily API Key".into()));
    }
    secrets::save_key(SEARCH_CREDENTIAL, key)
}

#[tauri::command]
pub fn clear_web_search_key() -> AppResult<()> {
    secrets::delete_key(SEARCH_CREDENTIAL)
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct WebSearchResult {
    title: String,
    url: String,
    content: String,
}

#[tauri::command]
pub async fn search_web(query: String, key: Option<String>) -> AppResult<Vec<WebSearchResult>> {
    tauri::async_runtime::spawn_blocking(move || {
        let query = query.trim();
        if query.is_empty() || query.chars().count() > 400 {
            return Err(AppError::Invalid("请输入 1 至 400 字的搜索内容".into()));
        }
        let key = match key.filter(|key| !key.trim().is_empty()) {
            Some(key) => key,
            None => secrets::read_key(SEARCH_CREDENTIAL)
                .map_err(|_| AppError::Invalid("请先在 API 设置的「联网搜索」中保存 Tavily Key".into()))?,
        };
        let response = reqwest::blocking::Client::builder().timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none()).build()
            .map_err(|_| AppError::State("无法初始化搜索连接".into()))?
            .post("https://api.tavily.com/search").bearer_auth(key.trim())
            .json(&serde_json::json!({"query": query, "max_results": 5, "search_depth": "basic"}))
            .send().map_err(|_| AppError::State("连接 Tavily 失败，请检查网络后重试".into()))?;
        if !response.status().is_success() {
            return Err(AppError::Invalid(format!("Tavily 返回 HTTP {}，请检查密钥和账户额度", response.status().as_u16())));
        }
        #[derive(serde::Deserialize)]
        struct SearchResponse { results: Vec<WebSearchResult> }
        let mut response: SearchResponse = response.json()
            .map_err(|_| AppError::Invalid("无法读取 Tavily 搜索结果".into()))?;
        response.results.truncate(5);
        Ok(response.results)
    }).await.map_err(|err| AppError::State(err.to_string()))?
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
    canvases::list(&conn, false)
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
pub fn get_canvas_workspace(state: State<'_, AppState>) -> AppResult<CanvasWorkspace> {
    let conn = lock(&state)?;
    canvases::workspace(&conn)
}

#[tauri::command]
pub fn manage_canvas(state: State<'_, AppState>, id: String, action: CanvasAction) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::canvas_action(&conn, &id, action)
}

#[tauri::command]
pub fn manage_canvas_folder(state: State<'_, AppState>, action: FolderAction) -> AppResult<Option<String>> {
    let conn = lock(&state)?;
    canvases::folder_action(&conn, action)
}

#[tauri::command]
pub fn list_canvas_workflows(state: State<'_, AppState>) -> AppResult<Vec<CanvasWorkflow>> {
    let conn = lock(&state)?;
    canvases::list_workflows(&conn)
}

#[tauri::command]
pub fn save_canvas_workflow(state: State<'_, AppState>, title: String, graph_json: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::save_workflow(&conn, &new_id(), &title, &graph_json)
}

#[tauri::command]
pub fn delete_canvas_workflow(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::delete_workflow(&conn, &id)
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
pub async fn run_multimodal_chat(
    state: State<'_, AppState>,
    input: ChatRequest,
) -> AppResult<ChatResponse> {
    let provider = {
        let conn = lock(&state)?;
        providers::get(&conn, &input.provider_id)?
    };
    tauri::async_runtime::spawn_blocking(move || complete_chat(provider, input))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

fn complete_chat(provider: Provider, input: ChatRequest) -> AppResult<ChatResponse> {
    if provider.transport != Transport::Http {
        return local_cli::chat(provider.transport, &input).map_err(AppError::Invalid);
    }
    let api_key = secrets::read_key(&input.provider_id)
        .map_err(|_| AppError::Invalid("未配置该平台的密钥，请先在 API 设置中保存".into()))?;
    chat_client::complete(
        &provider.base_url,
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

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComfyProbe {
    pub ok: bool,
    pub detail: String,
    pub system: Option<serde_json::Value>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComfyInstall {
    pub path: String,
    pub has_launcher: bool,
    pub hint: String,
}

fn probe_comfy_blocking(url: &str) -> ComfyProbe {
    let base = url.trim().trim_end_matches('/');
    if base.is_empty() {
        return ComfyProbe {
            ok: false,
            detail: "请填写 ComfyUI 服务地址".into(),
            system: None,
        };
    }
    let client = match reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ComfyProbe {
                ok: false,
                detail: format!("初始化网络客户端失败：{e}"),
                system: None,
            }
        }
    };
    match client.get(format!("{base}/system_stats")).send() {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.text().unwrap_or_default();
            if !status.is_success() {
                return ComfyProbe {
                    ok: false,
                    detail: format!("服务返回 HTTP {}", status.as_u16()),
                    system: None,
                };
            }
            let system = serde_json::from_str::<serde_json::Value>(&text).ok();
            ComfyProbe {
                ok: true,
                detail: "已连接 ComfyUI".into(),
                system,
            }
        }
        Err(e) => ComfyProbe {
            ok: false,
            detail: if e.is_connect() {
                "连接被拒绝，ComfyUI 可能尚未启动".into()
            } else if e.is_timeout() {
                "连接超时，请检查地址或防火墙".into()
            } else {
                format!("无法连接：{e}")
            },
            system: None,
        },
    }
}

#[tauri::command]
pub async fn probe_comfy(url: String) -> AppResult<ComfyProbe> {
    tauri::async_runtime::spawn_blocking(move || probe_comfy_blocking(&url))
        .await
        .map_err(|e| AppError::State(format!("检测任务失败：{e}")))
}

#[tauri::command]
pub fn detect_comfy_installs() -> AppResult<Vec<ComfyInstall>> {
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("USERPROFILE") {
        for name in ["ComfyUI", "ComfyUI_windows_portable", "Documents/ComfyUI"] {
            roots.push(std::path::PathBuf::from(&home).join(name));
        }
    }
    for drive in ["C", "D", "E", "F"] {
        for name in ["ComfyUI", "ComfyUI_windows_portable", "ComfyUI_windows_portable_nvidia"] {
            roots.push(std::path::PathBuf::from(format!("{drive}:\\")).join(name));
        }
    }

    let mut out: Vec<ComfyInstall> = Vec::new();
    for root in roots {
        if !root.is_dir() {
            continue;
        }
        let launcher = ["run_nvidia_gpu.bat", "run_cpu.bat", "run.bat"]
            .iter()
            .map(|n| root.join(n))
            .find(|p| p.is_file());
        let has_entry = root.join("main.py").is_file()
            || root.join("ComfyUI").join("main.py").is_file()
            || root.join("core").join("main.py").is_file();
        if launcher.is_none() && !has_entry {
            continue;
        }
        let hint = match &launcher {
            Some(p) => format!("找到启动脚本：{}", p.display()),
            None => "找到 ComfyUI 源码目录（需自行用 python main.py --port 8188 启动）".into(),
        };
        out.push(ComfyInstall {
            path: root.to_string_lossy().into_owned(),
            has_launcher: launcher.is_some(),
            hint,
        });
        if out.len() >= 5 {
            break;
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn launch_comfy(dir: String) -> AppResult<String> {
    let root = PathBuf::from(dir.trim());
    if !root.is_dir() {
        return Err(AppError::Invalid("该目录不存在".into()));
    }
    for name in ["run_nvidia_gpu.bat", "run_cpu.bat", "run.bat"] {
        let candidate = root.join(name);
        if candidate.is_file() {
            std::process::Command::new("cmd")
                .args(["/C", "start", "", &candidate.to_string_lossy()])
                .current_dir(&root)
                .spawn()
                .map_err(|e| AppError::Invalid(format!("启动失败：{e}")))?;
            return Ok(format!("已启动 {name}，首次加载模型可能需要一到两分钟"));
        }
    }
    Err(AppError::Invalid(
        "该目录没有找到 run_nvidia_gpu.bat / run_cpu.bat，请手动启动 ComfyUI 后点击重试".into(),
    ))
}

#[tauri::command]
pub fn comfy_setup_info(
    state: State<'_, AppState>,
    install_dir: Option<String>,
) -> AppResult<crate::comfy_manager::ComfySetup> {
    use rusqlite::OptionalExtension;

    let stored = {
        let conn = lock(&state)?;
        conn.query_row(
            "SELECT value FROM kv_store WHERE key = 'app_preferences'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .and_then(|raw| serde_json::from_str::<AppPreferences>(&raw).ok())
    };

    let dir = install_dir.unwrap_or_else(|| {
        stored
            .as_ref()
            .map(|p| p.comfy_install_dir.clone())
            .unwrap_or_default()
    });
    let url = stored
        .as_ref()
        .map(|p| p.comfy_server_url.clone())
        .unwrap_or_else(|| "http://127.0.0.1:8188".into());
    let port = crate::comfy_manager::port_of(&url);
    Ok(crate::comfy_manager::info(&state.0.data_dir, &dir, port))
}

#[tauri::command]
pub fn set_comfy_autostart(
    state: State<'_, AppState>,
    enabled: bool,
    install_dir: String,
) -> AppResult<crate::comfy_manager::ComfySetup> {
    let setup = crate::comfy_manager::set_autostart(&state.0.data_dir, enabled, &install_dir)?;
    Ok(setup)
}

#[tauri::command]
pub fn start_comfy(install_dir: String) -> AppResult<String> {
    crate::comfy_manager::start(&install_dir)
}

#[tauri::command]
pub fn stop_comfy(port: Option<u16>) -> AppResult<String> {
    crate::comfy_manager::stop(port.unwrap_or(8188))
}

#[tauri::command]
pub fn read_comfy_log(path: String, max_lines: Option<usize>) -> AppResult<String> {
    crate::comfy_manager::log_tail(&path, max_lines.unwrap_or(80))
}

#[tauri::command]
pub fn open_comfy_folder(path: String) -> AppResult<()> {
    crate::comfy_manager::open_in_explorer(&path)
}
