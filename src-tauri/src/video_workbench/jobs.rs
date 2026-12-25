use super::*;

pub(crate) fn pending_download_ids(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM video_workbench_jobs
         WHERE status = 'running' AND NULLIF(TRIM(remote_id), '') IS NOT NULL
         ORDER BY updated_at, created_at, id",
    )?;
    Ok(stmt.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?)
}

pub fn list_jobs(conn: &Connection) -> AppResult<Vec<VideoWorkbenchJob>> {
    let mut stmt = conn.prepare(
        "SELECT id, group_id, group_name, image_paths, provider_id, model, prompt,
                params_json, status, remote_id, result_path, error, created_at, updated_at, attempts
         FROM video_workbench_jobs
         ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map([], map_job)?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

pub fn create_job(
    conn: &Connection,
    id: &str,
    input: CreateVideoJobInput,
) -> AppResult<VideoWorkbenchJob> {
    if input.group_name.trim().is_empty() {
        return Err(AppError::Invalid("素材组名称不能为空".into()));
    }
    if input.prompt.trim().is_empty() {
        return Err(AppError::Invalid("视频提示词不能为空".into()));
    }
    if input.model.trim().is_empty() {
        return Err(AppError::Invalid("请选择视频模型".into()));
    }
    let now = crate::db::now();
    let paths_json = serde_json::to_string(&input.image_paths)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    let params_json = serde_json::to_string(&input.params)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO video_workbench_jobs
         (id, group_id, group_name, image_paths, provider_id, model, prompt, params_json,
          status, remote_id, result_path, error, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'queued', NULL, NULL, NULL, ?9, ?10)",
        params![
            id,
            input.group_id.trim(),
            input.group_name.trim(),
            paths_json,
            input.provider_id.trim(),
            input.model.trim(),
            input.prompt.trim(),
            params_json,
            now,
            now
        ],
    )?;
    get_job(conn, id)
}

pub fn get_job(conn: &Connection, id: &str) -> AppResult<VideoWorkbenchJob> {
    conn.query_row(
        "SELECT id, group_id, group_name, image_paths, provider_id, model, prompt,
                params_json, status, remote_id, result_path, error, created_at, updated_at, attempts
         FROM video_workbench_jobs
         WHERE id = ?1",
        params![id],
        map_job,
    )
    .map_err(|_| AppError::NotFound("视频任务不存在".into()))
}

/// Only the caller that atomically queued the next attempt may submit it.
pub fn update_job_state(
    conn: &Connection,
    previous: &VideoWorkbenchJob,
    status: &str,
    remote_id: Option<&str>,
    result_path: Option<&str>,
    error: Option<&str>,
    retryable: bool,
) -> AppResult<(VideoWorkbenchJob, bool)> {
    let auto_retry = status == "failed" && retryable && previous.attempts == 1
        && previous.params["autoRetry"].as_bool() == Some(true);
    let changed = conn.execute(
        "UPDATE video_workbench_jobs
         SET status = CASE WHEN ?1 THEN 'queued' ELSE ?2 END,
             remote_id = CASE WHEN ?1 THEN NULL ELSE COALESCE(?3, remote_id) END,
             result_path = CASE WHEN ?1 THEN NULL ELSE COALESCE(?4, result_path) END,
             error = CASE WHEN ?1 THEN NULL ELSE ?5 END,
             attempts = attempts + ?1,
             updated_at = ?6
         WHERE id = ?7 AND status = ?8 AND attempts = ?9",
        params![auto_retry, status, remote_id, result_path, error, crate::db::now(),
            previous.id, previous.status, previous.attempts],
    )?;
    let updated = get_job(conn, &previous.id)?;
    let should_submit = auto_retry && changed == 1 && updated.status == "queued"
        && updated.attempts == previous.attempts + 1;
    Ok((updated, should_submit))
}

pub fn retry_job(conn: &Connection, id: &str) -> AppResult<VideoWorkbenchJob> {
    let changed = conn.execute(
        "UPDATE video_workbench_jobs
         SET status = 'queued', attempts = attempts + 1, remote_id = NULL, result_path = NULL, error = NULL, updated_at = ?2,
             params_json = CASE WHEN json_type(params_json, '$.yanzuRequestId') = 'text'
                 THEN json_set(json_remove(params_json, '$.yanzuBase', '$.yanzuKeyId'), '$.yanzuRequestId', ?3)
                 ELSE params_json END
         WHERE id = ?1 AND status = 'failed'",
        params![id, crate::db::now(), uuid::Uuid::new_v4().to_string()],
    )?;
    if changed == 0 {
        return Err(AppError::State("只有失败的视频任务可以重试".into()));
    }
    get_job(conn, id)
}

pub fn cancel_job(conn: &Connection, id: &str) -> AppResult<VideoWorkbenchJob> {
    conn.execute(
        "UPDATE video_workbench_jobs SET status = 'cancelled', error = NULL, updated_at = ?2
         WHERE id = ?1 AND status IN ('queued', 'running')",
        params![id, crate::db::now()],
    )?;
    get_job(conn, id)
}

pub fn recover_interrupted(conn: &Connection) -> AppResult<()> {
    conn.execute(
        "UPDATE video_workbench_jobs SET status = 'running', remote_id = 'yanzu:receipt', updated_at = ?1
         WHERE status = 'queued' AND json_type(params_json, '$.yanzuRequestId') = 'text'
           AND json_type(params_json, '$.yanzuBase') = 'text'",
        [crate::db::now()],
    )?;
    conn.execute(
        "UPDATE video_workbench_jobs SET status = 'failed', error = '应用关闭时视频提交尚未完成，请重试。', updated_at = ?1
         WHERE status = 'queued' OR (status = 'running' AND NULLIF(TRIM(remote_id), '') IS NULL)",
        [crate::db::now()],
    )?;
    Ok(())
}

pub fn delete_job(conn: &Connection, id: &str) -> AppResult<()> {
    let affected = conn.execute(
        "DELETE FROM video_workbench_jobs WHERE id = ?1 AND status IN ('succeeded', 'failed', 'cancelled')",
        params![id],
    )?;
    if affected == 0 {
        get_job(conn, id)?;
        return Err(AppError::State("请先取消排队或运行中的视频任务".into()));
    }
    Ok(())
}

pub fn clear_finished_jobs(conn: &Connection) -> AppResult<usize> {
    let affected = conn.execute(
        "DELETE FROM video_workbench_jobs WHERE status IN ('succeeded', 'failed', 'cancelled')",
        [],
    )?;
    Ok(affected)
}
