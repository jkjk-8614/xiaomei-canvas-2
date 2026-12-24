use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::Connection;
use tauri::{Emitter, State};

use crate::assets::{self, Asset, AssetImportInput, AssetUpdateInput};
use crate::canvases::{self, CanvasAction, CanvasCreateInput, CanvasProject, CanvasWorkflow, CanvasWorkspace, FolderAction};
use crate::chat_client::{self, ChatRequest, ChatResponse};
use crate::chat_sessions::{self, ChatMessage, ChatSession, ChatUsage};
use crate::chat_stream;
use crate::comfy_workflows;
use crate::error::{AppError, AppResult};
use crate::image_client::{self, DiscoveredModel};
use crate::local_cli;
use crate::prompts::{self, PromptTemplate, PromptTemplateInput};
use crate::providers::{self, Provider, ProviderInput, Transport};
use crate::secrets;
use crate::skills::{self, Skill, SkillInput, SkillUpdate};
use crate::tasks::{self, Task, TaskInput, TaskStatus};
use crate::video_workbench::{self, CreateVideoJobInput, SubmitError, VideoWorkbenchJob};
use crate::yanzu::Channel as YanzuChannel;

pub struct SharedState {
    pub dreamina_approvals: crate::dreamina_approval::Approvals,
    pub db: Mutex<Connection>,
    pub wake: Condvar,
    pub output_dir: Mutex<PathBuf>,
    pub data_dir: PathBuf,
    pub chat_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub commerce_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    video_polls: Mutex<HashSet<String>>,
}

#[derive(Clone)]
pub struct AppState(pub Arc<SharedState>);

// Same per-user key as XIAOMEI_NEW_LOCATION in windows/installer.nsh.
// NSIS removes it when the user explicitly deletes application data.
#[cfg(windows)]
const INSTALL_KEY: &str = r"Software\xiaomei\小美画布2.0";

#[cfg(windows)]
fn remember_output_dir(install_key: &str, path: &Path) {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    // SQLite remains authoritative even if registry writes are disabled.
    if let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(install_key) {
        let _ = key.set_value("OutputDir", &path.as_os_str());
    }
}

