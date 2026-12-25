use super::*;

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
