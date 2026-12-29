use super::*;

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

pub(super) fn video_output_dir(prefs: &AppPreferences, default: &Path) -> PathBuf {
    if prefs.video_output_dir.trim().is_empty()
        || Path::new(prefs.video_output_dir.trim()) == default.join("video_workbench").join("outputs")
    {
        default.join("生成素材").join("视频")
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

// 工作台重试直接复用历史参数，提交前同步修正请求和任务记录。
fn correct_seedance_full_duration(conn: &rusqlite::Connection, job: &mut VideoWorkbenchJob) -> AppResult<()> {
    let model = job.model.split_whitespace().collect::<String>().to_ascii_lowercase()
        .replace('（', "(").replace('）', ")").replace('１', "1");
    if !matches!(model.as_str(), "seedance2.5(满血版)" | "seedance2.5(满血版)线路1") {
        return Ok(());
    }
    let Some(value) = job.params.get("duration") else { return Ok(()) };
    let seconds = value.as_f64().unwrap_or(10.0).round().clamp(1.0, 15.0) as u64;
    if value.as_u64() != Some(seconds) {
        let changed = conn.execute(
            "UPDATE video_workbench_jobs SET params_json = json_set(params_json, '$.duration', ?1)
             WHERE id = ?2 AND attempts = ?3 AND status = 'queued'",
            rusqlite::params![seconds, job.id, job.attempts],
        )?;
        if changed == 0 { return Err(AppError::State("视频任务已取消或已重试".into())); }
        job.params["duration"] = seconds.into();
    }
    Ok(())
}

fn submit_video_attempt(state: &AppState, job: &mut VideoWorkbenchJob) -> Result<(Option<String>, Option<String>), SubmitError> {
    let config = (|| -> AppResult<_> {
        let conn = lock(state)?;
        let provider = providers::get(&conn, &job.provider_id)?;
        validate_video_model(&provider, &job.model)?;
        let key = provider.active_key()
            .ok_or_else(|| AppError::Invalid("请先在 API 设置为所选视频平台配置密钥".into()))?;
        if YanzuChannel::from_base(&provider.base_url).is_some() {
            video_workbench::yanzu::bind_key(&conn, &provider, job)?;
        } else {
            correct_seedance_full_duration(&conn, job)?;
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
            let Some(proof) = proof else {
                let current = video_workbench::get_job(&conn, &job.id).map_err(|e| e.to_string())?;
                if current.status != "queued" || current.attempts != job.attempts {
                    return Err("视频任务已取消或已重试".into());
                }
                return Ok(());
            };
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
        let mut job_for_request = job.clone();
        let outcome = tauri::async_runtime::spawn_blocking(move || {
            if !delay.is_zero() {
                std::thread::sleep(delay);
            }
            let current = lock(&state_for_request).and_then(|conn| video_workbench::get_job(&conn, &job_for_request.id))
                .map_err(|error| error.to_string())?;
            if current.status != "queued" || current.attempts != job_for_request.attempts {
                return Err(SubmitError::from("视频提交已取消".to_string()));
            }
            submit_video_attempt(&state_for_request, &mut job_for_request)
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
        let outcome = video_workbench::update_job_state(&conn, job, status, remote_id, result_path, error, retryable)?;
        if let Some(path) = result_path
            && outcome.0.status == "succeeded"
            && outcome.0.result_path.as_deref() == Some(path)
            && let Err(err) = assets::register_video_result(&conn, Path::new(path))
        {
            // 索引失败时仍保留已下载的成片。
            log::warn!("视频素材登记失败：{err}");
        }
        Ok(outcome)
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
    background: Option<bool>,
    webview: tauri::Webview,
    queued: Option<tauri::ipc::JavaScriptChannelId>,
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
    if let Some(channel) = queued { let _ = channel.channel_on(webview).send(job.clone()); }
    if background == Some(true) {
        // Canvas needs the local id before uploads and provider submission finish.
        let state = state.inner().clone();
        let pending = job.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = run_video_submission(&state, pending).await {
                log::warn!("后台视频提交状态更新失败：{error}");
            }
        });
        return Ok(job);
    }
    run_video_submission(&state, job).await
}

#[tauri::command]
pub async fn retry_video_workbench_job(
    state: State<'_, AppState>, id: String, webview: tauri::Webview,
    queued: Option<tauri::ipc::JavaScriptChannelId>,
) -> AppResult<VideoWorkbenchJob> {
    let job = video_workbench::retry_job(&*lock(&state)?, &id)?;
    if let Some(channel) = queued { let _ = channel.channel_on(webview).send(job.clone()); }
    run_video_submission(&state, job).await
}

// The database survives editor teardown and application restarts. Only pick up
// remote jobs, never queued submissions. Slow downloads must not block the next job.
pub(super) fn spawn_video_worker(state: AppState) {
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
pub(crate) fn video_download_progress() -> std::collections::HashMap<String, video_workbench::VideoDownload> {
    video_workbench::download_snapshot()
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
    let partial_dir = output_dir.clone();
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
    if updated.status != "running" {
        video_workbench::discard_video_partial(&partial_dir, &job);
    }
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
    let conn = lock(&state)?;
    let job = video_workbench::cancel_job(&conn, &id)?;
    let default_dir = state.current_output_dir();
    if job.status == "cancelled" && let Ok(prefs) = read_app_preferences(&conn, &default_dir) {
        video_workbench::discard_video_partial(&video_output_dir(&prefs, &default_dir), &job);
    }
    Ok(job)
}

#[tauri::command]
pub fn delete_video_workbench_job(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    crate::video_workbench::delete_job(&conn, &id)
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

    #[test]
    fn retry_corrects_only_limited_seedance_full_models() {
        let (state, id, _server) = fixture();
        let conn = lock(&state).unwrap();
        conn.execute("UPDATE video_workbench_jobs SET status='failed', model='seedance2.5（满血版）',
            params_json=json_set(params_json, '$.duration', 30) WHERE id=?1", [&id]).unwrap();
        let mut job = video_workbench::retry_job(&conn, &id).unwrap();
        correct_seedance_full_duration(&conn, &mut job).unwrap();
        assert_eq!(job.params["duration"], 15);
        assert_eq!(video_workbench::get_job(&conn, &id).unwrap().params["duration"], 15);
        job.model = "seedance2.5（满血版） 线路1".into();
        job.params["duration"] = 30.into();
        correct_seedance_full_duration(&conn, &mut job).unwrap();
        assert_eq!(job.params["duration"], 15);
        job.model = "seedance2.5（满血版）线路2".into();
        job.params["duration"] = 30.into();
        correct_seedance_full_duration(&conn, &mut job).unwrap();
        assert_eq!(job.params["duration"], 30);
        job.model = "seedance2.5（满血版-按秒）".into();
        job.params["duration"] = 30.into();
        correct_seedance_full_duration(&conn, &mut job).unwrap();
        assert_eq!(job.params["duration"], 30);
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
        let results = assets::list(&*lock(&state).unwrap(), false).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(Some(&results[0].path), job.result_path.as_ref());
        assert_eq!(std::fs::read(job.result_path.unwrap()).unwrap(), b"movie");
        assert!(video_workbench::pending_download_ids(&*lock(&state).unwrap()).unwrap().is_empty());
        drop((state, other));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cancelled_submission_ignores_late_remote_id() {
        let (state, id, _server) = fixture();
        let dir = state.0.data_dir.clone();
        let running = video_workbench::get_job(&*lock(&state).unwrap(), &id).unwrap();
        record_video_outcome(&state, &running, "failed", None, None, Some("test"), false).unwrap();
        let job = video_workbench::retry_job(&*lock(&state).unwrap(), &id).unwrap();
        assert_eq!(job.status, "queued");
        video_workbench::cancel_job(&*lock(&state).unwrap(), &id).unwrap();
        let (updated, retry) = record_video_outcome(
            &state, &job, "running", Some("late"), None, None, false,
        ).unwrap();
        assert_eq!(updated.status, "cancelled");
        assert!(updated.remote_id.is_none() && !retry);
        drop(state);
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
        assert!(!dir.join("生成素材/视频").join(format!("video_{id}_1.mp4")).exists());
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
