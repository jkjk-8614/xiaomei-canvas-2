use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult};
use crate::image_client::{is_nano_banana_3, ImageOutputFormat, ModelKind};
use crate::providers;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TaskKind {
    #[serde(rename = "text2image", alias = "text2_image")]
    Text2Image,
    #[serde(rename = "image2image", alias = "image2_image")]
    Image2Image,
    #[serde(rename = "video")]
    Video,
}

impl TaskKind {
    fn as_str(self) -> &'static str {
        match self {
            TaskKind::Text2Image => "text2image",
            TaskKind::Image2Image => "image2image",
            TaskKind::Video => "video",
        }
    }

    fn parse(s: &str) -> AppResult<Self> {
        match s {
            "text2image" => Ok(TaskKind::Text2Image),
            "image2image" => Ok(TaskKind::Image2Image),
            "video" => Ok(TaskKind::Video),
            other => Err(AppError::Invalid(format!("未知任务类型：{other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

impl TaskStatus {
    fn as_str(self) -> &'static str {
        match self {
            TaskStatus::Queued => "queued",
            TaskStatus::Running => "running",
            TaskStatus::Succeeded => "succeeded",
            TaskStatus::Failed => "failed",
            TaskStatus::Cancelled => "cancelled",
        }
    }

    fn parse(s: &str) -> AppResult<Self> {
        match s {
            "queued" => Ok(TaskStatus::Queued),
            "running" => Ok(TaskStatus::Running),
            "succeeded" => Ok(TaskStatus::Succeeded),
            "failed" => Ok(TaskStatus::Failed),
            "cancelled" => Ok(TaskStatus::Cancelled),
            other => Err(AppError::Invalid(format!("未知任务状态：{other}"))),
        }
    }

    pub fn can_transition_to(self, next: TaskStatus) -> bool {
        use TaskStatus::*;
        matches!(
            (self, next),
            (Queued, Running)
                | (Queued, Cancelled)
                | (Running, Succeeded)
                | (Running, Failed)
                | (Running, Cancelled)
                | (Failed, Queued)
                | (Cancelled, Queued)
        )
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub kind: TaskKind,
    pub status: TaskStatus,
    pub provider_id: String,
    pub model: String,
    pub prompt: String,
    pub params: serde_json::Value,
    pub reference_paths: Vec<String>,
    pub result_paths: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub svg_paths: Vec<String>,
    pub error: Option<String>,
    #[serde(skip)]
    pub remote_id: Option<String>,
    pub attempts: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub started_at: Option<i64>,
    pub canvas_log_hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transfer_details: Option<String>,
}

impl Task {
    pub fn requested_images(&self) -> usize {
        self.params.get("n").and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, 16) as usize
    }

    #[cfg(any(windows, test))]
    pub fn notification_message(&self, conn: &Connection) -> AppResult<Option<String>> {
        let batch = &self.params["artworkBatch"];
        let (Some(id), Some(total)) = (batch["id"].as_str(), batch["total"].as_u64()) else {
            return Ok(self.completion_message());
        };
        if self.attempts > 1 {
            return Ok(self.completion_message());
        }
        if !matches!(self.status, TaskStatus::Succeeded | TaskStatus::Failed) {
            return Ok(None);
        }
        // Sequential runs may still have screens that haven't been submitted.
        let mut stmt = conn.prepare(
            "SELECT * FROM tasks WHERE json_extract(params, '$.artworkBatch.id') = ?1",
        )?;
        let mut finished = 0;
        let mut images = 0;
        let mut start = self.created_at;
        for row in stmt.query_map([id], row_to_task)? {
            let task = row?;
            if !matches!(task.status, TaskStatus::Succeeded | TaskStatus::Failed) {
                return Ok(None);
            }
            finished += 1;
            start = start.min(task.created_at);
            if task.status == TaskStatus::Succeeded {
                images += task.result_paths.len();
            }
        }
        let seconds = (self.updated_at - start).max(0);
        Ok((finished == total && images > 0).then(|| {
            format!("{} 批量生成结束，已生成 {images}/{total} 张图片，耗时 {seconds} 秒", self.model)
        }))
    }

    #[cfg(any(windows, test))]
    pub fn completion_message(&self) -> Option<String> {
        let count = self.result_paths.len();
        (self.status == TaskStatus::Succeeded && count > 0)
            .then(|| {
                let unit = if self.kind == TaskKind::Video { "条视频" } else { "张图片" };
                let seconds = (self.updated_at - self.started_at.unwrap_or(self.created_at)).max(0);
                if self.kind != TaskKind::Video && count < self.requested_images() {
                    return format!("{} 部分完成，已生成 {count}/{} 张，请查看历史记录", self.model, self.requested_images());
                }
                format!("{} 已完成，生成 {count} {unit}，耗时 {seconds} 秒", self.model)
            })
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub kind: TaskKind,
    pub provider_id: String,
    pub model: String,
    pub prompt: String,
    #[serde(default)]
    pub params: serde_json::Value,
    #[serde(default)]
    pub reference_paths: Vec<String>,
}

#[cfg(test)]
pub trait Runner {
    fn run(&self, task: &Task) -> Result<Vec<String>, String>;
}

fn json_column<T: serde::de::DeserializeOwned>(row: &Row, idx: usize, name: &str) -> rusqlite::Result<T> {
    let text: String = row.get(name)?;
    serde_json::from_str(&text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn row_to_task(row: &Row) -> rusqlite::Result<Task> {
    let kind_text: String = row.get("kind")?;
    let status_text: String = row.get("status")?;
    let kind = TaskKind::parse(&kind_text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let status = TaskStatus::parse(&status_text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let (svg_paths, result_paths) = json_column::<Vec<String>>(row, 8, "result_paths")?
        .into_iter()
        .partition(|path| Path::new(path).extension().is_some_and(|extension| extension == "svg"));
    Ok(Task {
        id: row.get("id")?,
        kind,
        status,
        provider_id: row.get("provider_id")?,
        model: row.get("model")?,
        prompt: row.get("prompt")?,
        params: json_column(row, 6, "params")?,
        reference_paths: json_column(row, 7, "reference_paths")?,
        result_paths,
        svg_paths,
        error: row.get("error")?,
        remote_id: row.get("remote_id")?,
        attempts: row.get("attempts")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        started_at: row.get("started_at")?,
        canvas_log_hidden: row.get("canvas_log_hidden")?,
        transfer_details: row.get("transfer_details")?,
    })
}

fn validate_http_image_model(provider: &providers::Provider, model: &str) -> AppResult<()> {
    if provider.transport != providers::Transport::Http {
        return Ok(());
    }
    let model = model.trim();
    let configured = provider.model_kinds.get(model).copied();
    if configured == Some(ModelKind::Other) || (configured.is_none() && crate::image_client::is_media_service(model)) {
        return Err(AppError::Invalid("生图任务不能使用其他类型模型，请重新选择图片模型".into()));
    }
    let kind = configured.unwrap_or_else(|| providers::default_model_kind(provider.transport, model));
    if matches!(kind, ModelKind::Chat | ModelKind::Video) {
        return Err(AppError::Invalid("生图任务不能使用对话或视频模型，请重新选择图片模型".into()));
    }
    Ok(())
}

fn validate_reference_paths(paths: &[String]) -> AppResult<()> {
    for (index, path) in paths.iter().enumerate() {
        let extension = Path::new(path).extension().and_then(|s| s.to_str()).unwrap_or_default();
        if !matches!(extension.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "avif") {
            return Err(AppError::Invalid(format!("第 {} 张参考图格式不支持，请选择 PNG、JPEG、WebP、GIF、BMP 或 AVIF 图片", index + 1)));
        }
    }
    Ok(())
}

fn validate(conn: &Connection, input: &TaskInput) -> AppResult<()> {
    if input.prompt.trim().is_empty() {
        return Err(AppError::Invalid("提示词不能为空".into()));
    }
    if input.model.trim().is_empty() {
        return Err(AppError::Invalid("请选择模型".into()));
    }
    match input.kind {
        TaskKind::Image2Image if input.reference_paths.is_empty() => {
            return Err(AppError::Invalid("图生图至少需要一张参考图".into()));
        }
        TaskKind::Image2Image => validate_reference_paths(&input.reference_paths)?,
        TaskKind::Text2Image if !input.reference_paths.is_empty() => {
            return Err(AppError::Invalid("文生图不能包含参考图".into()));
        }
        _ => {}
    }
    let provider = providers::get(conn, &input.provider_id)?;
    if ImageOutputFormat::from_params(&input.params).map_err(AppError::Invalid)?.is_some()
        && (provider.transport != providers::Transport::Http
            || !is_nano_banana_3(&input.model)
            || input.params.get("canvasExpansion").is_some()
            || input.params.get("canvasSmartEdit").is_some())
    {
        return Err(AppError::Invalid("透明 PNG 和分层 SVG 需要选择 Nano Banana 3 生图模型".into()));
    }
    if input.params.get("canvasExpansion").is_some()
        && (provider.transport != providers::Transport::Http || input.kind != TaskKind::Image2Image || input.reference_paths.len() != 1)
    {
        return Err(AppError::Invalid("扩图需要一张原图和支持图片编辑的 HTTP 模型".into()));
    }
    if input.params.get("canvasSmartEdit").is_some()
        && (provider.transport != providers::Transport::Http || input.kind != TaskKind::Image2Image
            || input.reference_paths.len() != 1 || input.params.get("canvasExpansion").is_some())
    {
        return Err(AppError::Invalid("局部修改需要一张原图和支持遮罩编辑的 HTTP 模型".into()));
    }
    if matches!(provider.transport, providers::Transport::Codex | providers::Transport::Antigravity) {
        return crate::local_cli::agent_image::validate(&provider, input).map_err(AppError::Invalid);
    }
    if provider.transport == providers::Transport::DreaminaCanvas
        && (!provider.models.contains(&input.model) || provider.model_kinds.get(&input.model) != Some(&ModelKind::Image))
    {
        return Err(AppError::Invalid("请先在即梦画布 CLI 拉取并启用图片模型".into()));
    }
    if provider.transport == providers::Transport::DoubaoCli {
        crate::local_cli::doubao::validate(input).map_err(AppError::Invalid)?;
        if input.kind == TaskKind::Video { return Ok(()); }
    }
    if input.kind == TaskKind::Video {
        if provider.transport != providers::Transport::Flow {
            return Err(AppError::Invalid("此任务需要 Google Flow 视频平台".into()));
        }
        return crate::google_flow::video_input(&input.provider_id, &input.model, &input.prompt, &input.reference_paths, &input.params)
            .map(|_| ()).map_err(AppError::Invalid);
    }
    if input.params.get("video").is_some() {
        return Err(AppError::Invalid("图片任务不能包含视频参数".into()));
    }
    if !provider.models.is_empty() && !provider.models.contains(&input.model) {
        return Err(AppError::Invalid("模型不在该平台的模型列表中".into()));
    }
    validate_http_image_model(&provider, &input.model)
}

pub fn create(conn: &Connection, id: &str, input: TaskInput) -> AppResult<Task> {
    // The web-only picker owns the account options. Keep its queue identity out of API lists.
    if input.provider_id == "doubao" {
        let kind = providers::Transport::Doubao;
        let (name, models) = crate::local_cli::profile(kind);
        let p = providers::enable_cli(conn, kind, name, models)?;
        if p.transport != kind || !matches!(input.params["size"].as_str(), Some("自动"|"1:1"|"3:4"|"4:3"|"2:3"|"3:2"|"9:16"|"16:9"|"9:21"|"21:9"))
            || input.params["n"] != 1 {
            return Err(AppError::Invalid("请检查豆包画面比例和数量".into()));
        }
    }
    validate(conn, &input)?;
    let ts = now();
    let params_text = if input.params.is_null() {
        "{}".to_string()
    } else {
        input.params.to_string()
    };
    conn.execute(
        "INSERT INTO tasks (id, kind, status, provider_id, model, prompt, params, reference_paths,
                            result_paths, error, attempts, created_at, updated_at)
         VALUES (?1, ?2, 'queued', ?3, ?4, ?5, ?6, ?7, '[]', NULL, 0, ?8, ?8)",
        params![
            id,
            input.kind.as_str(),
            input.provider_id,
            input.model.trim(),
            input.prompt.trim(),
            params_text,
            serde_json::to_string(&input.reference_paths).unwrap_or_else(|_| "[]".into()),
            ts
        ],
    )?;
    get(conn, id)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Task> {
    conn.query_row("SELECT * FROM tasks WHERE id = ?1", params![id], row_to_task)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("任务 {id}")))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskActivity {
    id: String,
    status: String,
    attempts: i64,
    updated_at: i64,
    output_count: usize,
}

// Poll the status index without deserializing historical prompts, masks and result paths.
pub fn activity(conn: &Connection) -> AppResult<Vec<TaskActivity>> {
    let mut stmt = conn.prepare(
        "SELECT id, status, attempts, updated_at, json_array_length(result_paths) FROM tasks WHERE status IN ('queued', 'running')",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(TaskActivity {
            id: row.get(0)?,
            status: row.get(1)?,
            attempts: row.get(2)?,
            updated_at: row.get(3)?,
            output_count: row.get(4)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn list(conn: &Connection, status: Option<TaskStatus>) -> AppResult<Vec<Task>> {
    let rows = match status {
        Some(s) => {
            let mut stmt = conn.prepare(
                "SELECT * FROM tasks WHERE status = ?1 ORDER BY created_at DESC, rowid DESC",
            )?;
            let v = stmt.query_map(params![s.as_str()], row_to_task)?;
            v.collect::<rusqlite::Result<Vec<_>>>()?
        }
        None => {
            let mut stmt = conn.prepare("SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC")?;
            let v = stmt.query_map([], row_to_task)?;
            v.collect::<rusqlite::Result<Vec<_>>>()?
        }
    };
    Ok(rows)
}

fn next_queued(
    conn: &Connection,
    concurrent_batch_only: bool,
    in_flight: &[String],
) -> AppResult<Option<Task>> {
    Ok(conn
        .query_row(
            "SELECT * FROM tasks
             WHERE status = 'queued'
               AND (?1 = 0 OR (provider_id != 'doubao' AND json_type(params, '$.concurrentBatch') = 'true'))
               AND id NOT IN (SELECT value FROM json_each(?2))
             ORDER BY created_at ASC, rowid ASC LIMIT 1",
            params![concurrent_batch_only, serde_json::json!(in_flight).to_string()],
            row_to_task,
        )
        .optional()?)
}

pub fn transition(
    conn: &Connection,
    id: &str,
    next: TaskStatus,
    error: Option<String>,
) -> AppResult<Task> {
    transition_with_details(conn, id, next, error, None)
}

fn transition_with_details(
    conn: &Connection,
    id: &str,
    next: TaskStatus,
    error: Option<String>,
    details: Option<&str>,
) -> AppResult<Task> {
    let task = get(conn, id)?;
    if !task.status.can_transition_to(next) {
        return Err(AppError::State(format!(
            "{} 不能转为 {}",
            task.status.as_str(),
            next.as_str()
        )));
    }
    let attempts = if next == TaskStatus::Running {
        task.attempts + 1
    } else {
        task.attempts
    };
    let error = if next == TaskStatus::Failed { error } else { None };
    conn.execute(
        "UPDATE tasks SET status = ?2, attempts = ?3, error = ?4, updated_at = ?5,
            transfer_details = ?6,
            started_at = CASE WHEN ?2 = 'running' THEN ?5 WHEN ?2 = 'queued' THEN NULL ELSE started_at END
         WHERE id = ?1",
        params![id, next.as_str(), attempts, error, now(), details],
    )?;
    get(conn, id)
}

pub fn cancel(conn: &Connection, id: &str) -> AppResult<Task> {
    transition(conn, id, TaskStatus::Cancelled, None)
}

pub fn retry(conn: &Connection, id: &str) -> AppResult<Task> {
    let tx = conn.unchecked_transaction()?;
    let task = get(&tx, id)?;
    if task.provider_id == "dreamina" {
        return Err(AppError::Invalid("旧版即梦 CLI 已移除，请选择即梦画布 CLI 的图片模型后新建任务".into()));
    }
    // A remote receipt resumes the existing request without submitting a new one.
    if task.kind != TaskKind::Video && task.remote_id.as_deref().is_none_or(|id| id.trim().is_empty()) {
        if task.kind == TaskKind::Image2Image {
            validate_reference_paths(&task.reference_paths)?;
        }
        validate_http_image_model(&providers::get(&tx, &task.provider_id)?, &task.model)?;
    }
    // Older clients reserved a submit ID before the CLI rejected the credit limit.
    // Only reset a definite preflight refusal, never an ambiguous timeout.
    if task.provider_id == "dreamina_canvas" && task.status == TaskStatus::Failed
        && task.params.get("dreaminaCanvasCreditCeiling").is_some()
        && task.error.as_deref() == Some("即梦画布 CLI：This operation does not have the required approval.")
    {
        set_remote_id(&tx, id, None)?;
    }
    if task.kind != TaskKind::Video && !task.result_paths.is_empty() {
        // A new attempt must not advertise the previous attempt's previews.
        tx.execute("UPDATE tasks SET result_paths='[]' WHERE id=?1", [id])?;
    }
    let queued = transition(&tx, id, TaskStatus::Queued, None)?;
    tx.commit()?;
    Ok(queued)
}

pub fn recover_interrupted(conn: &Connection) -> AppResult<()> {
    conn.execute(
        "UPDATE tasks
         SET status = CASE WHEN NULLIF(TRIM(remote_id), '') IS NULL THEN 'failed' ELSE 'queued' END,
             error = CASE WHEN provider_id='doubao_cli' THEN '豆包 CLI 任务中断，请先确认生成记录，避免重复提交。'
                          WHEN provider_id='doubao' THEN '豆包任务中断，请先检查网页，避免重复生成。'
                          WHEN provider_id IN (SELECT id FROM providers WHERE transport='flow')
                          THEN 'Flow 任务中断，请先到网页确认是否生成，避免重复扣费。'
                          WHEN NULLIF(TRIM(remote_id), '') IS NULL
                          THEN '应用关闭时任务尚未完成，请重试。' ELSE NULL END,
             started_at = CASE WHEN NULLIF(TRIM(remote_id), '') IS NULL THEN started_at ELSE NULL END,
             updated_at = ?1
         WHERE status = 'running'",
        [now()],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let task = get(conn, id)?;
    if task.status == TaskStatus::Running {
        return Err(AppError::State("运行中的任务无法删除，请先取消".into()));
    }
    conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn remove_canvas_log(conn: &Connection, id: &str, clean_media: bool) -> AppResult<()> {
    let task = get(conn, id)?;
    if matches!(task.status, TaskStatus::Queued | TaskStatus::Running) {
        return Err(AppError::State("请等待任务结束后再删除日志".into()));
    }
    if !clean_media {
        conn.execute("UPDATE tasks SET canvas_log_hidden = 1 WHERE id = ?1", [id])?;
        return Ok(());
    }

    let tx = conn.unchecked_transaction()?;
    let paths = [task.result_paths, task.svg_paths].concat();
    for result in &paths {
        let path = Path::new(result);
        let stem = path.file_stem().and_then(|name| name.to_str()).unwrap_or("");
        // Include the original formats preserved by image_client::output.
        let http_output = matches!(
            path.extension().and_then(|ext| ext.to_str()),
            Some("png" | "svg" | "jpg" | "webp" | "gif")
        )
            && stem.strip_prefix(id).and_then(|suffix| suffix.strip_prefix('-'))
                .is_some_and(|index| index.parse::<usize>().is_ok());
        let cli_output = path.parent().and_then(Path::file_name).and_then(|name| name.to_str()) == Some(id);
        if !path.is_absolute() || !(http_output || cli_output) {
            return Err(AppError::Invalid(format!("无法确认图片属于该任务（{result}）")));
        }
    }
    let mut remaining = paths.as_slice();
    while let Some((result, rest)) = remaining.split_first() {
        match std::fs::remove_file(result) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => {
                tx.execute(
                    "UPDATE tasks SET result_paths = ?2 WHERE id = ?1",
                    params![id, serde_json::json!(remaining).to_string()],
                )?;
                tx.commit()?;
                return Err(AppError::Invalid(format!("无法清理图片（{result}）\n{err}")));
            }
        }
        tx.execute("DELETE FROM assets WHERE path = ?1", [result])?;
        remaining = rest;
    }
    tx.execute(
        "UPDATE tasks SET canvas_log_hidden = 1, result_paths = '[]' WHERE id = ?1",
        [id],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn claim_next(
    conn: &Connection,
    concurrent_batch_only: bool,
    in_flight: &[String],
) -> AppResult<Option<Task>> {
    let Some(queued) = next_queued(conn, concurrent_batch_only, in_flight)? else {
        return Ok(None);
    };
    transition(conn, &queued.id, TaskStatus::Running, None).map(Some)
}

pub fn set_remote_id(conn: &Connection, id: &str, remote_id: Option<&str>) -> AppResult<()> {
    conn.execute(
        "UPDATE tasks SET remote_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, remote_id, now()],
    )?;
    Ok(())
}

#[cfg(test)]
pub fn finish(conn: &Connection, id: &str, outcome: Result<Vec<String>, String>) -> AppResult<Task> {
    finish_with_details(conn, id, outcome, None)
}

// Never publish late responses into a cancelled or superseded attempt.
pub(crate) fn publish_images(conn: &Connection, task: &Task, paths: &[String]) -> AppResult<bool> {
    let changed = conn.execute(
        "UPDATE tasks SET result_paths=?2, updated_at=?3
         WHERE id=?1 AND status='running' AND attempts=?4",
        params![task.id, serde_json::json!(paths).to_string(), now(), task.attempts],
    )?;
    Ok(changed == 1)
}

pub(crate) fn finish_with_details(
    conn: &Connection,
    id: &str,
    outcome: Result<Vec<String>, String>,
    details: Option<&str>,
) -> AppResult<Task> {
    let current = get(conn, id)?;
    // A cancelled task may already be queued again when its previous request returns.
    if matches!(current.status, TaskStatus::Cancelled | TaskStatus::Queued) {
        return Ok(current);
    }
    match outcome {
        Ok(paths) => {
            // A rejected completion must leave the previous result paths intact.
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "UPDATE tasks SET result_paths = ?2 WHERE id = ?1",
                params![id, serde_json::to_string(&paths).unwrap_or_else(|_| "[]".into())],
            )?;
            let finished = transition_with_details(&tx, id, TaskStatus::Succeeded, None, details)?;
            tx.commit()?;
            Ok(finished)
        }
        Err(message) => transition_with_details(conn, id, TaskStatus::Failed, Some(message), details),
    }
}

#[cfg(test)]
pub fn run_once(conn: &Connection, runner: &dyn Runner) -> AppResult<Option<Task>> {
    let Some(running) = claim_next(conn, false, &[])? else {
        return Ok(None);
    };
    let outcome = runner.run(&running);
    finish(conn, &running.id, outcome).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    struct Ok1;
    impl Runner for Ok1 {
        fn run(&self, _task: &Task) -> Result<Vec<String>, String> {
            Ok(vec!["C:/out/1.png".into()])
        }
    }

    struct Fail;
    impl Runner for Fail {
        fn run(&self, _task: &Task) -> Result<Vec<String>, String> {
            Err("接口返回 500".into())
        }
    }

    fn setup() -> Connection {
        let conn = open_in_memory().unwrap();
        providers::create(
            &conn,
            "p1",
            providers::ProviderInput {
                name: "平台".into(),
                base_url: "https://api.example.com".into(),
                models: vec!["img-1".into()],
                model_kinds: None,
            },
        )
        .unwrap();
        conn
    }

    fn text_input(prompt: &str) -> TaskInput {
        TaskInput {
            kind: TaskKind::Text2Image,
            provider_id: "p1".into(),
            model: "img-1".into(),
            prompt: prompt.into(),
            params: serde_json::Value::Null,
            reference_paths: vec![],
        }
    }

    #[test]
    fn running_images_are_visible_before_completion_and_late_updates_are_ignored() {
        let conn = setup();
        create(&conn, "batch", text_input("test")).unwrap();
        let task = claim_next(&conn, false, &[]).unwrap().unwrap();
        let first = vec!["batch-3.png".to_string()];
        assert!(publish_images(&conn, &task, &first).unwrap());
        assert_eq!(activity(&conn).unwrap()[0].output_count, 1);
        let live = get(&conn, "batch").unwrap();
        assert_eq!(live.status, TaskStatus::Running);
        assert_eq!(live.result_paths, first);
        cancel(&conn, "batch").unwrap();
        assert!(!publish_images(&conn, &task, &["late.png".into()]).unwrap());
        assert_eq!(get(&conn, "batch").unwrap().result_paths, first);
        assert!(retry(&conn, "batch").unwrap().result_paths.is_empty());
        claim_next(&conn, false, &[]).unwrap().unwrap();
        assert!(!publish_images(&conn, &task, &["late.png".into()]).unwrap());
    }

    #[test]
    fn activity_tracks_queue_changes_and_excludes_finished_history() {
        let conn = setup();
        create(&conn, "a", text_input("first")).unwrap();
        create(&conn, "b", text_input("second")).unwrap();
        let running = transition(&conn, "a", TaskStatus::Running, None).unwrap();
        let active = activity(&conn).unwrap();
        assert_eq!(active.len(), 2);
        let first = active.iter().find(|task| task.id == "a").unwrap();
        assert_eq!(first.status, "running");
        assert_eq!(first.attempts, running.attempts);
        assert_eq!(first.updated_at, running.updated_at);
        assert!(active.iter().any(|task| task.id == "b" && task.status == "queued"));
        finish(&conn, "a", Ok(vec!["1.png".into(), "2.png".into()])).unwrap();
        cancel(&conn, "b").unwrap();
        assert!(activity(&conn).unwrap().is_empty());
        assert_eq!(list(&conn, None).unwrap().len(), 2);
    }

    #[test]
    fn retry_requotes_only_old_dreamina_approval_refusals() {
        let conn = setup();
        providers::enable_cli(&conn, providers::Transport::DreaminaCanvas, "即梦画布", &["seedream_5.5"]).unwrap();
        for (id, message, expected) in [
            ("refused", "即梦画布 CLI：This operation does not have the required approval.", None),
            ("unknown", "CLI 执行超时", Some("project:submit")),
        ] {
            let mut input = text_input("test");
            input.provider_id = "dreamina_canvas".into();
            input.model = "seedream_5.5".into();
            input.params = serde_json::json!({"dreaminaCanvasCreditCeiling": 0});
            create(&conn, id, input).unwrap();
            transition(&conn, id, TaskStatus::Running, None).unwrap();
            set_remote_id(&conn, id, Some("project:submit")).unwrap();
            finish(&conn, id, Err(message.into())).unwrap();
            assert_eq!(retry(&conn, id).unwrap().remote_id.as_deref(), expected);
        }
    }

    #[test]
    fn canvas_cli_requires_enabled_image_models() {
        let conn = setup();
        providers::enable_cli(&conn, providers::Transport::DreaminaCanvas, "即梦画布", &["seedream_5.5"]).unwrap();
        let mut input = text_input("test");
        input.provider_id = "dreamina_canvas".into();
        input.model = "5.0".into();
        assert!(validate(&conn, &input).is_err());
        input.model = "seedream_5.5".into();
        validate(&conn, &input).unwrap();
    }

    #[test]
    fn task_kind_uses_frontend_values_on_the_wire() {
        for (kind, wire) in [
            (TaskKind::Text2Image, "text2image"),
            (TaskKind::Image2Image, "image2image"),
        ] {
            let value = serde_json::Value::String(wire.into());
            assert_eq!(serde_json::to_value(kind).unwrap(), value);
            assert_eq!(serde_json::from_value::<TaskKind>(value).unwrap(), kind);
        }
    }

    #[test]
    fn transition_table() {
        use TaskStatus::*;
        assert!(Queued.can_transition_to(Running));
        assert!(Running.can_transition_to(Succeeded));
        assert!(Failed.can_transition_to(Queued));
        assert!(!Succeeded.can_transition_to(Queued));
        assert!(!Queued.can_transition_to(Succeeded));
        assert!(!Cancelled.can_transition_to(Running));
    }

    #[test]
    fn doubao_cli_queues_media_without_crossing_model_kinds() {
        use crate::local_cli::{DOUBAO_IMAGE, DOUBAO_VIDEO};
        let conn = setup();
        providers::ensure_default_providers(&conn).unwrap();
        let (name, models) = crate::local_cli::profile(providers::Transport::DoubaoCli);
        providers::enable_cli(&conn, providers::Transport::DoubaoCli, name, models).unwrap();
        let mut input = text_input("test");
        input.provider_id = "doubao_cli".into();
        input.model = "Auto".into();
        assert!(create(&conn, "chat", input).is_err());
        let mut input = text_input("test");
        input.provider_id = "doubao_cli".into();
        input.model = DOUBAO_IMAGE.into();
        create(&conn, "image", input).unwrap();
        let video = |model: &str| TaskInput {
            kind: TaskKind::Video, provider_id: "doubao_cli".into(), model: model.into(),
            params: serde_json::json!({"video":{"ratio":"16:9","duration":4,"resolution":"720P","count":1}}),
            ..text_input("test")
        };
        assert!(create(&conn, "bad", video(DOUBAO_IMAGE)).is_err());
        create(&conn, "video", video(DOUBAO_VIDEO)).unwrap();
    }

    #[test]
    fn flow_video_shares_queue_and_never_resubmits_after_restart() {
        let conn = setup();
        let transport = providers::Transport::Flow;
        let (name, models) = crate::local_cli::profile(transport);
        let provider = providers::enable_cli(&conn, transport, name, models).unwrap();
        let input = |mode: &str| TaskInput {
            provider_id: provider.id.clone(),
            kind: TaskKind::Video,
            model: "Omni 1.2 Flash".into(),
            params: serde_json::json!({"video":{"mode":mode,"ratio":"16:9","duration":8,"resolution":"720P","count":1}}),
            ..text_input("test")
        };
        assert!(create(&conn, "bad", input("frames")).is_err());
        create(&conn, "v", input("ingredients")).unwrap();
        assert_eq!(claim_next(&conn, false, &[]).unwrap().unwrap().kind, TaskKind::Video);
        recover_interrupted(&conn).unwrap();
        let job = get(&conn,"v").unwrap();
        assert_eq!(job.status,TaskStatus::Failed);
        assert!(job.error.unwrap().contains("避免重复扣费"));
        assert!(claim_next(&conn,false,&[]).unwrap().is_none());
    }

    #[test]
    fn flow_queues_images_without_an_api_key() {
        let conn = setup();
        let transport = providers::Transport::Flow;
        let (name, models) = crate::local_cli::profile(transport);
        let provider = providers::enable_cli(&conn, transport, name, models).unwrap();
        assert_eq!(provider.transport, transport);
        assert!(!provider.has_key);
        let task = create(&conn, "flow-test", TaskInput {
            provider_id: provider.id,
            model: "Nano Banana 3".into(),
            kind: TaskKind::Image2Image,
            reference_paths: vec!["first.png".into(), "second.png".into()],
            ..text_input("a cat")
        }).unwrap();
        assert_eq!(task.status, TaskStatus::Queued);
        assert_eq!(task.reference_paths.len(), 2);
    }

    #[test]
    fn doubao_images_use_the_web_queue() {
        let conn = setup();
        let input = |model: &str| TaskInput {
            provider_id: "doubao".into(), model: model.into(),
            params: serde_json::json!({"size":"3:4","n":1}),
            ..text_input("triangle")
        };
        assert!(create(&conn, "invalid", input("Seedance 2.5")).is_err());
        let task = create(&conn, "web", input("Seedream 5.5")).unwrap();
        assert_eq!(task.status, TaskStatus::Queued);
        assert_eq!(providers::get(&conn, "doubao").unwrap().transport, providers::Transport::Doubao);
    }

    #[test]
    fn image_queue_respects_mixed_http_model_kinds() {
        let conn = setup();
        conn.execute(
            r#"UPDATE providers SET models = '["a","b","c","d"]', model_kinds = '{"a":"video","b":"chat","c":"image","d":"other"}' WHERE id = 'p1'"#,
            [],
        ).unwrap();
        for model in ["a", "b", "d"] {
            assert!(create(&conn, "t", TaskInput { model: model.into(), ..text_input("test") }).is_err());
        }
        create(&conn, "t", TaskInput { model: "c".into(), ..text_input("test") }).unwrap();
        cancel(&conn, "t").unwrap();
        conn.execute(r#"UPDATE providers SET model_kinds = '{"c":"chat"}' WHERE id = 'p1'"#, []).unwrap();
        assert!(retry(&conn, "t").is_err());
        assert_eq!(get(&conn, "t").unwrap().status, TaskStatus::Cancelled);
        conn.execute("UPDATE providers SET models = '[]' WHERE id = 'p1'", []).unwrap();
        for model in ["veo-3", "video-depth", "music-01", "voice-clone"] {
            assert!(create(&conn, "manual", TaskInput { model: model.into(), ..text_input("test") }).is_err());
        }
        create(&conn, "manual", TaskInput { model: "custom-xyz".into(), ..text_input("test") }).unwrap();
    }

    #[test]
    fn rejects_non_image_references_before_queueing() {
        let conn = setup();
        for invalid in ["movie.mp4", "music.wav", "document.txt", "unknown"] {
            let input = TaskInput {
                kind: TaskKind::Image2Image,
                reference_paths: vec!["商品.JPG".into(), invalid.into()],
                ..text_input("test")
            };
            assert!(matches!(create(&conn, "invalid", input), Err(AppError::Invalid(message)) if message.contains("第 2 张")));
        }
    }

    #[test]
    fn validates_input() {
        let conn = setup();
        assert!(create(&conn, "t0", text_input("  ")).is_err());
        assert!(create(&conn, "t0", TaskInput { model: "other".into(), ..text_input("a") }).is_err());
        let i2i = TaskInput { kind: TaskKind::Image2Image, ..text_input("a") };
        assert!(create(&conn, "t0", i2i).is_err());
        assert!(create(&conn, "t0", text_input("a cat")).is_ok());
    }

    #[test]
    fn run_success_sets_results() {
        let conn = setup();
        create(&conn, "t1", text_input("a")).unwrap();
        let done = run_once(&conn, &Ok1).unwrap().unwrap();
        assert_eq!(done.status, TaskStatus::Succeeded);
        assert_eq!(done.result_paths, vec!["C:/out/1.png"]);
        assert_eq!(done.attempts, 1);
        assert!(done.started_at.is_some());
        assert!(run_once(&conn, &Ok1).unwrap().is_none());
    }

    #[test]
    fn artwork_notification_waits_for_all_screens() {
        for sequential in [true, false] {
            let conn = setup();
            let submit = |id| {
                let mut input = text_input("a");
                input.params = serde_json::json!({"artworkBatch":{"id":"run","total":2}});
                create(&conn, id, input).unwrap();
                claim_next(&conn, false, &[]).unwrap().unwrap();
            };
            submit("first");
            if !sequential { submit("second"); }
            let first = finish(&conn, "first", Ok(vec!["a.png".into()])).unwrap();
            assert_eq!(first.notification_message(&conn).unwrap(), None);
            if sequential { submit("second"); }
            let outcome = if sequential { Ok(vec!["b.png".into()]) } else { Err("timeout".into()) };
            let second = finish(&conn, "second", outcome).unwrap();
            let message = second.notification_message(&conn).unwrap().unwrap();
            assert!(message.contains(if sequential { "2/2" } else { "1/2" }));
        }
    }

    #[test]
    fn completion_notification_counts_saved_images_only() {
        let conn = setup();
        create(&conn, "t", text_input("private prompt")).unwrap();
        claim_next(&conn, false, &[]).unwrap().unwrap();
        let done = finish(&conn, "t", Ok(vec![
            "a.png".into(), "a.svg".into(), "b.png".into(),
        ])).unwrap();
        let message = done.completion_message().unwrap();
        assert!(message.starts_with("img-1 已完成，生成 2 张图片，耗时 "));
        assert!(message.ends_with(" 秒"));
    }

    #[test]
    fn no_completion_notification_for_failed_cancelled_or_empty_results() {
        let conn = setup();
        for id in ["failed", "cancelled", "empty"] {
            create(&conn, id, text_input("a")).unwrap();
            claim_next(&conn, false, &[]).unwrap().unwrap();
            let outcome = match id {
                "failed" => Err("timeout".into()),
                "cancelled" => {
                    cancel(&conn, id).unwrap();
                    Ok(vec!["late.png".into()])
                }
                _ => Ok(vec![]),
            };
            assert_eq!(finish(&conn, id, outcome).unwrap().completion_message(), None);
        }
    }

    #[test]
    fn canvas_log_hides_records_and_cleans_only_task_outputs() {
        let conn = setup();
        create(&conn, "task", text_input("a")).unwrap();
        assert!(remove_canvas_log(&conn, "task", false).is_err());
        claim_next(&conn, false, &[]).unwrap();
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let result = dir.join("task-0.png");
        let svg = dir.join("task-0.svg");
        let unrelated = dir.join("other.png");
        std::fs::write(&result, b"result").unwrap();
        std::fs::write(&svg, b"<svg/>").unwrap();
        std::fs::write(&unrelated, b"unrelated").unwrap();
        let paths = [&result, &svg].map(|path| path.to_string_lossy().into_owned());
        finish(&conn, "task", Ok(paths.to_vec())).unwrap();

        remove_canvas_log(&conn, "task", false).unwrap();
        let hidden = get(&conn, "task").unwrap();
        assert!(hidden.canvas_log_hidden);
        assert_eq!(hidden.result_paths, paths[..1]);
        assert_eq!(hidden.svg_paths, paths[1..]);
        assert!(result.is_file());
        assert!(svg.is_file());

        remove_canvas_log(&conn, "task", true).unwrap();
        assert!(get(&conn, "task").unwrap().result_paths.is_empty());
        assert!(!result.exists());
        assert!(!svg.exists());
        assert!(unrelated.is_file());
        std::fs::remove_file(unrelated).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn canvas_log_accepts_original_image_formats_but_rejects_other_tasks() {
        let conn = setup();
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let paths = ["task-0.jpg", "task-1.webp", "task-2.gif"]
            .map(|name| dir.join(name).to_string_lossy().into_owned());
        for path in &paths {
            std::fs::write(path, b"result").unwrap();
        }
        for id in ["other", "task"] {
            create(&conn, id, text_input("a")).unwrap();
            claim_next(&conn, false, &[]).unwrap();
            finish(&conn, id, Ok(paths.to_vec())).unwrap();
        }
        assert!(remove_canvas_log(&conn, "other", true).is_err());
        assert!(paths.iter().all(|path| Path::new(path).is_file()));
        let cleanup = remove_canvas_log(&conn, "task", true);
        let removed = paths.iter().all(|path| !Path::new(path).exists());
        for path in &paths {
            let _ = std::fs::remove_file(path);
        }
        std::fs::remove_dir(dir).unwrap();
        cleanup.unwrap();
        assert!(removed);
    }

    #[test]
    fn duplicate_completion_cannot_replace_saved_results() {
        let conn = setup();
        create(&conn, "task", text_input("a")).unwrap();
        claim_next(&conn, false, &[]).unwrap();
        finish(&conn, "task", Ok(vec!["first.png".into()])).unwrap();
        assert!(finish(&conn, "task", Ok(vec!["late.png".into()])).is_err());
        assert_eq!(get(&conn, "task").unwrap().result_paths, ["first.png"]);
    }

    #[test]
    fn canvas_log_cleanup_retries_remaining_files_after_partial_failure() {
        let conn = setup();
        create(&conn, "task", text_input("a")).unwrap();
        claim_next(&conn, false, &[]).unwrap();
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let first = dir.join("task-0.png");
        let blocked = dir.join("task-0.svg");
        std::fs::create_dir_all(&blocked).unwrap();
        std::fs::write(&first, b"result").unwrap();
        let paths = [&first, &blocked].map(|path| path.to_string_lossy().into_owned());
        finish(&conn, "task", Ok(paths.to_vec())).unwrap();

        assert!(remove_canvas_log(&conn, "task", true).is_err());
        let remaining = get(&conn, "task").unwrap();
        assert!(!remaining.canvas_log_hidden);
        assert!(remaining.result_paths.is_empty());
        assert_eq!(remaining.svg_paths, paths[1..]);
        assert!(!first.exists());

        std::fs::remove_dir(&blocked).unwrap();
        remove_canvas_log(&conn, "task", true).unwrap();
        assert!(get(&conn, "task").unwrap().canvas_log_hidden);
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn transfer_details_belong_to_one_attempt() {
        let conn = setup();
        create(&conn, "t1", text_input("a")).unwrap();
        claim_next(&conn, false, &[]).unwrap().unwrap();
        let failed = finish_with_details(&conn, "t1", Err("timeout".into()), Some("first")).unwrap();
        assert_eq!(failed.transfer_details.as_deref(), Some("first"));
        assert!(retry(&conn, "t1").unwrap().transfer_details.is_none());
        claim_next(&conn, false, &[]).unwrap().unwrap();
        finish_with_details(&conn, "t1", Ok(vec!["a.png".into()]), Some("second")).unwrap();
        assert_eq!(list(&conn, None).unwrap()[0].transfer_details.as_deref(), Some("second"));
    }

    #[test]
    fn failure_then_retry() {
        let conn = setup();
        create(&conn, "t1", text_input("a")).unwrap();
        let failed = run_once(&conn, &Fail).unwrap().unwrap();
        assert_eq!(failed.status, TaskStatus::Failed);
        assert_eq!(failed.error.as_deref(), Some("接口返回 500"));

        let queued = retry(&conn, "t1").unwrap();
        assert_eq!(queued.status, TaskStatus::Queued);
        assert!(queued.error.is_none());

        let ok = run_once(&conn, &Ok1).unwrap().unwrap();
        assert_eq!(ok.status, TaskStatus::Succeeded);
        assert_eq!(ok.attempts, 2);
    }

    #[test]
    fn cancel_queued_skips_run() {
        let conn = setup();
        create(&conn, "t1", text_input("a")).unwrap();
        create(&conn, "t2", text_input("b")).unwrap();
        cancel(&conn, "t1").unwrap();
        let next = run_once(&conn, &Ok1).unwrap().unwrap();
        assert_eq!(next.id, "t2");
        assert_eq!(get(&conn, "t1").unwrap().status, TaskStatus::Cancelled);
    }

    #[test]
    fn batch_workers_claim_multiple_screens_while_the_ordinary_queue_is_busy() {
        let conn = setup();
        create(&conn, "ordinary-first", text_input("first")).unwrap();
        create(&conn, "ordinary-next", text_input("next")).unwrap();
        let ordinary = claim_next(&conn, false, &[]).unwrap().unwrap();
        assert_eq!(ordinary.id, "ordinary-first");
        let mut in_flight = vec![ordinary.id];

        for screen in 1..=7 {
            let input = TaskInput {
                params: serde_json::json!({"concurrentBatch": true}),
                ..text_input("screen")
            };
            create(&conn, &format!("screen-{screen}"), input).unwrap();
        }
        for screen in 1..=7 {
            let task = claim_next(&conn, true, &in_flight).unwrap().unwrap();
            assert_eq!(task.id, format!("screen-{screen}"));
            in_flight.push(task.id);
        }
        assert_eq!(list(&conn, Some(TaskStatus::Running)).unwrap().len(), 8);
        assert!(claim_next(&conn, true, &in_flight).unwrap().is_none());
        assert_eq!(get(&conn, "ordinary-next").unwrap().status, TaskStatus::Queued);
    }

    #[test]
    fn cancelled_batch_retry_waits_for_the_previous_attempt_to_return() {
        let conn = setup();
        let input = TaskInput {
            params: serde_json::json!({"concurrentBatch": true}),
            ..text_input("screen")
        };
        create(&conn, "screen", input).unwrap();
        let first = claim_next(&conn, true, &[]).unwrap().unwrap();
        cancel(&conn, &first.id).unwrap();
        retry(&conn, &first.id).unwrap();
        assert!(claim_next(&conn, true, std::slice::from_ref(&first.id)).unwrap().is_none());

        let queued = finish(&conn, &first.id, Ok(vec!["old-result.png".into()])).unwrap();
        assert_eq!(queued.status, TaskStatus::Queued);
        assert!(queued.result_paths.is_empty());
        assert!(queued.completion_message().is_none());
        let retried = claim_next(&conn, true, &[]).unwrap().unwrap();
        assert_eq!(retried.id, first.id);
        assert_eq!(retried.attempts, 2);
    }

    #[test]
    fn startup_recovers_only_interrupted_tasks_and_resumes_known_remote_ids() {
        let conn = setup();
        for id in ["local", "remote", "queued", "finished"] {
            create(&conn, id, text_input(id)).unwrap();
        }
        for id in ["local", "remote", "finished"] {
            transition(&conn, id, TaskStatus::Running, None).unwrap();
        }
        set_remote_id(&conn, "remote", Some("remote-42")).unwrap();
        finish(&conn, "finished", Ok(vec!["result.png".into()])).unwrap();

        recover_interrupted(&conn).unwrap();
        assert_eq!(get(&conn, "local").unwrap().status, TaskStatus::Failed);
        assert_eq!(get(&conn, "queued").unwrap().attempts, 0);
        assert_eq!(get(&conn, "finished").unwrap().status, TaskStatus::Succeeded);
        let resumed = claim_next(&conn, false, &[]).unwrap().unwrap();
        assert_eq!(resumed.id, "remote");
        assert_eq!(resumed.remote_id.as_deref(), Some("remote-42"));
    }

    #[test]
    fn retired_cli_history_remains_readable_but_cannot_be_requeued() {
        let conn = setup();
        conn.execute("INSERT INTO providers (id,name,base_url,transport,created_at,updated_at)
            VALUES ('dreamina','old','','dreamina',1,1)", []).unwrap();
        create(&conn, "legacy", text_input("old prompt")).unwrap();
        conn.execute("UPDATE tasks SET provider_id='dreamina',status='failed' WHERE id='legacy'", []).unwrap();
        providers::ensure_default_providers(&conn).unwrap();
        assert_eq!(get(&conn, "legacy").unwrap().prompt, "old prompt");
        assert!(retry(&conn,"legacy").is_err());
        assert_eq!(get(&conn, "legacy").unwrap().status, TaskStatus::Failed);
    }

    #[test]
    fn fifo_order() {
        let conn = setup();
        create(&conn, "a", text_input("1")).unwrap();
        create(&conn, "b", text_input("2")).unwrap();
        assert_eq!(next_queued(&conn, false, &[]).unwrap().unwrap().id, "a");
        assert_eq!(list(&conn, Some(TaskStatus::Queued)).unwrap().len(), 2);
        delete(&conn, "a").unwrap();
        assert_eq!(list(&conn, None).unwrap().len(), 1);
    }
}
