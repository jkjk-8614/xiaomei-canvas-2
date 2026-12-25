use super::*;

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

#[tauri::command]
pub async fn run_canvas_video_breakdown_stream(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: crate::video_breakdown::VideoBreakdownRequest,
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
        if provider.transport != Transport::Http {
            state.release_chat_cancel(&cancel_key);
            return Err(AppError::Invalid(
                "逐帧拉片视频直传需要 HTTP API 平台（如 Gemini 原生或支持视频直传的兼容接口），请先切换 API 平台".into(),
            ));
        }
        let key = match provider.active_key() {
            Some(k) => k,
            None => {
                state.release_chat_cancel(&cancel_key);
                return Err(AppError::Invalid(
                    "未配置该平台的密钥，请先在 API 设置中保存".into(),
                ));
            }
        };
        (provider, key)
    };

    let run_id_for_emit = run_id.clone();
    let cancel_for_worker = cancel.clone();
    let cache_dir = state.0.data_dir.join("video-direct-cache");
    let join = tauri::async_runtime::spawn_blocking(move || -> AppResult<ChatResponse> {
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
        let outcome = crate::video_breakdown::stream_video_breakdown(
            &provider.base_url,
            &key,
            &input,
            &cache_dir,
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
            image_count: 1,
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