#[cfg(windows)]
fn installation_output_dir(install_key: &str) -> Option<PathBuf> {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(install_key)
        .and_then(|key| key.get_value::<String, _>("OutputDir"))
        .ok()
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

impl AppState {
    pub fn from_installation(conn: Connection, data_dir: PathBuf) -> AppResult<Self> {
        let fallback = data_dir.join("outputs");
        #[cfg(windows)]
        let fallback = installation_output_dir(INSTALL_KEY).unwrap_or(fallback);
        let state = Self::new(conn, fallback, data_dir)?;
        #[cfg(windows)]
        remember_output_dir(INSTALL_KEY, &state.current_output_dir());
        Ok(state)
    }

    pub fn new(conn: Connection, default_output_dir: PathBuf, data_dir: PathBuf) -> AppResult<Self> {
        let prefs = read_app_preferences(&conn, &default_output_dir)?;
        let saved_dir = prefs.output_dir.trim();
        let output_dir = if saved_dir.is_empty() {
            default_output_dir
        } else {
            std::path::absolute(saved_dir)?
        };
        Ok(Self(Arc::new(SharedState {
            dreamina_approvals: Default::default(),
            db: Mutex::new(conn),
            wake: Condvar::new(),
            output_dir: Mutex::new(output_dir),
            data_dir,
            chat_cancels: Mutex::new(HashMap::new()),
            commerce_cancels: Mutex::new(HashMap::new()),
            video_polls: Mutex::new(HashSet::new()),
        })))
    }

    pub fn register_commerce_cancel(&self, tab_id: &str, flag: Arc<AtomicBool>) {
        if let Ok(mut map) = self.0.commerce_cancels.lock() {
            if let Some(prev) = map.insert(tab_id.to_string(), flag) {
                prev.store(true, Ordering::Relaxed);
            }
        }
    }

    pub fn request_commerce_cancel(&self, tab_id: &str) -> bool {
        if let Ok(map) = self.0.commerce_cancels.lock()
            && let Some(flag) = map.get(tab_id)
        {
            flag.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }

    pub fn release_commerce_cancel(&self, tab_id: &str, flag: &Arc<AtomicBool>) {
        if let Ok(mut map) = self.0.commerce_cancels.lock()
            && map.get(tab_id).is_some_and(|cur| Arc::ptr_eq(cur, flag))
        {
            map.remove(tab_id);
        }
    }

    pub fn register_chat_cancel(&self, message_id: &str, flag: Arc<AtomicBool>) {
        if let Ok(mut map) = self.0.chat_cancels.lock() {
            map.insert(message_id.to_string(), flag);
        }
    }

    pub fn request_chat_cancel(&self, message_id: &str) -> bool {
        if let Ok(map) = self.0.chat_cancels.lock()
            && let Some(flag) = map.get(message_id)
        {
            flag.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }

    pub fn release_chat_cancel(&self, message_id: &str) {
        if let Ok(mut map) = self.0.chat_cancels.lock() {
            map.remove(message_id);
        }
    }

    pub fn notify(&self) {
        self.0.wake.notify_all();
    }

    pub fn current_output_dir(&self) -> PathBuf {
        self.0
            .output_dir
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| std::env::temp_dir())
    }
}

pub(crate) fn lock(state: &AppState) -> AppResult<MutexGuard<'_, Connection>> {
    state
        .0
        .db
        .lock()
        .map_err(|_| AppError::State("数据库连接不可用".into()))
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn spawn_worker(state: AppState, app: tauri::AppHandle) {
    spawn_video_worker(state.clone());
    const IMAGE_WORKER_COUNT: usize = 8;
    let in_flight = Arc::new(Mutex::new(Vec::with_capacity(IMAGE_WORKER_COUNT)));
    for worker in 0..IMAGE_WORKER_COUNT {
        // The first worker also handles ordinary jobs in queue order.
        spawn_image_worker(state.clone(), worker > 0, in_flight.clone(), app.clone());
    }
}

fn spawn_image_worker(
    state: AppState,
    concurrent_batch_only: bool,
    in_flight: Arc<Mutex<Vec<String>>>,
    app: tauri::AppHandle,
) {
    std::thread::spawn(move || loop {
        let claimed = {
            let Ok(guard) = state.0.db.lock() else {
                return;
            };
            let next = {
                let Ok(mut in_flight) = in_flight.lock() else {
                    return;
                };
                tasks::claim_next(&guard, concurrent_batch_only, &in_flight).inspect(|claimed| {
                    if let Some(task) = claimed {
                        in_flight.push(task.id.clone());
                    }
                })
            };
            match next {
                Ok(Some(task)) => {
                    let provider = providers::get(&guard, &task.provider_id);
                    let key = provider.as_ref().ok().filter(|p| p.transport == Transport::Http)
                        .and_then(Provider::active_key);
                    Some((task, provider, key))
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

        let Some((task, provider, key)) = claimed else {
            continue;
        };

        let out_dir = state.current_output_dir();
        let web_site = provider.as_ref().ok().and_then(|p| crate::web_provider::Site::for_transport(p.transport));
        let provider = provider.and_then(|provider| {
            crate::media_storage::upload_generation_inputs(
                &state, &task.reference_paths, task.kind == tasks::TaskKind::Video,
            )?;
            Ok(provider)
        });
        let outcome = crate::canvas_fonts::generate(&task, &out_dir, |task, out_dir| match (provider, web_site) {
            (Err(err), _) => Err(err.to_string()),
            (Ok(_), Some(site)) => site.execute(
                &app, task, out_dir,
                || lock(&state).and_then(|conn| tasks::get(&conn, &task.id))
                    .map_or(true, |current| current.status != TaskStatus::Running),
            ),
            (Ok(provider), None) if matches!(provider.transport, Transport::Codex | Transport::Antigravity) =>
                local_cli::agent_image::generate(provider.transport, task, out_dir,
                    || lock(&state).and_then(|conn| tasks::get(&conn, &task.id))
                        .map_or(true, |current| current.status != TaskStatus::Running)),
            (Ok(provider), None) if provider.transport == Transport::DoubaoCli => local_cli::doubao::generate(
                task, out_dir,
                || lock(&state).and_then(|conn| tasks::get(&conn, &task.id))
                    .map_or(true, |current| current.status != TaskStatus::Running),
            ),
            (Ok(provider), None) if provider.transport == Transport::DreaminaCanvas => local_cli::dreamina_canvas::generate(
                task, out_dir,
                |credits, resolution, team| state.0.dreamina_approvals.request(
                    &task.id, credits, resolution, team,
                    || lock(&state).and_then(|conn| tasks::get(&conn, &task.id))
                        .map_or(true, |current| current.status != TaskStatus::Running),
                ),
                |remote_id| {
                    let conn = lock(&state).map_err(|err| err.to_string())?;
                    tasks::set_remote_id(&conn, &task.id, remote_id).map_err(|err| err.to_string())
                },
                || lock(&state).and_then(|conn| tasks::get(&conn, &task.id))
                    .map_or(true, |current| current.status != TaskStatus::Running),
            ),
            (Ok(provider), None) if provider.transport == Transport::Http => match key {
                Some(key) if task.params.get("canvasExpansion").is_some() => {
                    crate::canvas_nodes::run_expansion_task(&provider.base_url, &key, task, out_dir)
                        .map_err(|error| error.to_string())
                }
                Some(key) if task.params.get("canvasSmartEdit").is_some() => {
                    crate::canvas_nodes::run_smart_edit_task(&provider.base_url, &key, task, out_dir)
                        .map_err(|error| error.to_string())
                }
                Some(key) => image_client::execute(&provider.base_url, &key, task, out_dir),
                None => Err("未配置该平台的密钥".into()),
            },
            (Ok(_), None) => Err("此平台不支持生图".into()),
        });

        let Ok(guard) = state.0.db.lock() else {
            return;
        };
        let finished = if task.provider_id == "dreamina_canvas" && outcome.as_ref().is_err_and(|e| e == local_cli::CANCELLED_ERR) {
            tasks::get(&guard, &task.id).and_then(|current| {
                if current.status == TaskStatus::Running { tasks::cancel(&guard, &task.id) }
                else { Ok(current) }
            })
        } else {
            tasks::finish(&guard, &task.id, outcome)
        };
        let Ok(mut in_flight) = in_flight.lock() else {
            return;
        };
        in_flight.retain(|id| id != &task.id);
        state.notify();
        drop(in_flight);
        drop(guard);

        // Index a separate copy so removing task files cannot invalidate a saved asset.
        if let Some(site) = web_site && let Ok(done) = &finished && done.status == TaskStatus::Succeeded {
            let mut imported = false;
            for path in &done.result_paths {
                match crate::web_provider::import(&state, site, std::path::Path::new(path)) {
                    Ok(_) => imported = true,
                    Err(error) => log::warn!("网页结果已生成，素材库导入失败：{error}"),
                }
            }
            if imported { crate::web_provider::media_saved(&app, site); }
        }
        match finished {
            Err(err) => log::error!("写回任务结果失败：{err}"),
            #[cfg(windows)]
            Ok(done) => {
                if let Some(message) = done.completion_message()
                    && lock(&state)
                        .and_then(|conn| read_app_preferences(&conn, &state.current_output_dir()))
                        .is_ok_and(|prefs| prefs.notifies(done.kind == tasks::TaskKind::Video))
                    && let Err(err) = crate::image_notifications::show(&message)
                {
                    log::warn!("发送生图完成通知失败：{err}");
                }
            }
            #[cfg(not(windows))]
            Ok(_) => {}
        }
    });
}

#[tauri::command]
pub fn list_providers(state: State<'_, AppState>) -> AppResult<Vec<Provider>> {
    let conn = lock(&state)?;
    providers::ensure_default_providers(&conn)?;
    let mut rows = providers::list(&conn)?;
    for provider in &mut rows {
        if provider.transport == Transport::Http {
            provider.keys = providers::ensure_keys(&conn, &provider.id)?;
            provider.has_key = provider.active_key().is_some();
        }
    }
    Ok(rows)
}

/// 返回给前端的平台始终带上 Key 列表与当前可用状态。
fn provider_with_keys(conn: &Connection, id: &str) -> AppResult<Provider> {
    let mut provider = providers::get(conn, id)?;
    if provider.transport == Transport::Http {
        provider.keys = providers::ensure_keys(conn, id)?;
        provider.has_key = provider.active_key().is_some();
    }
    Ok(provider)
}

fn http_provider(conn: &Connection, id: &str) -> AppResult<Provider> {
    let provider = providers::get(conn, id)?;
    if provider.transport != Transport::Http {
        return Err(AppError::Invalid("CLI 使用本机登录状态".into()));
    }
    Ok(provider)
}

fn validate_key(label: &str, key: &str) -> AppResult<()> {
    if key.trim().is_empty() {
        return Err(AppError::Invalid("密钥不能为空".into()));
    }
    if key.chars().count() > 4096 {
        return Err(AppError::Invalid("密钥长度超出限制".into()));
    }
    if label.chars().count() > 40 {
        return Err(AppError::Invalid("Key 名称不能超过 40 个字".into()));
    }
    Ok(())
}

#[tauri::command]
pub fn create_provider(state: State<'_, AppState>, input: ProviderInput) -> AppResult<Provider> {
    let conn = lock(&state)?;
    let provider = providers::create(&conn, &new_id(), input)?;
    provider_with_keys(&conn, &provider.id)
}

#[tauri::command]
pub fn update_provider(
    state: State<'_, AppState>,
    id: String,
    input: ProviderInput,
) -> AppResult<Provider> {
    let conn = lock(&state)?;
    let provider = providers::update(&conn, &id, input)?;
    provider_with_keys(&conn, &provider.id)
}

#[tauri::command]
pub fn delete_provider(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    let keys = providers::list_keys(&conn, &id)?;
    providers::delete(&conn, &id)?;
    for key in keys {
        let _ = secrets::delete_key_for(&id, &key.id);
    }
    // 兼容升级前保存的单 Key 凭据。
    let _ = secrets::delete_key(&id);
    Ok(())
}

#[tauri::command]
pub fn set_provider_key(state: State<'_, AppState>, id: String, key: String) -> AppResult<Provider> {
    let key = key.trim();
    validate_key("", key)?;
    let conn = lock(&state)?;
    http_provider(&conn, &id)?;
    let keys = providers::ensure_keys(&conn, &id)?;
    match keys.iter().find(|item| item.active) {
        Some(active) => secrets::save_key_for(&id, &active.id, key)?,
        None => {
            let key_id = new_id();
            secrets::save_key_for(&id, &key_id, key)?;
            if let Err(err) = providers::insert_key(&conn, &id, &key_id, "Key 1", &secrets::hint(key)) {
                let _ = secrets::delete_key_for(&id, &key_id);
                return Err(err);
            }
        }
    }
    providers::set_has_key(&conn, &id, true)?;
    provider_with_keys(&conn, &id)
}

#[tauri::command]
pub fn add_provider_key(
    state: State<'_, AppState>,
    id: String,
    key: String,
    label: String,
) -> AppResult<Provider> {
    let key = key.trim();
    let label = label.trim();
    validate_key(label, key)?;
    let conn = lock(&state)?;
    http_provider(&conn, &id)?;
    let keys = providers::ensure_keys(&conn, &id)?;
    if keys.len() >= 20 {
        return Err(AppError::Invalid("每个平台最多保存 20 个 Key".into()));
    }
    let label = if label.is_empty() {
        format!("Key {}", keys.len() + 1)
    } else {
        label.to_string()
    };
    let key_id = new_id();
    secrets::save_key_for(&id, &key_id, key)?;
    if let Err(err) = providers::insert_key(&conn, &id, &key_id, &label, &secrets::hint(key)) {
        let _ = secrets::delete_key_for(&id, &key_id);
        return Err(err);
    }
    providers::set_has_key(&conn, &id, true)?;
    provider_with_keys(&conn, &id)
}

#[tauri::command]
pub fn activate_provider_key(
    state: State<'_, AppState>,
    id: String,
    key_id: String,
) -> AppResult<Provider> {
    let conn = lock(&state)?;
    http_provider(&conn, &id)?;
    secrets::read_key_for(&id, &key_id)
        .map_err(|_| AppError::Invalid("该 Key 已失效，请删除后重新添加".into()))?;
    providers::set_active_key(&conn, &id, &key_id)?;
    providers::set_has_key(&conn, &id, true)?;
    provider_with_keys(&conn, &id)
}

#[tauri::command]
pub fn delete_provider_key(
    state: State<'_, AppState>,
    id: String,
    key_id: String,
) -> AppResult<Provider> {
    let conn = lock(&state)?;
    http_provider(&conn, &id)?;
    secrets::delete_key_for(&id, &key_id)?;
    let was_active = providers::delete_key(&conn, &id, &key_id)?;
    if was_active
        && let Some(next) = providers::list_keys(&conn, &id)?.last().map(|key| key.id.clone())
    {
        providers::set_active_key(&conn, &id, &next)?;
    }
    let has_key = providers::read_active_key(&conn, &id)?.is_some();
    providers::set_has_key(&conn, &id, has_key)?;
    provider_with_keys(&conn, &id)
}

#[tauri::command]
pub fn clear_provider_key(state: State<'_, AppState>, id: String) -> AppResult<Provider> {
    let conn = lock(&state)?;
    http_provider(&conn, &id)?;
    let key_ids: Vec<String> = providers::list_keys(&conn, &id)?
        .into_iter()
        .map(|key| key.id)
        .collect();
    for key_id in &key_ids {
        secrets::delete_key_for(&id, key_id)?;
    }
    providers::delete_keys(&conn, &id)?;
    let _ = secrets::delete_key(&id);
    providers::set_has_key(&conn, &id, false)?;
    provider_with_keys(&conn, &id)
}

// Keep database contention and history serialization off the WebView event thread.
#[tauri::command(async)]
pub fn task_activity(state: State<'_, AppState>) -> AppResult<Vec<tasks::TaskActivity>> {
    let conn = lock(&state)?;
    tasks::activity(&conn)
}

#[tauri::command(async)]
pub fn list_tasks(state: State<'_, AppState>, status: Option<TaskStatus>) -> AppResult<Vec<Task>> {
    let conn = lock(&state)?;
    tasks::list(&conn, status)
}

#[tauri::command]
pub fn get_task(state: State<'_, AppState>, id: String) -> AppResult<Task> {
    let conn = lock(&state)?;
    tasks::get(&conn, &id)
}

#[tauri::command(async)]
pub fn create_task(state: State<'_, AppState>, input: TaskInput) -> AppResult<Task> {
    let task = {
        let conn = lock(&state)?;
        tasks::create(&conn, &new_id(), input)?
    };
    state.notify();
    Ok(task)
}

#[tauri::command(async)]
pub fn cancel_task(state: State<'_, AppState>, id: String) -> AppResult<Task> {
    let conn = lock(&state)?;
    tasks::cancel(&conn, &id)
}

#[tauri::command(async)]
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
pub fn remove_canvas_log(state: State<'_, AppState>, id: String, clean_media: bool) -> AppResult<()> {
    let conn = lock(&state)?;
    tasks::remove_canvas_log(&conn, &id, clean_media)
}

#[tauri::command]
pub async fn discover_provider_models(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<DiscoveredModel>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let provider = {
            let conn = lock(&state)?;
            providers::get(&conn, &id)?
        };
        if provider.transport != Transport::Http {
            if provider.transport == Transport::DreaminaCanvas {
                return local_cli::dreamina_canvas::models().map_err(AppError::Invalid);
            }
            let models = local_cli::models(provider.transport).map_err(AppError::Invalid)?;
            return Ok(models
                .into_iter()
                .map(|id| DiscoveredModel {
                    specs: None,
                    kind: providers::default_model_kind(provider.transport, &id),
                    id,
                })
                .collect::<Vec<_>>());
        }
        let key = provider.active_key()
            .ok_or_else(|| AppError::Invalid("请先保存该平台的 API Key。".into()))?;
        let base_url = provider.base_url;
        let models = image_client::fetch_models(&base_url, &key).map_err(AppError::Invalid)?;
        let conn = lock(&state)?;
        let current = providers::get(&conn, &id)?;
        if current.base_url != base_url || current.active_key().as_deref() != Some(key.as_str())
        {
            return Err(AppError::State("平台配置已改变，请重新拉取模型。".into()));
        }
        Ok(models)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn enable_cli_provider(state: State<'_, AppState>, transport: Transport) -> AppResult<Provider> {
    let conn = lock(&state)?;
    let (name, models) = local_cli::profile(transport);
    providers::enable_cli(&conn, transport, name, models)
}

#[tauri::command]
pub async fn doubao_dispatch_models() -> AppResult<Vec<local_cli::doubao::DispatchModel>> {
    tauri::async_runtime::spawn_blocking(local_cli::doubao::dispatch_models)
        .await.map_err(|err| AppError::State(err.to_string()))?
        .map_err(AppError::Invalid)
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
pub async fn open_cli_login(app: tauri::AppHandle, transport: Transport) -> AppResult<()> {
    if transport == Transport::Flow {
        return crate::web_provider::open_web_platform(app, crate::web_provider::Site::Flow).await;
    }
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
        let response = crate::network::blocking().timeout(Duration::from_secs(20))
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
pub async fn read_image_data_url(path: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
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
            Some("gif") => "image/gif",
            _ => "image/png",
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{mime};base64,{encoded}"))
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn register_canvas_original(
    registry: State<'_, Arc<assets::PreviewRegistry>>,
    path: String,
) -> AppResult<String> {
    let registry = registry.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        assets::register_canvas_original(Path::new(&path), &registry)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn read_canvas_image_preview(
    state: State<'_, AppState>,
    registry: State<'_, Arc<assets::PreviewRegistry>>,
    path: String,
    max_edge: Option<u32>,
    inline: Option<bool>,
) -> AppResult<assets::AssetPreview> {
    let cache_dir = state.0.data_dir.join("preview-cache");
    let registry = registry.inner().clone();
    let max_edge = max_edge.unwrap_or(1200);
    tauri::async_runtime::spawn_blocking(move || {
        if inline == Some(true) {
            // Re-render a bounded PNG without relying on the protocol or disk cache.
            return assets::preview(Path::new(&path), false);
        }
        assets::canvas_preview_for_protocol(
            std::path::Path::new(&path),
            &cache_dir,
            max_edge,
            &registry,
        )
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn read_canvas_video_poster(path: String) -> AppResult<assets::AssetPreview> {
    tauri::async_runtime::spawn_blocking(move || assets::canvas_video_poster(Path::new(&path)))
        .await
        .map_err(|error| AppError::Invalid(error.to_string()))?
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
pub async fn list_assets(state: State<'_, AppState>, include_deleted: bool) -> AppResult<Vec<Asset>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = {
            let conn = lock(&state)?;
            assets::list(&conn, include_deleted)?
        };
        // Disk access must not block other commands holding the shared database.
        assets::retain_available(&mut items);
        Ok(items)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn list_asset_folders(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    let conn = lock(&state)?;
    assets::list_folders(&conn)
}

#[tauri::command]
pub fn save_asset_folder(state: State<'_, AppState>, name: String, previous: Option<String>) -> AppResult<()> {
    let conn = lock(&state)?;
    assets::save_folder(&conn, &name, previous.as_deref())
}

#[tauri::command]
pub fn trash_asset_folder(state: State<'_, AppState>, name: String, ids: Vec<String>) -> AppResult<()> {
    let conn = lock(&state)?;
    assets::trash_folder(&conn, &name, &ids)
}

#[tauri::command]
pub async fn save_canvas_asset(state: State<'_, AppState>, path: String, folder: String, project_id: Option<String>) -> AppResult<Asset> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::save_canvas_image(
            &conn,
            &state.0.data_dir.join("canvas-favorites"),
            std::path::Path::new(&path),
            folder,
            project_id.as_deref(),
        )
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

#[derive(serde::Serialize)]
pub struct AssetScan {
    added: usize,
    skipped: usize,
}

#[tauri::command]
pub async fn scan_asset_directory(state: State<'_, AppState>) -> AppResult<AssetScan> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (root, indexed) = {
            let conn = lock(&state)?;
            (state.current_output_dir(), assets::indexed_paths(&conn)?)
        };
        if root == state.0.data_dir.join("outputs") {
            std::fs::create_dir_all(&root)?;
        }
        let (images, skipped) = assets::scan_directory(&root, &indexed)?;
        let conn = lock(&state)?;
        if root != state.current_output_dir() {
            return Err(AppError::State("素材目录已更改，请重新刷新素材库".into()));
        }
        let added = assets::register_discovered(&conn, images)?;
        Ok(AssetScan { added, skipped })
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn read_asset_preview(
    state: State<'_, AppState>,
    id: String,
    thumbnail: bool,
) -> AppResult<assets::AssetPreview> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = {
            let conn = lock(&state)?;
            assets::get(&conn, &id)?.path
        };
        assets::preview(std::path::Path::new(&path), thumbnail)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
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
pub fn move_collection_asset(state: State<'_, AppState>, id: String, project_id: String) -> AppResult<Asset> {
    let conn = lock(&state)?;
    assets::move_collection_asset(&conn, &id, &project_id)
}

#[tauri::command]
pub async fn list_unreferenced_assets(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<Vec<String>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::cleanup::unreferenced_ids(&conn, &ids)
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn trash_unreferenced_assets(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<usize> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock(&state)?;
        assets::cleanup::trash_unreferenced(&conn, &ids)
    }).await.map_err(|err| AppError::State(err.to_string()))?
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
pub async fn save_canvas_clipboard_image(state: State<'_, AppState>, data: String) -> AppResult<String> {
    let directory = state.0.data_dir.join("canvas-imports");
    tauri::async_runtime::spawn_blocking(move || {
        let (extension, bytes) = decode_canvas_clipboard_image(&data)?;
        std::fs::create_dir_all(&directory)?;
        let path = directory.join(format!("{}.{}", new_id(), extension));
        std::fs::write(&path, bytes)?;
        Ok(path.to_string_lossy().into_owned())
    }).await.map_err(|err| AppError::State(err.to_string()))?
}

pub(crate) fn decode_canvas_clipboard_image(data: &str) -> AppResult<(&'static str, Vec<u8>)> {
    use base64::Engine;
    const MAX_BYTES: usize = 50 * 1024 * 1024;
    let (mime, encoded) = data.split_once(";base64,")
        .ok_or_else(|| AppError::Invalid("无法读取剪贴板图片".into()))?;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(AppError::Invalid("图片超过 50 MB".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(encoded)
        .map_err(|_| AppError::Invalid("无法读取剪贴板图片".into()))?;
    if bytes.len() > MAX_BYTES {
        return Err(AppError::Invalid("图片超过 50 MB".into()));
    }
    let extension = match mime {
        "data:image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
        "data:image/jpeg" if bytes.starts_with(b"\xff\xd8\xff") => "jpg",
        "data:image/webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => "webp",
        _ => return Err(AppError::Invalid("请选择 PNG、JPEG 或 WebP 图片".into())),
    };
    Ok((extension, bytes))
}

#[cfg(test)]
mod canvas_clipboard_tests {
    use super::decode_canvas_clipboard_image;

    #[test]
    fn identifies_png_and_rejects_invalid_or_mislabeled_images() {
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=";
        let (extension, bytes) = decode_canvas_clipboard_image(&format!("data:image/png;base64,{png}")).unwrap();
        assert_eq!(extension, "png");
        assert!(bytes.starts_with(b"\x89PNG"));
        assert!(decode_canvas_clipboard_image(&format!("data:image/jpeg;base64,{png}")).is_err());
        assert!(decode_canvas_clipboard_image("data:image/png;base64,@@@").is_err());
    }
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

#[tauri::command(async)]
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
pub fn trash_canvases(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<()> {
    let mut conn = lock(&state)?;
    canvases::trash_canvases(&mut conn, &ids)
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
pub fn update_skill(state: State<'_, AppState>, id: String, input: SkillUpdate) -> AppResult<Skill> {
    let conn = lock(&state)?;
    skills::update(&conn, &id, input)
}

#[tauri::command]
pub fn delete_skill(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    skills::delete(&conn, &id)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CanvasChatStreamEvent {
    run_id: String,
    kind: String,
    text: String,
}

#[tauri::command]
pub async fn run_multimodal_chat(
    state: State<'_, AppState>,
    input: ChatRequest,
    preview_large_images: Option<bool>,
    reverse_prompt: Option<bool>,
    batch_planning: Option<bool>,
) -> AppResult<ChatResponse> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let cache = state.0.data_dir.join("preview-cache");
        let images = if reverse_prompt.unwrap_or_default() {
            Some(chat_client::ChatImages::Reverse(&cache))
        } else if preview_large_images.unwrap_or_default() {
            Some(chat_client::ChatImages::Preview(&cache))
        } else {
            None
        };
        let timeout = chat_client::multimodal_timeout(batch_planning.unwrap_or_default());
        request_chat(&state, input, images, timeout)
    })
    .await
    .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn cancel_canvas_chat(state: State<'_, AppState>, run_id: String) -> AppResult<bool> {
    let key = format!("canvas-chat:{}", run_id.trim());
    Ok(state.request_chat_cancel(&key))
}

#[tauri::command]
pub async fn run_canvas_chat_stream(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: ChatRequest,
) -> AppResult<ChatResponse> {
    let run_id = input
        .run_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(new_id);
    let cancel_key = format!("canvas-chat:{run_id}");
    let cancel = Arc::new(AtomicBool::new(false));
    let state = state.inner().clone();
    state.register_chat_cancel(&cancel_key, cancel.clone());

    let (provider, key) = {
        let conn = match lock(&state) {
            Ok(conn) => conn,
            Err(err) => {
                state.release_chat_cancel(&cancel_key);
                return Err(err);
            }
        };
        let provider = match providers::get(&conn, &input.provider_id) {
            Ok(p) => p,
            Err(err) => {
                state.release_chat_cancel(&cancel_key);
                return Err(err);
            }
        };
        let key = if provider.transport == Transport::Http {
            match provider.active_key() {
                Some(k) => Some(k),
                None => {
                    state.release_chat_cancel(&cancel_key);
                    return Err(AppError::Invalid(
                        "未配置该平台的密钥，请先在 API 设置中保存".into(),
                    ));
                }
            }
        } else {
            None
        };
        (provider, key)
    };

    let run_id_for_emit = run_id.clone();
    let cancel_for_worker = cancel.clone();
    let cache_dir = state.0.data_dir.join("preview-cache");
    let upload_state = state.clone();
    let join = tauri::async_runtime::spawn_blocking(move || -> AppResult<ChatResponse> {
        crate::media_storage::upload_generation_inputs(&upload_state, &input.image_paths, false)?;
        let mut on_chunk = |chunk: chat_stream::StreamChunk<'_>| {
            let (kind, text) = match chunk {
                chat_stream::StreamChunk::Content(s) => ("delta", s),
                chat_stream::StreamChunk::Reasoning(s) => ("reasoning", s),
            };
            let _ = app.emit(
                "canvas-chat:stream",
                CanvasChatStreamEvent {
                    run_id: run_id_for_emit.clone(),
                    kind: kind.to_string(),
                    text: text.to_string(),
                },
            );
            !cancel_for_worker.load(Ordering::Relaxed)
        };
        if provider.transport != Transport::Http {
            return local_cli::chat_stream_with_cancel(
                provider.transport,
                &input,
                Some(&cancel_for_worker),
                &mut on_chunk,
            )
            .map_err(AppError::Invalid);
        }
        let api_key = key.ok_or_else(|| {
            AppError::Invalid("未配置该平台的密钥，请先在 API 设置中保存".into())
        })?;
        if input.user_prompt.trim().is_empty() {
            return Err(AppError::Invalid("用户要求不能为空".into()));
        }
        let data_urls = chat_client::bounded_chat_image_data_urls(
            &input.image_paths,
            &cache_dir,
            chat_client::STREAM_CHAT_IMAGES_BUDGET,
        )
        .map_err(AppError::Invalid)?;
        let messages = chat_client::build_multimodal_messages(
            &input.system_prompt,
            &input.history,
            &input.user_prompt,
            &data_urls,
        );
        let options = chat_stream::StreamOptions {
            temperature: input.temperature,
            max_tokens: input.max_tokens,
        };
        let outcome = chat_stream::stream_completion_with_options(
            &provider.base_url,
            &api_key,
            &input.model,
            messages,
            options,
            &cancel_for_worker,
            &mut on_chunk,
        )
        .map_err(AppError::Invalid)?;

        if let Some(err) = outcome.error
            && !outcome.cancelled
        {
            return Err(AppError::Invalid(err));
        }
        let (inline_reasoning, clean_reply) = chat_client::split_think_blocks(&outcome.content);
        let reasoning = [outcome.reasoning.trim().to_string(), inline_reasoning]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        Ok(ChatResponse {
            reply: clean_reply,
            model: input.model.trim().to_string(),
            image_count: data_urls.len(),
            reasoning: (!reasoning.is_empty()).then_some(reasoning),
            cancelled: outcome.cancelled,
        })
    })
    .await;

    state.release_chat_cancel(&cancel_key);
    join.map_err(|err| AppError::State(err.to_string()))?
}

pub(crate) fn request_chat(
    state: &AppState,
    input: ChatRequest,
    images: Option<chat_client::ChatImages<'_>>,
    timeout: Duration,
) -> AppResult<ChatResponse> {
    let (provider, key) = {
        let conn = lock(state)?;
        let provider = providers::get(&conn, &input.provider_id)?;
        let key = if provider.transport == Transport::Http {
            Some(
                provider.active_key()
                    .ok_or_else(|| AppError::Invalid("未配置该平台的密钥，请先在 API 设置中保存".into()))?,
            )
        } else {
            None
        };
        (provider, key)
    };
    crate::media_storage::upload_generation_inputs(state, &input.image_paths, false)?;
    if provider.transport != Transport::Http {
        return local_cli::chat(provider.transport, &input).map_err(AppError::Invalid);
    }
    let api_key = key
        .ok_or_else(|| AppError::Invalid("未配置该平台的密钥，请先在 API 设置中保存".into()))?;
    chat_client::complete_with_timeout(&provider.base_url, &api_key, &input, images, timeout)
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
    #[serde(default)]
    pub ui_font: UiFont,
    pub ui_scale: u32,
    #[serde(default = "default_interface_scale")]
    pub interface_scale: u32,
    #[serde(default)]
    pub accent_color: AccentColor,
    pub canvas_grid_style: String,
    #[serde(default)]
    pub task_notifications: bool,
    #[serde(default)]
    pub notification_kind: Option<String>,
    #[serde(default = "default_asset_storage_mode")]
    pub asset_storage_mode: String,
    #[serde(default)]
    pub reverse_prompt_template: String,
    #[serde(default)]
    pub smart_classify_prompt: String,
    #[serde(default)]
    pub video_reference_source: crate::media_storage::VideoSource,
    #[serde(default)]
    pub video_asset_public_base_url: String,
    #[serde(default)]
    pub video_asset_dir: String,
    #[serde(default)]
    pub video_output_dir: String,
    #[serde(default)]
    pub comfy_backends: Vec<String>,
    #[serde(default)]
    pub active_skill_id: String,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UiFont {
    #[default]
    System,
    Sans,
    Rounded,
    Serif,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AccentColor {
    Ink,
    #[default]
    Teal,
    Green,
    Purple,
    Orange,
    Pink,
}

fn default_interface_scale() -> u32 {
    100
}

fn default_asset_storage_mode() -> String {
    "local".into()
}

impl AppPreferences {
    #[cfg(any(windows, test))]
    fn notifies(&self, video: bool) -> bool {
        self.task_notifications && match self.notification_kind.as_deref() {
            Some("video") => video,
            Some("image") => !video,
            _ => true,
        }
    }

    fn default_with_dir(dir: &std::path::Path) -> Self {
        Self {
            output_dir: dir.to_string_lossy().into_owned(),
            auto_index_outputs: true,
            comfy_server_url: "http://127.0.0.1:8188".into(),
            comfy_install_dir: String::new(),
            comfy_timeout_secs: 180,
            theme_mode: "light".into(),
            ui_font: UiFont::default(),
            ui_scale: 16,
            interface_scale: default_interface_scale(),
            accent_color: AccentColor::default(),
            canvas_grid_style: "dots".into(),
            task_notifications: false,
            notification_kind: None,
            asset_storage_mode: default_asset_storage_mode(),
            reverse_prompt_template: String::new(),
            smart_classify_prompt: String::new(),
            video_reference_source: Default::default(),
            video_asset_public_base_url: String::new(),
            video_asset_dir: dir.join("video_workbench").join("assets").to_string_lossy().into_owned(),
            video_output_dir: dir.join("video_workbench").join("outputs").to_string_lossy().into_owned(),
            comfy_backends: vec!["http://127.0.0.1:8188".into()],
            active_skill_id: String::new(),
        }
    }
}

#[tauri::command]
pub fn get_app_preferences(state: State<'_, AppState>) -> AppResult<AppPreferences> {
    let conn = lock(&state)?;
    read_app_preferences(&conn, &state.current_output_dir())
}

pub(crate) fn read_app_preferences(conn: &Connection, fallback_dir: &std::path::Path) -> AppResult<AppPreferences> {
    use rusqlite::OptionalExtension;
    let raw = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'app_preferences'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    let Some(json) = raw else {
        return Ok(AppPreferences::default_with_dir(fallback_dir));
    };
    if let Ok(prefs) = serde_json::from_str::<AppPreferences>(&json)
        && !prefs.output_dir.trim().is_empty()
    {
        return Ok(prefs);
    }
    // Older installations may lack required fields or contain retired enum values.
    let mut prefs = AppPreferences::default_with_dir(fallback_dir);
    if let Ok(serde_json::Value::Object(fields)) = serde_json::from_str(&json) {
        for (key, value) in fields {
            if key == "outputDir" && value.as_str().is_none_or(|s| s.trim().is_empty()) {
                continue;
            }
            if let Ok(updated) = merge_app_preferences(prefs.clone(), [(key, value)].into_iter().collect()) {
                prefs = updated;
            }
        }
    }
    Ok(prefs)
}

#[tauri::command]
pub fn save_app_preferences(
    state: State<'_, AppState>,
    prefs: serde_json::Map<String, serde_json::Value>,
) -> AppResult<AppPreferences> {
    let conn = lock(&state)?;
    let current = read_app_preferences(&conn, &state.current_output_dir())?;
    let update_output_dir = prefs.contains_key("outputDir");
    let mut prefs = merge_app_preferences(current, prefs)?;
    let output_dir = if update_output_dir {
        let trimmed = prefs.output_dir.trim();
        if trimmed.is_empty() {
            return Err(AppError::Invalid("资产输出目录不能为空".into()));
        }
        let path = std::path::absolute(trimmed)?;
        std::fs::create_dir_all(&path).map_err(|err| {
            AppError::Invalid(format!("无法打开或创建素材目录（{}）：{err}", path.display()))
        })?;
        prefs.output_dir = path.to_string_lossy().into_owned();
        Some(path)
    } else {
        None
    };
    let serialized =
        serde_json::to_string(&prefs).map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO kv_store (key, value, updated_at)
         VALUES ('app_preferences', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![serialized, crate::db::now()],
    )?;
    if let Some(path) = output_dir
        && let Ok(mut guard) = state.0.output_dir.lock()
    {
        #[cfg(windows)]
        remember_output_dir(INSTALL_KEY, &path);
        *guard = path;
    }
    Ok(prefs)
}

fn merge_app_preferences(
    current: AppPreferences,
    patch: serde_json::Map<String, serde_json::Value>,
) -> AppResult<AppPreferences> {
    let mut fields = serde_json::to_value(current)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    if let serde_json::Value::Object(fields) = &mut fields {
        fields.extend(patch);
    }
    serde_json::from_value(fields).map_err(|e| AppError::Invalid(e.to_string()))
}

#[cfg(test)]
mod app_preferences_tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn reinstall_recovers_output_dir_with_a_fresh_database() {
        use winreg::{RegKey, enums::HKEY_CURRENT_USER};
        let key = format!(r"Software\xiaomei-test-{}", uuid::Uuid::new_v4());
        let chosen = PathBuf::from(r"D:\我的素材\输出 文件");
        remember_output_dir(&key, &chosen);
        let recovered = installation_output_dir(&key);
        RegKey::predef(HKEY_CURRENT_USER).delete_subkey(&key).unwrap();
        assert!(installation_output_dir(&key).is_none());
        let state = AppState::new(crate::db::open_in_memory().unwrap(), recovered.unwrap(), PathBuf::new()).unwrap();
        assert_eq!(state.current_output_dir(), chosen);
        let prefs = read_app_preferences(&lock(&state).unwrap(), &state.current_output_dir()).unwrap();
        assert_eq!(PathBuf::from(prefs.output_dir), chosen);
    }

    #[test]
    fn legacy_output_dir_beats_backup_even_with_incompatible_settings() {
        let conn = crate::db::open_in_memory().unwrap();
        for (raw, expected) in [
            (r#"{"outputDir":"chosen","autoIndexOutputs":false,"uiFont":"retired"}"#, "chosen"),
            (r#"{"outputDir":"  ","autoIndexOutputs":false}"#, "backup"),
        ] {
            conn.execute(
                "INSERT OR REPLACE INTO kv_store VALUES ('app_preferences', ?1, ?2)",
                rusqlite::params![raw, crate::db::now()],
            ).unwrap();
            let prefs = read_app_preferences(&conn, Path::new("backup")).unwrap();
            assert_eq!(prefs.output_dir, expected);
            assert!(!prefs.auto_index_outputs);
        }
    }

    #[test]
    fn legacy_preferences_accept_appearance_updates_without_changing_other_settings() {
        let legacy = serde_json::json!({
            "outputDir": "custom-output",
            "autoIndexOutputs": false,
            "comfyServerUrl": "http://localhost:8189",
            "comfyInstallDir": "custom-comfy",
            "comfyTimeoutSecs": 240,
            "themeMode": "dark",
            "uiScale": 110,
            "canvasGridStyle": "lines"
        });
        let current: AppPreferences = serde_json::from_value(legacy).unwrap();
        assert!(!current.task_notifications);
        assert!(matches!(current.ui_font, UiFont::System));
        assert!(matches!(current.accent_color, AccentColor::Teal));
        assert_eq!(current.interface_scale, 100);
        let patch = serde_json::json!({
            "taskNotifications": true,
            "notificationKind": "video",
            "themeMode": "paper",
            "accentColor": "purple",
            "uiFont": "rounded",
            "interfaceScale": 90,
            "assetStorageMode": "local",
            "reversePromptTemplate": "主体材质与布光拆解"
        });
        let updated = merge_app_preferences(current, serde_json::from_value(patch).unwrap()).unwrap();
        assert_eq!(updated.theme_mode, "paper");
        assert!(matches!(updated.accent_color, AccentColor::Purple));
        assert!(matches!(updated.ui_font, UiFont::Rounded));
        assert_eq!(updated.ui_scale, 110);
        assert_eq!(updated.interface_scale, 90);
        assert!(updated.notifies(true));
        assert!(!updated.notifies(false));
        assert_eq!(updated.canvas_grid_style, "lines");
        assert_eq!(updated.output_dir, "custom-output");
        assert_eq!(updated.comfy_server_url, "http://localhost:8189");
        assert_eq!(updated.asset_storage_mode, "local");
        assert_eq!(updated.reverse_prompt_template, "主体材质与布光拆解");

        let pink_patch = serde_json::json!({
            "themeMode": "pink",
            "accentColor": "pink"
        });
        let pink_updated =
            merge_app_preferences(updated, serde_json::from_value(pink_patch).unwrap()).unwrap();
        assert_eq!(pink_updated.theme_mode, "pink");
        assert!(matches!(pink_updated.accent_color, AccentColor::Pink));
    }

    #[test]
    fn validates_external_urls() {
        assert_eq!(
            validate_external_url(" https://www.comfy.org/download ").unwrap(),
            "https://www.comfy.org/download"
        );
        assert!(validate_external_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("not-a-url").is_err());
    }
}

fn validate_external_url(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| AppError::Invalid("无效的网页地址".into()))?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() {
        return Err(AppError::Invalid("仅允许打开 HTTP/HTTPS 外部网页链接".into()));
    }
    Ok(parsed.to_string())
}

#[tauri::command]
pub fn open_external_url(url: String) -> AppResult<()> {
    let safe_url = validate_external_url(&url)?;
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &safe_url])
            .spawn()
            .map_err(|err| AppError::Invalid(format!("无法打开系统浏览器：{err}")))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&safe_url)
            .spawn()
            .map_err(|err| AppError::Invalid(format!("无法打开系统浏览器：{err}")))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&safe_url)
            .spawn()
            .map_err(|err| AppError::Invalid(format!("无法打开系统浏览器：{err}")))?;
        return Ok(());
    }
}

#[tauri::command]
pub fn open_folder(path: String) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Invalid("目录路径不能为空".into()));
    }
    let dir = std::path::Path::new(trimmed);
    if !dir.exists() {
        std::fs::create_dir_all(dir)
            .map_err(|err| AppError::Invalid(format!("无法创建目录（{}）：{err}", dir.display())))?;
    }
    crate::comfy_manager::open_in_explorer(trimmed)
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
    let client = match crate::network::blocking()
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
pub async fn list_comfy_models(url: String) -> AppResult<comfy_workflows::ModelCatalog> {
    tauri::async_runtime::spawn_blocking(move || comfy_workflows::model_catalog(&url))
        .await
        .map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn list_comfy_workflows(state: State<'_, AppState>) -> AppResult<Vec<comfy_workflows::Workflow>> {
    let conn = lock(&state)?;
    comfy_workflows::list(&conn)
}

#[tauri::command]
pub fn import_comfy_workflow(state: State<'_, AppState>, title: String, source: String) -> AppResult<comfy_workflows::Workflow> {
    let conn = lock(&state)?;
    comfy_workflows::save(&conn, &title, &source)
}

#[tauri::command]
pub fn update_comfy_workflow_form(
    state: State<'_, AppState>,
    id: String,
    title: String,
    fields: Vec<comfy_workflows::FormField>,
) -> AppResult<comfy_workflows::Workflow> {
    let conn = lock(&state)?;
    comfy_workflows::update_form(&conn, &id, &title, fields)
}

#[tauri::command]
pub fn rename_comfy_workflow(state: State<'_, AppState>, id: String, title: String) -> AppResult<()> {
    let conn = lock(&state)?;
    comfy_workflows::rename(&conn, &id, &title)
}

#[tauri::command]
pub fn delete_comfy_workflow(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    comfy_workflows::delete(&conn, &id)
}

#[tauri::command]
pub async fn queue_comfy_workflow(state: State<'_, AppState>, url: String, graph: serde_json::Value, images: Vec<comfy_workflows::ImageInput>) -> AppResult<String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || comfy_workflows::queue(&state, &url, graph, images))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn comfy_workflow_status(url: String, id: String) -> AppResult<comfy_workflows::RunState> {
    tauri::async_runtime::spawn_blocking(move || comfy_workflows::status(&url, &id))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub async fn save_comfy_output(state: State<'_, AppState>, url: String, image: comfy_workflows::OutputImage) -> AppResult<String> {
    let directory = state.current_output_dir().join("comfyui");
    tauri::async_runtime::spawn_blocking(move || comfy_workflows::save_image(&url, image, &directory))
        .await.map_err(|err| AppError::State(err.to_string()))?
}

#[tauri::command]
pub fn send_commerce_to_canvas(
    state: State<'_, AppState>, canvas_id: String, report: String, image_paths: Vec<String>,
) -> AppResult<CanvasProject> {
    if report.trim().is_empty() {
        return Err(AppError::Invalid("请先填写或生成商品分析报告".into()));
    }
    let conn = lock(&state)?;
    append_canvas_nodes(
        &conn,
        &canvas_id,
        image_paths.into_iter().map(|path| (path, "商品图".into())),
        Some(report),
    )
}

#[tauri::command]
pub fn save_retouch_to_canvas(state: State<'_, AppState>, canvas_id: String, name: String, png: String) -> AppResult<CanvasProject> {
    append_canvas_png(&state, canvas_id, name, png, "retouch", None)
}

fn append_canvas_png(
    state: &AppState, canvas_id: String, name: String, png: String,
    output_folder: &str, prompt: Option<String>,
) -> AppResult<CanvasProject> {
    use base64::Engine;
    if png.len() > 68 * 1024 * 1024 {
        return Err(AppError::Invalid("PNG 文件超过 50 MB".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(png)
        .map_err(|_| AppError::Invalid("无法读取 PNG".into()))?;
    if bytes.len() > 50 * 1024 * 1024 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(AppError::Invalid("请选择小于 50 MB 的 PNG".into()));
    }
    let directory = state.current_output_dir().join(output_folder);
    std::fs::create_dir_all(&directory)?;
    let path = directory.join(format!("{}.png", new_id()));
    std::fs::write(&path, bytes)?;
    let result = lock(state).and_then(|conn| {
        append_canvas_nodes(
            &conn, &canvas_id,
            [(path.to_string_lossy().into_owned(), name.trim().chars().take(120).collect())],
            prompt,
        )
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&path);
    }
    result
}

pub(crate) fn append_canvas_commerce_assets(
    conn: &Connection,
    canvas_id: &str,
    images: Vec<(String, String)>,
    gallery_title: Option<String>,
    group_as_gallery: bool,
    prompt: Option<String>,
) -> AppResult<CanvasProject> {
    let canvas = canvases::get(conn, canvas_id)?;
    let mut graph: serde_json::Value = serde_json::from_str(&canvas.graph_json)
        .map_err(|_| AppError::Invalid("无法读取画布，请选择其他画布".into()))?;
    if graph == serde_json::json!({}) {
        graph = serde_json::json!({"nodes": [], "edges": []});
    }
    if !graph["edges"].is_array() {
        return Err(AppError::Invalid("画布连线格式无效".into()));
    }
    let nodes = graph["nodes"]
        .as_array_mut()
        .ok_or_else(|| AppError::Invalid("画布节点格式无效".into()))?;
    let right = nodes
        .iter()
        .filter_map(|node| node["position"]["x"].as_f64())
        .filter(|x| x.is_finite())
        .reduce(f64::max)
        .map_or(80.0, |x| x + 480.0);
    let mut x = right;

    if group_as_gallery && images.len() > 1 {
        let upload_images: Vec<serde_json::Value> = images
            .iter()
            .map(|(path, label)| serde_json::json!({ "path": path, "label": label }))
            .collect();
        let first_path = images[0].0.clone();
        let label = gallery_title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| images[0].1.clone());
        nodes.push(serde_json::json!({
            "id": new_id(),
            "type": "uploadNode",
            "position": { "x": x, "y": 80 },
            "data": {
                "path": first_path,
                "label": label,
                "uploadImages": upload_images,
                "uploadSelection": [images[0].0]
            }
        }));
        x += 420.0;
    } else {
        for (path, label) in images {
            nodes.push(serde_json::json!({
                "id": new_id(),
                "type": "uploadNode",
                "position": { "x": x, "y": 80 },
                "data": { "path": path, "label": label }
            }));
            x += 320.0;
        }
    }

    if let Some(text) = prompt.filter(|text| !text.trim().is_empty()) {
        nodes.push(serde_json::json!({
            "id": new_id(),
            "type": "promptNode",
            "position": { "x": x, "y": 80 },
            "data": { "text": text }
        }));
    }
    canvases::save_graph(conn, canvas_id, &graph.to_string())
}

fn append_canvas_nodes(
    conn: &Connection, canvas_id: &str, images: impl IntoIterator<Item = (String, String)>, prompt: Option<String>,
) -> AppResult<CanvasProject> {
    append_canvas_commerce_assets(conn, canvas_id, images.into_iter().collect(), None, false, prompt)
}

#[tauri::command]
pub fn detect_comfy_installs() -> AppResult<Vec<ComfyInstall>> {
    let mut out: Vec<ComfyInstall> = Vec::new();
    for root in crate::comfy_manager::candidate_dirs() {
        let Some(hint) = crate::comfy_manager::probe_install(&root) else {
            continue;
        };
        out.push(ComfyInstall {
            path: root.to_string_lossy().into_owned(),
            has_launcher: true,
            hint,
        });
        if out.len() >= 8 {
            break;
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn launch_comfy(dir: String) -> AppResult<String> {
    crate::comfy_manager::start(&dir)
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

    let mut dir = install_dir.unwrap_or_else(|| {
        stored
            .as_ref()
            .map(|p| p.comfy_install_dir.clone())
            .unwrap_or_default()
    });

    // 已保存目录失效时，自动选用本机检测到的第一个可用引擎
    if crate::comfy_manager::probe_install(std::path::Path::new(dir.trim())).is_none() {
        for candidate in crate::comfy_manager::candidate_dirs() {
            if crate::comfy_manager::probe_install(&candidate).is_some() {
                dir = candidate.to_string_lossy().into_owned();
                break;
            }
        }
    }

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

#[tauri::command]
pub fn start_comfy_desktop_install(
    state: State<'_, AppState>,
) -> AppResult<crate::comfy_manager::ComfyInstallProgress> {
    crate::comfy_manager::start_desktop_install(&state.0.data_dir)
}

#[tauri::command]
pub fn comfy_desktop_install_status() -> crate::comfy_manager::ComfyInstallProgress {
    crate::comfy_manager::desktop_install_status()
}

#[tauri::command]
pub fn cancel_comfy_desktop_install() -> crate::comfy_manager::ComfyInstallProgress {
    crate::comfy_manager::cancel_desktop_install()
}

// ---------------------------------------------------------------------------
// DeepSeek 对话工作台：多会话、流式回复、停止与重试
// ---------------------------------------------------------------------------

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSendInput {
    pub session_id: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub image_paths: Vec<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub system_prompt: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStreamEvent {
    pub session_id: String,
    pub message_id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<ChatMessage>,
}

fn emit_chat_event(app: &tauri::AppHandle, event: ChatStreamEvent) {
    if let Err(err) = app.emit("chat-stream", event) {
        log::warn!("推送对话事件失败：{err}");
    }
}

#[tauri::command]
pub fn list_chat_sessions(state: State<'_, AppState>) -> AppResult<Vec<ChatSession>> {
    let conn = lock(&state)?;
    chat_sessions::list(&conn)
}

#[tauri::command]
pub fn create_chat_session(
    state: State<'_, AppState>,
    provider_id: Option<String>,
    model: Option<String>,
) -> AppResult<ChatSession> {
    let conn = lock(&state)?;
    let mut provider_id = provider_id.unwrap_or_default();
    let mut model = model.unwrap_or_default();
    if provider_id.trim().is_empty() || model.trim().is_empty() {
        let sessions = chat_sessions::list(&conn)?;
        if let Some(last) = sessions.first() {
            provider_id = last.provider_id.clone();
            model = last.model.clone();
        }
    }
    if provider_id.trim().is_empty() {
        return Err(AppError::Invalid("请先在 API 设置中配置对话平台".into()));
    }
    providers::get(&conn, &provider_id)?;
    if model.trim().is_empty() {
        return Err(AppError::Invalid("请选择对话模型".into()));
    }
    chat_sessions::create(&conn, provider_id.trim(), model.trim())
}

#[tauri::command]
pub fn rename_chat_session(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> AppResult<ChatSession> {
    let conn = lock(&state)?;
    chat_sessions::rename(&conn, &id, &title)
}

#[tauri::command]
pub fn delete_chat_session(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    chat_sessions::delete(&conn, &id)
}

#[tauri::command]
pub fn update_chat_session(
    state: State<'_, AppState>,
    id: String,
    provider_id: Option<String>,
    model: Option<String>,
    system_prompt: Option<String>,
) -> AppResult<ChatSession> {
    let conn = lock(&state)?;
    let mut session = chat_sessions::get(&conn, &id)?;
    if let Some(prompt) = system_prompt {
        session = chat_sessions::update_system_prompt(&conn, &session.id, &prompt)?;
    }
    if let (Some(provider), Some(model)) = (provider_id, model) {
        session = chat_sessions::update_model(&conn, &session.id, &provider, &model)?;
    }
    Ok(session)
}

#[tauri::command]
pub fn list_chat_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> AppResult<Vec<ChatMessage>> {
    let conn = lock(&state)?;
    chat_sessions::messages(&conn, &session_id)
}

#[tauri::command]
pub fn chat_session_usage(state: State<'_, AppState>, session_id: String) -> AppResult<ChatUsage> {
    let conn = lock(&state)?;
    chat_sessions::usage_totals(&conn, &session_id)
}

#[tauri::command]
pub fn cancel_chat_message(state: State<'_, AppState>, message_id: String) -> AppResult<bool> {
    if state.request_chat_cancel(&message_id) {
        return Ok(true);
    }
    let conn = lock(&state)?;
    if let Ok(message) = chat_sessions::message(&conn, &message_id)
        && message.status == "streaming"
    {
        chat_sessions::set_status(&conn, &message_id, "cancelled", None)?;
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub async fn send_chat_message(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: ChatSendInput,
) -> AppResult<ChatMessage> {
    let (session, assistant, history, provider) = {
        let conn = lock(&state)?;
        let mut session = chat_sessions::get(&conn, &input.session_id)?;

        let provider_id = input
            .provider_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(&session.provider_id)
            .to_string();
        let model = input
            .model
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(&session.model)
            .to_string();
        if provider_id != session.provider_id || model != session.model {
            session = chat_sessions::update_model(&conn, &session.id, &provider_id, &model)?;
        }
        if let Some(prompt) = input.system_prompt.as_deref() {
            session = chat_sessions::update_system_prompt(&conn, &session.id, prompt)?;
        }

        let content = input.content.trim().to_string();
        let mut paths = Vec::new();
        for path in &input.image_paths {
            let trimmed = path.trim();
            if trimmed.is_empty() || paths.iter().any(|p: &String| p == trimmed) {
                continue;
            }
            if !std::path::Path::new(trimmed).exists() {
                return Err(AppError::Invalid(format!("参考图不存在：{trimmed}")));
            }
            paths.push(trimmed.to_string());
        }
        if content.is_empty() && paths.is_empty() {
            return Err(AppError::Invalid("请输入内容或添加参考图".into()));
        }

        let provider = providers::get(&conn, &provider_id)?;
        chat_sessions::append(
            &conn,
            &session.id,
            "user",
            &content,
            &provider_id,
            &model,
            &paths,
            "done",
        )?;
        if content.is_empty() {
            chat_sessions::auto_title(&conn, &session.id, &paths.join(" "));
        } else {
            chat_sessions::auto_title(&conn, &session.id, &content);
        }
        let assistant = chat_sessions::append(
            &conn,
            &session.id,
            "assistant",
            "",
            &provider_id,
            &model,
            &[],
            "streaming",
        )?;
        let history = chat_sessions::history_before(&conn, &session.id, assistant.seq)?;
        chat_sessions::touch(&conn, &session.id)?;
        (session, assistant, history, provider)
    };

    Ok(run_chat_turn_later(
        app,
        state.inner().clone(),
        session,
        assistant.clone(),
        history,
        provider,
    ))
    .map(|_| assistant)
}

#[tauri::command]
pub async fn retry_chat_message(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    message_id: String,
) -> AppResult<ChatMessage> {
    let (session, assistant, history, provider) = {
        let conn = lock(&state)?;
        let mut assistant = chat_sessions::reset_for_retry(&conn, &message_id)?;
        let session = chat_sessions::get(&conn, &assistant.session_id)?;
        if assistant.provider_id != session.provider_id || assistant.model != session.model {
            chat_sessions::update_target(&conn, &assistant.id, &session.provider_id, &session.model)?;
            assistant = chat_sessions::message(&conn, &assistant.id)?;
        }
        let provider = providers::get(&conn, &assistant.provider_id)?;
        let history = chat_sessions::history_before(&conn, &session.id, assistant.seq)?;
        chat_sessions::touch(&conn, &session.id)?;
        (session, assistant, history, provider)
    };
    Ok(run_chat_turn_later(
        app,
        state.inner().clone(),
        session,
        assistant.clone(),
        history,
        provider,
    ))
    .map(|_| assistant)
}

fn run_chat_turn_later(
    app: tauri::AppHandle,
    state: AppState,
    session: ChatSession,
    assistant: ChatMessage,
    history: Vec<chat_sessions::HistoryMessage>,
    provider: Provider,
) {
    let cancel = Arc::new(AtomicBool::new(false));
    state.register_chat_cancel(&assistant.id, cancel.clone());
    tauri::async_runtime::spawn(async move {
        let _ = run_chat_turn(app, state, session, assistant, history, provider, cancel).await;
    });
}

async fn run_chat_turn(
    app: tauri::AppHandle,
    state: AppState,
    session: ChatSession,
    assistant: ChatMessage,
    history: Vec<chat_sessions::HistoryMessage>,
    provider: Provider,
    cancel: Arc<AtomicBool>,
) -> ChatMessage {
    let refs = history.iter().rev().find(|item| item.role == "user")
        .map(|item| item.attachments.clone()).unwrap_or_default();
    let upload_state = state.clone();
    let upload = tauri::async_runtime::spawn_blocking(move ||
        crate::media_storage::upload_generation_inputs(&upload_state, &refs, false)
    ).await.map_err(|err| err.to_string()).and_then(|result| result.map_err(|err| err.to_string()));
    let outcome: Result<chat_stream::StreamOutcome, String> =
        if let Err(error) = upload {
            Err(error)
        } else if provider.transport != Transport::Http {
            let last_user = history.iter().rev().find(|item| item.role == "user");
            let request = ChatRequest {
                provider_id: provider.id.clone(),
                model: session.model.clone(),
                system_prompt: session.system_prompt.clone(),
                user_prompt: last_user.map(|item| item.content.clone()).unwrap_or_default(),
                image_paths: last_user
                    .map(|item| item.attachments.clone())
                    .unwrap_or_default(),
                run_id: None,
                history: Vec::new(),
                temperature: None,
                max_tokens: None,
            };
            let cancel_cli = cancel.clone();
            let emit_app = app.clone();
            let emit_session = session.id.clone();
            let emit_message = assistant.id.clone();
            match tauri::async_runtime::spawn_blocking(move || {
                let mut on_chunk = |chunk: chat_stream::StreamChunk<'_>| {
                    if let chat_stream::StreamChunk::Content(piece) = chunk {
                        emit_chat_event(
                            &emit_app,
                            ChatStreamEvent {
                                session_id: emit_session.clone(),
                                message_id: emit_message.clone(),
                                kind: "delta".into(),
                                delta: Some(piece.to_string()),
                                error: None,
                                message: None,
                            },
                        );
                    }
                    !cancel_cli.load(Ordering::Relaxed)
                };
                local_cli::chat_stream_with_cancel(
                    provider.transport,
                    &request,
                    Some(&cancel_cli),
                    &mut on_chunk,
                )
            })
            .await
            {
                Ok(Ok(resp)) => Ok(chat_stream::StreamOutcome {
                    content: resp.reply,
                    reasoning: resp.reasoning.unwrap_or_default(),
                    usage: ChatUsage::default(),
                    cancelled: resp.cancelled,
                    error: None,
                }),
                Ok(Err(err)) => Err(err),
                Err(err) => Err(err.to_string()),
            }
        } else {
            let key = provider.active_key();
            let cache_dir = state.0.data_dir.join("preview-cache");
            match key {
                Some(key) => match chat_stream::build_messages_with_cache(
                    &session.system_prompt,
                    &history,
                    Some(&cache_dir),
                ) {
                    Ok(messages) => {
                        let emit_app = app.clone();
                        let emit_session = session.id.clone();
                        let emit_message = assistant.id.clone();
                        let model = session.model.clone();
                        let base_url = provider.base_url.clone();
                        let join = tauri::async_runtime::spawn_blocking(move || {
                            let mut on_delta = |piece: &str| {
                                emit_chat_event(
                                    &emit_app,
                                    ChatStreamEvent {
                                        session_id: emit_session.clone(),
                                        message_id: emit_message.clone(),
                                        kind: "delta".into(),
                                        delta: Some(piece.to_string()),
                                        error: None,
                                        message: None,
                                    },
                                );
                                true
                            };
                            chat_stream::stream_completion(
                                &base_url,
                                &key,
                                &model,
                                messages,
                                &cancel,
                                &mut on_delta,
                            )
                        })
                        .await;
                        match join {
                            Ok(result) => result,
                            Err(err) => Err(err.to_string()),
                        }
                    }
                    Err(err) => Err(err),
                },
                None => Err("未配置该平台的密钥，请先在 API 设置中填写".into()),
            }
        };

    let (status, content, error, usage) = match outcome {
        Ok(out) if out.error.is_some() => {
            ("failed", out.content, out.error, out.usage)
        }
        Ok(out) if out.cancelled => ("cancelled", out.content, None, out.usage),
        Ok(out) => ("done", out.content, None, out.usage),
        Err(err) => ("failed", String::new(), Some(err), ChatUsage::default()),
    };

    let final_message = {
        let conn = match state.0.db.lock() {
            Ok(conn) => conn,
            Err(_) => {
                state.release_chat_cancel(&assistant.id);
                log::error!("对话写回失败：数据库连接不可用");
                return assistant;
            }
        };
        let result = chat_sessions::finish(
            &conn,
            &assistant.id,
            &content,
            status,
            error.as_deref(),
            &usage,
        );
        let _ = chat_sessions::touch(&conn, &session.id);
        match result {
            Ok(message) => message,
            Err(err) => {
                log::error!("对话写回失败：{err}");
                assistant.clone()
            }
        }
    };

    state.release_chat_cancel(&assistant.id);
    emit_chat_event(
        &app,
        ChatStreamEvent {
            session_id: session.id.clone(),
            message_id: final_message.id.clone(),
            kind: if status == "done" {
                "done".into()
            } else {
                "stop".into()
            },
            delta: None,
            error: final_message.error.clone(),
            message: Some(final_message.clone()),
        },
    );
    final_message
}

#[tauri::command]
pub fn list_ecommerce_presets(
    state: State<'_, AppState>,
    workflow: Option<String>,
) -> AppResult<Vec<crate::ecommerce::EcommercePreset>> {
    let conn = lock(&state)?;
    crate::ecommerce::list_presets(&conn, workflow.as_deref())
}

#[tauri::command]
pub fn save_ecommerce_preset(
    state: State<'_, AppState>,
    input: crate::ecommerce::SaveEcommercePresetInput,
) -> AppResult<crate::ecommerce::EcommercePreset> {
    let conn = lock(&state)?;
    crate::ecommerce::save_preset(&conn, &new_id(), input)
}

#[tauri::command]
pub fn delete_ecommerce_preset(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    crate::ecommerce::delete_preset(&conn, &id)
}

#[tauri::command]
pub fn list_video_groups(state: State<'_, AppState>) -> AppResult<Vec<crate::video_workbench::VideoAssetGroup>> {
    let conn = lock(&state)?;
    crate::video_workbench::list_groups(&conn)
}

#[tauri::command]
pub fn create_video_group(
    state: State<'_, AppState>,
    input: crate::video_workbench::VideoAssetGroupInput,
) -> AppResult<crate::video_workbench::VideoAssetGroup> {
    let conn = lock(&state)?;
    crate::video_workbench::create_group(&conn, &new_id(), input)
}

#[tauri::command]
pub fn update_video_group(
    state: State<'_, AppState>,
    id: String,
    input: crate::video_workbench::VideoAssetGroupInput,
) -> AppResult<crate::video_workbench::VideoAssetGroup> {
    let conn = lock(&state)?;
    crate::video_workbench::update_group(&conn, &id, input)
}

#[tauri::command]
pub fn delete_video_group(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    crate::video_workbench::delete_group(&conn, &id)
}

#[tauri::command]
pub fn scan_video_groups(state: State<'_, AppState>) -> AppResult<usize> {
    let conn = lock(&state)?;
    let prefs = read_app_preferences(&conn, &state.current_output_dir())?;
    let dir = if prefs.video_asset_dir.trim().is_empty() {
        state.current_output_dir().join("video_workbench").join("assets")
    } else {
        PathBuf::from(prefs.video_asset_dir.trim())
    };
    crate::video_workbench::scan_directory_groups(&conn, &dir)
}

#[tauri::command]
pub fn list_video_jobs(state: State<'_, AppState>) -> AppResult<Vec<crate::video_workbench::VideoWorkbenchJob>> {
    let conn = lock(&state)?;
    crate::video_workbench::list_jobs(&conn)
}

fn validate_video_model(provider: &Provider, model: &str) -> AppResult<()> {
    let runway_default = provider.models.is_empty()
        && matches!(provider.base_url.trim_end_matches('/'), "https://api.dev.runwayml.com" | "https://api.dev.runwayml.com/v1")
        && matches!(model, "gen4.5" | "seedance2_5");
    let configured = provider.model_kinds.get(model) == Some(&image_client::ModelKind::Video);
    if provider.transport != Transport::Http || !(configured || runway_default) {
        return Err(AppError::Invalid("请选择已配置的视频 API 平台与模型".into()));
    }
    Ok(())
}

fn video_output_dir(prefs: &AppPreferences, default: &Path) -> PathBuf {
    if prefs.video_output_dir.trim().is_empty() {
        default.join("video_workbench").join("outputs")
    } else {
        PathBuf::from(prefs.video_output_dir.trim())
    }
}

fn resolve_video_reference_storage(
    default_source: crate::media_storage::VideoSource,
    params: &serde_json::Value,
) -> Result<(crate::media_storage::VideoSource, bool), String> {
    let source = match params.get("referenceSource").filter(|value| !value.is_null()) {
        Some(value) => serde_json::from_value(value.clone())
            .map_err(|_| "视频参考素材来源无效".to_owned())?,
        None => default_source,
    };
    let requested = match params
        .get("uploadToMediaStorage")
        .filter(|value| !value.is_null())
    {
        Some(value) => value
            .as_bool()
            .ok_or_else(|| "图床上传选项无效".to_owned())?,
        None => false,
    };
    Ok((source, requested))
}

fn submit_video_attempt(state: &AppState, job: &VideoWorkbenchJob) -> Result<(Option<String>, Option<String>), SubmitError> {
    let config = (|| -> AppResult<_> {
        let conn = lock(state)?;
        let provider = providers::get(&conn, &job.provider_id)?;
        validate_video_model(&provider, &job.model)?;
        let key = provider.active_key()
            .ok_or_else(|| AppError::Invalid("请先在 API 设置为所选视频平台配置密钥".into()))?;
        if YanzuChannel::from_base(&provider.base_url).is_some() {
            video_workbench::yanzu::bind_key(&conn, &provider, job)?;
        }
        let default_dir = state.current_output_dir();
        let prefs = read_app_preferences(&conn, &default_dir)?;
        let output_dir = video_output_dir(&prefs, &default_dir);
        Ok((provider.base_url, key, prefs.video_asset_public_base_url, prefs.video_reference_source, output_dir))
    })().map_err(|error| error.to_string())?;
    let (base_url, key, public_base_url, source, output_dir) = config;
    let channel = YanzuChannel::from_base(&base_url);
    let uploader = if channel == Some(YanzuChannel::Personal) {
        crate::media_storage::upload_generation_inputs(state, &job.image_paths, true)
            .map_err(|error| error.to_string())?;
        None
    } else if job.image_paths.is_empty() {
        None
    } else {
        let (source, requested) = resolve_video_reference_storage(source, &job.params)?;
        crate::media_storage::video_uploader(state, source, requested, &public_base_url)
            .map_err(|error| error.to_string())?
    };
    video_workbench::submit_remote_video_job(
        &base_url, &key, job, &public_base_url, &output_dir, uploader.as_ref(),
        |proof| {
            let conn = lock(state).map_err(|e| e.to_string())?;
            let changed = conn.execute(
                "UPDATE video_workbench_jobs SET params_json = json_set(params_json, '$.happywanPreflight', json(?1))
                 WHERE id = ?2 AND attempts = ?3 AND status = 'queued'",
                rusqlite::params![proof.to_string(), job.id, job.attempts],
            ).map_err(|e| e.to_string())?;
            if changed == 0 { return Err("视频任务已取消或已重试".into()); }
            Ok(())
        },
    )
}

async fn run_video_submission(state: &AppState, mut job: VideoWorkbenchJob) -> AppResult<VideoWorkbenchJob> {
    let mut delay = Duration::ZERO;
    loop {
        let state_for_request = state.clone();
        let job_for_request = job.clone();
        let outcome = tauri::async_runtime::spawn_blocking(move || {
            if !delay.is_zero() {
                std::thread::sleep(delay);
            }
            let current = lock(&state_for_request).and_then(|conn| video_workbench::get_job(&conn, &job_for_request.id))
                .map_err(|error| error.to_string())?;
            if current.status != "queued" || current.attempts != job_for_request.attempts {
                return Err(SubmitError::from("视频提交已取消".to_string()));
            }
            submit_video_attempt(&state_for_request, &job_for_request)
        }).await.unwrap_or_else(|error| Err(SubmitError::from(error.to_string())));

        let (status, remote_id, result_path, error, retryable) = match outcome {
            Ok((remote_id, result_path)) => {
                let status = if result_path.is_some() { "succeeded" } else { "running" };
                (status, remote_id, result_path, None, false)
            }
            Err(error) => {
                delay = error.retry_delay;
                ("failed", None, None, Some(error.message), error.retryable)
            }
        };
        let (updated, should_submit) = record_video_outcome(
            state, &job, status, remote_id.as_deref(), result_path.as_deref(), error.as_deref(), retryable,
        )?;
        if !should_submit {
            return Ok(updated);
        }
        job = updated;
    }
}

fn record_video_outcome(
    state: &AppState,
    job: &VideoWorkbenchJob,
    status: &str,
    remote_id: Option<&str>,
    result_path: Option<&str>,
    error: Option<&str>,
    retryable: bool,
) -> AppResult<(VideoWorkbenchJob, bool)> {
    let updated = lock(state).and_then(|conn| {
        video_workbench::update_job_state(&conn, job, status, remote_id, result_path, error, retryable)
    });
    if let Some(path) = result_path
        && updated.as_ref().ok().and_then(|(job, _)| job.result_path.as_deref()) != Some(path)
        && let Err(error) = std::fs::remove_file(path)
        && error.kind() != std::io::ErrorKind::NotFound
    {
        log::warn!("清理未采用的视频输出失败：{error}");
    }
    updated
}

#[tauri::command]
pub async fn submit_video_workbench_job(
    state: State<'_, AppState>,
    mut input: CreateVideoJobInput,
) -> AppResult<VideoWorkbenchJob> {
    let job = {
        let conn = lock(&state)?;
        let provider = providers::get(&conn, &input.provider_id)?;
        validate_video_model(&provider, input.model.trim())?;
        let id = new_id();
        if YanzuChannel::from_base(&provider.base_url).is_some() {
            if !input.params.is_object() { input.params = serde_json::json!({}); }
            input.params["yanzuRequestId"] = id.clone().into();
            input.params["autoRetry"] = false.into();
        }
        video_workbench::create_job(&conn, &id, input)?
    };
    run_video_submission(&state, job).await
}

#[tauri::command]
pub async fn retry_video_workbench_job(state: State<'_, AppState>, id: String) -> AppResult<VideoWorkbenchJob> {
    let job = video_workbench::retry_job(&*lock(&state)?, &id)?;
    run_video_submission(&state, job).await
}

// The database survives editor teardown and application restarts. Only pick up
// remote jobs, never queued submissions. Slow downloads must not block the next job.
fn spawn_video_worker(state: AppState) {
    std::thread::spawn(move || {
        let mut workers = HashMap::new();
        loop {
            if let Err(error) = dispatch_video_polls(&state, &mut workers, Provider::active_key) {
                log::warn!("读取待取回视频任务失败：{error}");
            }
            std::thread::sleep(Duration::from_secs(5));
        }
    });
}

fn dispatch_video_polls(
    state: &AppState,
    workers: &mut HashMap<String, std::thread::JoinHandle<()>>,
    active_key: fn(&Provider) -> Option<String>,
) -> AppResult<()> {
    const MAX_DOWNLOADS: usize = 4;
    let ids = video_workbench::pending_download_ids(&*lock(state)?)?;
    workers.retain(|_, worker| !worker.is_finished());
    for id in ids {
        if workers.contains_key(&id) {
            continue;
        }
        while workers.len() >= MAX_DOWNLOADS {
            std::thread::sleep(Duration::from_millis(250));
            workers.retain(|_, worker| !worker.is_finished());
        }
        let state = state.clone();
        let job_id = id.clone();
        let worker = std::thread::Builder::new().name("video-poll".into()).spawn(move || {
            if let Err(error) = tauri::async_runtime::block_on(poll_video_job(&state, &job_id, active_key)) {
                log::warn!("后台查询视频任务 {job_id} 失败：{error}");
            }
        })?;
        workers.insert(id, worker);
    }
    Ok(())
}

struct VideoPoll<'a> {
    active: &'a Mutex<HashSet<String>>,
    id: &'a str,
}

impl Drop for VideoPoll<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(self.id);
        }
    }
}

#[tauri::command]
pub async fn poll_video_workbench_job(state: State<'_, AppState>, id: String) -> AppResult<VideoWorkbenchJob> {
    poll_video_job(&state, &id, Provider::active_key).await
}

async fn poll_video_job(
    state: &AppState,
    id: &str,
    active_key: fn(&Provider) -> Option<String>,
) -> AppResult<VideoWorkbenchJob> {
    // Claim before reading status so another poll cannot finish between the
    // snapshot and the claim, triggering a second download of the same file.
    let active = &state.0.video_polls;
    if !active.lock().map_err(|_| AppError::State("视频任务查询不可用".into()))?.insert(id.to_owned()) {
        return video_workbench::get_job(&*lock(state)?, id);
    }
    let _poll = VideoPoll { active, id };
    // Multiple desktop instances can share this database. Serialize downloads
    // of each local job across processes as well as within this instance.
    let mut instance_lock = None;
    let (job, base_url, api_key, output_dir) = {
        let conn = lock(state)?;
        let job = video_workbench::get_job(&conn, id)?;
        if job.status != "running" || job.remote_id.as_deref().is_none_or(|id| id.trim().is_empty()) {
            return Ok(job);
        }
        let provider = providers::get(&conn, &job.provider_id)?;
        if crate::db::now() - job.updated_at < video_workbench::video_poll_interval(&provider.base_url, &job.model) {
            return Ok(job);
        }
        if let Ok(uuid) = uuid::Uuid::parse_str(id) {
            let path = state.0.data_dir.join(format!("video-{uuid}.lock"));
            let file = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&path)?;
            match file.try_lock() {
                Ok(()) => instance_lock = Some((path, file)),
                Err(std::fs::TryLockError::WouldBlock) => return Ok(job),
                Err(std::fs::TryLockError::Error(error)) => return Err(error.into()),
            }
            let current = video_workbench::get_job(&conn, id)?;
            if current.status != job.status || current.attempts != job.attempts
                || current.updated_at != job.updated_at || current.remote_id != job.remote_id {
                return Ok(current);
            }
        }
        let key = if job.params["yanzuRequestId"].is_string() {
            video_workbench::yanzu::poll_key(&provider, &job)?
        } else {
            active_key(&provider).ok_or_else(|| AppError::Invalid("缺少该平台的 API 密钥".into()))?
        };
        let default_dir = state.current_output_dir();
        let prefs = read_app_preferences(&conn, &default_dir)?;
        (job, provider.base_url, key, video_output_dir(&prefs, &default_dir))
    };

    let job_for_request = job.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        if let Some(channel) = YanzuChannel::from_base(&base_url)
            && job_for_request.remote_id.as_deref() == Some("yanzu:receipt")
        {
            let id = video_workbench::yanzu::receipt(channel, &base_url, &api_key, &job_for_request)?;
            return Ok((("running".to_owned(), None, None), id));
        }
        video_workbench::poll_remote_video_job(&base_url, &api_key, &job_for_request, &output_dir)
            .map(|outcome| (outcome, None))
    }).await.unwrap_or_else(|error| Err(error.to_string()));

    let ((status, result_path, error), remote_id) = match outcome {
        Ok(outcome) => outcome,
        // Re-query the same job after a network or download error.
        Err(error) => (("running".into(), None, Some(error)), None),
    };
    let (updated, should_submit) = record_video_outcome(
        state, &job, &status, remote_id.as_deref(), result_path.as_deref(), error.as_deref(), status == "failed",
    )?;
    if updated.status != "running" && let Some((path, file)) = instance_lock {
        drop(file);
        let _ = std::fs::remove_file(path);
    }
    if should_submit {
        return run_video_submission(state, updated).await;
    }
    Ok(updated)
}

#[tauri::command]
pub fn cancel_video_workbench_job(state: State<'_, AppState>, id: String) -> AppResult<VideoWorkbenchJob> {
    video_workbench::cancel_job(&*lock(&state)?, &id)
}

#[tauri::command]
pub fn delete_video_workbench_job(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    crate::video_workbench::delete_job(&conn, &id)
}

#[tauri::command]
pub fn clear_finished_video_jobs(state: State<'_, AppState>) -> AppResult<usize> {
    let conn = lock(&state)?;
    crate::video_workbench::clear_finished_jobs(&conn)
}

#[cfg(test)]
mod background_video_tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    fn fixture() -> (AppState, String, TcpListener) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let dir = std::env::temp_dir().join(format!("xiaomei-video-{}", new_id()));
        std::fs::create_dir(&dir).unwrap();
        let conn = crate::db::open(&dir.join("jobs.sqlite")).unwrap();
        conn.execute(
            "INSERT INTO providers (id,name,base_url,created_at,updated_at) VALUES ('mock','test',?1,0,0)",
            [format!("http://{}", server.local_addr().unwrap())],
        ).unwrap();
        let id = new_id();
        let job = video_workbench::create_job(&conn, &id, CreateVideoJobInput {
            group_id: String::new(), group_name: "test".into(), image_paths: vec![],
            provider_id: "mock".into(), model: "video".into(), prompt: "test".into(),
            params: serde_json::json!({"autoRetry":true}),
        }).unwrap();
        assert!(video_workbench::pending_download_ids(&conn).unwrap().is_empty());
        video_workbench::update_job_state(&conn, &job, "running", Some("original"), None, None, false).unwrap();
        (AppState::new(conn, dir.clone(), dir).unwrap(), id, server)
    }

    fn reply(server: &TcpListener, path: &str, status: u16, body: &str) {
        server.set_nonblocking(true).unwrap();
        let start = std::time::Instant::now();
        let mut stream = loop {
            match server.accept() {
                Ok((stream, _)) => break stream,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock && start.elapsed() < Duration::from_secs(5) => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(e) => panic!("waiting for {path}: {e}"),
            }
        };
        stream.set_nonblocking(false).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let (headers, _) = crate::image_client::tests::read_http_request(&mut stream);
        assert!(headers.starts_with(&format!("GET {path} HTTP/")));
        if path == "/movie.mp4" {
            assert!(!headers.to_lowercase().contains("authorization:"));
        }
        write!(stream, "HTTP/1.1 {status} Status\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
    }

    fn tick(state: &AppState) -> std::thread::JoinHandle<()> {
        let mut workers = HashMap::new();
        dispatch_video_polls(state, &mut workers, |_| Some("test".into())).unwrap();
        assert_eq!(workers.len(), 1);
        workers.into_values().next().unwrap()
    }

    #[test]
    fn background_video_recovers_after_timeout_and_restart_without_canvas() {
        let (state, id, server) = fixture();
        let dir = state.0.data_dir.clone();
        let body = format!(r#"{{"status":"completed","url":"http://{}/movie.mp4"}}"#, server.local_addr().unwrap());
        let first = tick(&state);
        reply(&server, "/v1/videos/generations/original", 200, &body);
        reply(&server, "/movie.mp4", 504, "timeout");
        first.join().unwrap();
        let job = video_workbench::get_job(&*lock(&state).unwrap(), &id).unwrap();
        assert_eq!(job.status, "running");
        assert!(job.error.unwrap().contains("504"));
        assert_eq!(job.remote_id.as_deref(), Some("original"));
        drop(state);

        let conn = crate::db::open(&dir.join("jobs.sqlite")).unwrap();
        video_workbench::recover_interrupted(&conn).unwrap();
        let state = AppState::new(conn, dir.clone(), dir.clone()).unwrap();
        let second = tick(&state);
        reply(&server, "/v1/videos/generations/original", 200, &body);
        let other = AppState::new(crate::db::open(&dir.join("jobs.sqlite")).unwrap(), dir.clone(), dir.clone()).unwrap();
        for window in [&state, &other] {
            let snapshot = tauri::async_runtime::block_on(poll_video_job(window, &id, |_| panic!("duplicate request"))).unwrap();
            assert_eq!(snapshot.status, "running");
        }
        reply(&server, "/movie.mp4", 200, "movie");
        second.join().unwrap();
        let job = video_workbench::get_job(&*lock(&state).unwrap(), &id).unwrap();
        assert_eq!(job.status, "succeeded");
        assert_eq!(job.attempts, 1);
        assert!(job.error.is_none());
        assert_eq!(std::fs::read(job.result_path.unwrap()).unwrap(), b"movie");
        assert!(video_workbench::pending_download_ids(&*lock(&state).unwrap()).unwrap().is_empty());
        drop((state, other));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn background_video_cancellation_prevents_late_download_from_reopening_job() {
        let (state, id, server) = fixture();
        let dir = state.0.data_dir.clone();
        let worker = tick(&state);
        let body = format!(r#"{{"status":"completed","url":"http://{}/movie.mp4"}}"#, server.local_addr().unwrap());
        reply(&server, "/v1/videos/generations/original", 200, &body);
        video_workbench::cancel_job(&*lock(&state).unwrap(), &id).unwrap();
        reply(&server, "/movie.mp4", 200, "movie");
        worker.join().unwrap();
        let job = video_workbench::get_job(&*lock(&state).unwrap(), &id).unwrap();
        assert_eq!(job.status, "cancelled");
        assert!(job.result_path.is_none());
        assert!(video_workbench::pending_download_ids(&*lock(&state).unwrap()).unwrap().is_empty());
        assert!(!dir.join("video_workbench/outputs").join(format!("video_{id}_1.mp4")).exists());
        drop(state);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod video_reference_storage_tests {
    use super::*;
    use crate::media_storage::VideoSource;

    #[test]
    fn resolves_node_storage_overrides_and_falls_back_to_preferences() {
        assert_eq!(
            resolve_video_reference_storage(VideoSource::Temp6789, &serde_json::json!({})).unwrap(),
            (VideoSource::Temp6789, false)
        );
        assert_eq!(
            resolve_video_reference_storage(
                VideoSource::Temp6789,
                &serde_json::json!({"referenceSource": "auto", "uploadToMediaStorage": true})
            )
            .unwrap(),
            (VideoSource::Auto, true)
        );
        assert_eq!(
            resolve_video_reference_storage(
                VideoSource::Auto,
                &serde_json::json!({"referenceSource": "temp6789", "uploadToMediaStorage": false})
            )
            .unwrap(),
            (VideoSource::Temp6789, false)
        );
        assert_eq!(
            resolve_video_reference_storage(
                VideoSource::Auto,
                &serde_json::json!({"referenceSource": "publicUrl"})
            )
            .unwrap(),
            (VideoSource::PublicUrl, false)
        );
        assert!(resolve_video_reference_storage(
            VideoSource::Auto,
            &serde_json::json!({"referenceSource": "invalid"})
        )
        .is_err());
        assert!(resolve_video_reference_storage(
            VideoSource::Auto,
            &serde_json::json!({"uploadToMediaStorage": "yes"})
        )
        .is_err());
    }

    #[test]
    fn generic_http_node_storage_params_drive_video_uploader() {
        let state = AppState::new(
            crate::db::open_in_memory().unwrap(),
            PathBuf::from("out"),
            PathBuf::new(),
        )
        .unwrap();

        let (source, requested) = resolve_video_reference_storage(
            VideoSource::Auto,
            &serde_json::json!({"referenceSource": "temp6789", "uploadToMediaStorage": false}),
        )
        .unwrap();
        let temp_uploader = crate::media_storage::video_uploader(&state, source, requested, "").unwrap();
        assert!(temp_uploader.is_some());

        let (source, requested) = resolve_video_reference_storage(
            VideoSource::Auto,
            &serde_json::json!({"referenceSource": "publicUrl", "uploadToMediaStorage": false}),
        )
        .unwrap();
        assert!(crate::media_storage::video_uploader(&state, source, requested, "").is_err());
        assert!(
            crate::media_storage::video_uploader(&state, source, requested, "https://cdn.example.com")
                .unwrap()
                .is_none()
        );

        let (source, requested) = resolve_video_reference_storage(
            VideoSource::Auto,
            &serde_json::json!({"referenceSource": "auto", "uploadToMediaStorage": true}),
        )
        .unwrap();
        assert!(crate::media_storage::video_uploader(&state, source, requested, "").is_err());

        let (source, requested) = resolve_video_reference_storage(
            VideoSource::Auto,
            &serde_json::json!({"referenceSource": "auto", "uploadToMediaStorage": false}),
        )
        .unwrap();
        assert!(crate::media_storage::video_uploader(&state, source, requested, "").unwrap().is_none());
    }
}
