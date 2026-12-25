use super::*;

#[derive(Debug, PartialEq, Eq)]
pub(super) enum AgyStreamEvent {
    TextDelta(String),
    Reasoning(String),
    Result {
        status: String,
        response: String,
        error: Option<String>,
    },
}

fn extract_ref_image_label(path: &str, total_images: usize) -> String {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if let Some(rest) = file_name.strip_prefix("ref_")
        && let Some(num_str) = rest.split('.').next()
        && let Ok(idx) = num_str.parse::<usize>()
    {
        return if total_images > 0 {
            format!("正在读取参考图 图{idx}（共 {total_images} 张）…\n")
        } else {
            format!("正在读取参考图 图{idx}…\n")
        };
    }
    "正在读取参考图…\n".to_string()
}

pub(super) fn parse_agy_stream_line(line: &str, total_images: usize) -> Option<AgyStreamEvent> {
    let trimmed = line.trim();
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return None;
    }
    let value: Value = serde_json::from_str(trimmed).ok()?;
    if let Some(event) = value.get("event").and_then(|v| v.as_str()) {
        match event {
            "step_update" => {
                let update = value.get("step_update")?;
                let step_type = update.get("step_type").and_then(|v| v.as_str()).unwrap_or("");
                let state = update.get("state").and_then(|v| v.as_str()).unwrap_or("");
                if step_type == "agent_response" {
                    for thought_key in ["thinking_delta", "thought_delta", "reasoning_delta"] {
                        if let Some(thought) = update
                            .get(thought_key)
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                        {
                            return Some(AgyStreamEvent::Reasoning(thought.to_string()));
                        }
                    }
                    if let Some(delta) = update
                        .get("text_delta")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                    {
                        return Some(AgyStreamEvent::TextDelta(delta.to_string()));
                    }
                } else if step_type == "tool" && state == "ACTIVE" {
                    let tool_name = update.get("tool_name").and_then(|v| v.as_str()).unwrap_or("");
                    if matches!(tool_name, "read_file" | "view_file") {
                        let path = update
                            .pointer("/tool_info/parameters/Path")
                            .or_else(|| update.pointer("/tool_info/parameters/path"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        return Some(AgyStreamEvent::Reasoning(extract_ref_image_label(
                            path,
                            total_images,
                        )));
                    }
                }
                return None;
            }
            "result" => {
                let result = value.get("result")?;
                return Some(AgyStreamEvent::Result {
                    status: result
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    response: result
                        .get("response")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    error: result
                        .get("error")
                        .and_then(|v| v.as_str())
                        .map(str::to_string),
                });
            }
            _ => return None,
        }
    }
    if let Some(status) = value.get("status").and_then(|v| v.as_str()) {
        return Some(AgyStreamEvent::Result {
            status: status.to_string(),
            response: value
                .get("response")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string(),
            error: value
                .get("error")
                .and_then(|v| v.as_str())
                .map(str::to_string),
        });
    }
    None
}

struct AgyStreamState {
    streamed_text: String,
    streamed_reasoning: String,
    final_result: Option<(String, String, Option<String>)>,
    raw_lines: Vec<String>,
}

pub(super) fn execute_agy_stream(
    mut command: Command,
    seconds: u64,
    total_images: usize,
    cancel: Option<&AtomicBool>,
    on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
) -> Result<(String, String, bool), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => "未找到 Antigravity CLI，请安装后重新检测".into(),
            _ => format!("无法启动 Antigravity CLI：{err}"),
        })?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    let (tx, rx) = std::sync::mpsc::channel::<AgyStreamEvent>();
    let state = Arc::new(Mutex::new(AgyStreamState {
        streamed_text: String::new(),
        streamed_reasoning: String::new(),
        final_result: None,
        raw_lines: Vec::new(),
    }));
    let reader_state = Arc::clone(&state);
    let stdout_thread = std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if let Some(ev) = parse_agy_stream_line(&line, total_images) {
                if let Ok(mut guard) = reader_state.lock() {
                    match &ev {
                        AgyStreamEvent::TextDelta(t) => guard.streamed_text.push_str(t),
                        AgyStreamEvent::Reasoning(r) => guard.streamed_reasoning.push_str(r),
                        AgyStreamEvent::Result {
                            status,
                            response,
                            error,
                        } => {
                            guard.final_result = Some((
                                status.clone(),
                                response.clone(),
                                error.clone(),
                            ));
                        }
                    }
                }
                let _ = tx.send(ev);
            } else if !line.trim().is_empty()
                && let Ok(mut guard) = reader_state.lock()
                && guard.raw_lines.len() < 40
            {
                guard.raw_lines.push(line);
            }
        }
    });
    let stderr_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut s = stderr;
        let _ = (&mut s).take(256 * 1024).read_to_end(&mut buf);
        let _ = std::io::copy(&mut s, &mut std::io::sink());
        String::from_utf8_lossy(&buf).trim().to_string()
    });

    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut cancelled = false;
    let mut exit_status = None;

    let drain_events = |rx: &std::sync::mpsc::Receiver<AgyStreamEvent>,
                        on_chunk: &mut dyn FnMut(StreamChunk<'_>) -> bool,
                        cancelled: &mut bool| {
        while let Ok(ev) = rx.try_recv() {
            let keep_going = match &ev {
                AgyStreamEvent::TextDelta(t) => on_chunk(StreamChunk::Content(t)),
                AgyStreamEvent::Reasoning(r) => on_chunk(StreamChunk::Reasoning(r)),
                AgyStreamEvent::Result { .. } => true,
            };
            if !keep_going {
                *cancelled = true;
                break;
            }
        }
    };

    loop {
        drain_events(&rx, on_chunk, &mut cancelled);
        if cancelled || cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            cancelled = true;
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_status = Some(status);
                break;
            }
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(45));
            }
            other => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_thread.join();
                let _ = stderr_thread.join();
                return Err(match other {
                    Err(err) => format!("读取 Antigravity CLI 状态失败：{err}"),
                    _ => "Antigravity CLI 执行超时（可切换更快的模型如 gemini-4-hydrogen-medium 或减少单次图片数量）".into(),
                });
            }
        }
    }

    let _ = stdout_thread.join();
    let stderr_text = stderr_thread.join().unwrap_or_default();
    drain_events(&rx, on_chunk, &mut cancelled);

    let guard = state
        .lock()
        .map_err(|_| "读取 Antigravity CLI 流式状态失败".to_string())?;
    if cancelled {
        return Ok((
            guard.streamed_text.trim().to_string(),
            guard.streamed_reasoning.trim().to_string(),
            true,
        ));
    }
    if let Some((status, response, error)) = &guard.final_result {
        if status != "SUCCESS" {
            return Err(error
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or("Antigravity CLI 未完成对话")
                .to_string());
        }
        let body = if response.trim().is_empty() {
            guard.streamed_text.trim().to_string()
        } else {
            response.trim().to_string()
        };
        return Ok((body, guard.streamed_reasoning.trim().to_string(), false));
    }
    if !guard.streamed_text.trim().is_empty() {
        return Ok((
            guard.streamed_text.trim().to_string(),
            guard.streamed_reasoning.trim().to_string(),
            false,
        ));
    }
    if let Some(status) = exit_status
        && !status.success()
    {
        let details = if !stderr_text.is_empty() {
            stderr_text
        } else {
            guard.raw_lines.join("\n")
        };
        return Err(format!(
            "Antigravity CLI 执行失败（{}）：{}",
            status,
            details.chars().take(600).collect::<String>()
        ));
    }
    Err("无法解析 Antigravity CLI 回复".into())
}
