use super::*;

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
pub fn supplement_task(state: State<'_, AppState>, id: String, missing: usize) -> AppResult<Task> {
    let task = {
        let conn = lock(&state)?;
        tasks::supplement(&conn, &id, missing)?
    };
    state.notify();
    Ok(task)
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

#[tauri::command(async)]
pub fn delete_task(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvas_images::before_cleanup(&conn, &state.0.data_dir, &id)?;
    tasks::delete(&conn, &id)
}

#[tauri::command(async)]
pub fn remove_canvas_log(state: State<'_, AppState>, id: String, clean_media: bool) -> AppResult<()> {
    let conn = lock(&state)?;
    if clean_media {
        canvas_images::before_cleanup(&conn, &state.0.data_dir, &id)?;
    }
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
