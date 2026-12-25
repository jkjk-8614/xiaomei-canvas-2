use super::*;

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
