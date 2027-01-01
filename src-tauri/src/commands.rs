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
    pub runway_submissions: Mutex<HashSet<String>>,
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
        // A disconnected external drive must not prevent startup.
        let _ = assets::ensure_layout(&state.current_output_dir());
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
            runway_submissions: Mutex::new(HashSet::new()),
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

    pub(crate) fn generated_images(&self) -> PathBuf {
        self.current_output_dir().join("生成素材").join("图片")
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

        let out_dir = state.generated_images();
        let web_site = provider.as_ref().ok().and_then(|p| crate::web_provider::Site::for_transport(p.transport));
        let recording = provider.as_ref().is_ok_and(|p| p.transport == Transport::Http
            && image_client::traces_transfer(&p.base_url, &task))
            .then(image_client::transfer::Recording::start);
        let provider = provider.and_then(|provider| {
            crate::media_storage::upload_generation_inputs(
                &state, &task.reference_paths, task.kind == tasks::TaskKind::Video,
            )?;
            Ok(provider)
        });
        image_client::transfer::mark("检查图床及自动上传", None);
        let staged = task.params.get("localTypography").is_some();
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
                Some(key) => image_client::execute_streaming(&provider.base_url, &key, task, out_dir, |paths| {
                    // Typography renders to a temporary staging directory first.
                    if staged { return; }
                    let published = lock(&state).and_then(|conn| tasks::publish_images(&conn, task, paths));
                    if matches!(published, Ok(true)) {
                        let _ = app.emit("image-task-progress", &task.id);
                    }
                }),
                None => Err("未配置该平台的密钥".into()),
            },
            (Ok(_), None) => Err("此平台不支持生图".into()),
        });

        if task.params.get("protectCanvasResult").and_then(|v| v.as_bool()) == Some(true)
            && let Ok(paths) = &outcome
        {
            // The canvas can be closed while a job is running. Keep the ordinary
            // history files independent and let the canvas retry any failed copies.
            for path in paths {
                let _ = canvas_images::protect(&state.0.data_dir, Path::new(path), Some(&task.id));
            }
        }
        let Ok(guard) = state.0.db.lock() else {
            return;
        };
        let details = recording.and_then(|trace| {
            image_client::transfer::mark("收尾及等待数据库", None);
            trace.finish()
        });
        let finished = if task.provider_id == "dreamina_canvas" && outcome.as_ref().is_err_and(|e| e == local_cli::CANCELLED_ERR) {
            tasks::get(&guard, &task.id).and_then(|current| {
                if current.status == TaskStatus::Running { tasks::cancel(&guard, &task.id) }
                else { Ok(current) }
            })
        } else {
            tasks::finish_with_details(&guard, &task.id, outcome, details.as_deref())
        };
        // Decide before releasing the DB lock so only the last worker sees a complete batch.
        #[cfg(windows)]
        let notification = finished.as_ref().ok().and_then(|done| {
            done.notification_message(&guard).unwrap_or_else(|err| {
                log::warn!("读取生成通知失败：{err}");
                None
            })
        });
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
                if let Some(message) = notification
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

mod providers_and_tasks;
pub use providers_and_tasks::*;

mod asset_library;
mod canvas_images;
pub use canvas_images::*;
pub use asset_library::*;

mod workspaces;
pub use workspaces::*;

mod canvas_chat;
pub use canvas_chat::*;

mod preferences;
pub use preferences::*;

mod comfy;
pub use comfy::*;

mod canvas_transfer;
pub use canvas_transfer::*;

mod chat_sessions_api;
pub use chat_sessions_api::*;

mod ecommerce;
pub use ecommerce::*;

mod video_jobs;
pub use video_jobs::*;
