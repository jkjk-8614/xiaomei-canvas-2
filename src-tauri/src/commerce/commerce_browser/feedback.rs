use super::*;

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
struct FeedbackStagePayload {
    clicked: bool,
    total_hint: Option<u32>,
    items: Vec<String>,
    reviews: Vec<CommerceReviewItem>,
    qa: Vec<CommerceQaItem>,
}

#[cfg(windows)]
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct DetailStepPayload {
    images: Vec<String>,
    scroll_y: f64,
    at_bottom: bool,
    initial_y: f64,
}

fn parse_feedback_stage_json(raw_json: &str) -> AppResult<FeedbackStagePayload> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(FeedbackStagePayload::default());
    }
    if let Ok(stage) = serde_json::from_str::<FeedbackStagePayload>(trimmed) {
        return Ok(stage);
    }
    if let Ok(items) = serde_json::from_str::<Vec<String>>(trimmed) {
        return Ok(FeedbackStagePayload {
            clicked: false,
            items,
            ..Default::default()
        });
    }
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(stage) = serde_json::from_str::<FeedbackStagePayload>(&inner) {
            return Ok(stage);
        }
        if let Ok(items) = serde_json::from_str::<Vec<String>>(&inner) {
            return Ok(FeedbackStagePayload {
                clicked: false,
                items,
                ..Default::default()
            });
        }
    }
    Err(AppError::State("用户反馈数据解析失败".into()))
}

#[cfg(windows)]
fn parse_detail_step_json(raw_json: &str) -> AppResult<DetailStepPayload> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(DetailStepPayload::default());
    }
    if let Ok(parsed) = serde_json::from_str::<DetailStepPayload>(trimmed) {
        return Ok(parsed);
    }
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(parsed) = serde_json::from_str::<DetailStepPayload>(&inner) {
            return Ok(parsed);
        }
    }
    Err(AppError::State("详情图滚动采集数据解析失败".into()))
}

pub(super) fn merge_feedback_items(batches: &[Vec<String>], limit: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for batch in batches {
        for raw in batch {
            let trimmed = raw.trim();
            if trimmed.len() < 4 {
                continue;
            }
            let normalized = trimmed.to_string();
            if seen.insert(normalized.clone()) {
                out.push(normalized);
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out
}

pub(super) fn merge_review_items(batches: &[Vec<CommerceReviewItem>], limit: usize) -> Vec<CommerceReviewItem> {
    let mut out: Vec<CommerceReviewItem> = Vec::new();
    let mut index_by_key: HashMap<String, usize> = HashMap::new();
    for batch in batches {
        for item in batch {
            let content = item.content.trim();
            if content.is_empty() && item.images.is_empty() {
                continue;
            }
            let prefix: String = content.chars().take(80).collect();
            let key = format!("{}|{}", item.date.trim(), prefix);
            if let Some(&idx) = index_by_key.get(&key) {
                let existing = &mut out[idx];
                if existing.author == "匿名买家" && !item.author.trim().is_empty() {
                    existing.author = item.author.trim().to_string();
                }
                if existing.vip_tag.is_empty() && !item.vip_tag.trim().is_empty() {
                    existing.vip_tag = item.vip_tag.trim().to_string();
                }
                if existing.sku.is_empty() && !item.sku.trim().is_empty() {
                    existing.sku = item.sku.trim().to_string();
                }
                if existing.append_content.is_empty() && !item.append_content.trim().is_empty() {
                    existing.append_content = item.append_content.trim().to_string();
                }
                if existing.merchant_reply.is_empty() && !item.merchant_reply.trim().is_empty() {
                    existing.merchant_reply = item.merchant_reply.trim().to_string();
                }
                for img in &item.images {
                    if !img.is_empty() && !existing.images.contains(img) && existing.images.len() < 9 {
                        existing.images.push(img.clone());
                    }
                }
            } else if out.len() < limit {
                let idx = out.len();
                index_by_key.insert(key.clone(), idx);
                out.push(CommerceReviewItem {
                    id: if item.id.trim().is_empty() { key } else { item.id.trim().to_string() },
                    author: if item.author.trim().is_empty() { "匿名买家".into() } else { item.author.trim().to_string() },
                    vip_tag: item.vip_tag.trim().to_string(),
                    date: item.date.trim().to_string(),
                    sku: item.sku.trim().to_string(),
                    rating: item.rating.trim().to_string(),
                    content: content.to_string(),
                    append_content: item.append_content.trim().to_string(),
                    merchant_reply: item.merchant_reply.trim().to_string(),
                    images: item.images.iter().filter(|u| !u.trim().is_empty()).cloned().collect(),
                });
            }
        }
    }
    out
}

pub(super) fn merge_qa_items(batches: &[Vec<CommerceQaItem>], limit: usize) -> Vec<CommerceQaItem> {
    let mut out: Vec<CommerceQaItem> = Vec::new();
    let mut index_by_q: HashMap<String, usize> = HashMap::new();
    for batch in batches {
        for item in batch {
            let question = item.question.trim();
            if question.chars().count() < 3 {
                continue;
            }
            if let Some(&idx) = index_by_q.get(question) {
                let existing = &mut out[idx];
                for ans in &item.answers {
                    let clean = ans.trim();
                    if clean.chars().count() >= 2 && !existing.answers.iter().any(|a| a == clean) {
                        existing.answers.push(clean.to_string());
                    }
                }
                existing.answer_count = existing
                    .answer_count
                    .max(item.answer_count)
                    .max(existing.answers.len() as u32);
                if existing.date.is_empty() && !item.date.trim().is_empty() {
                    existing.date = item.date.trim().to_string();
                }
            } else if out.len() < limit {
                let mut answers = Vec::new();
                for ans in &item.answers {
                    let clean = ans.trim();
                    if clean.chars().count() >= 2 && !answers.iter().any(|a| a == clean) {
                        answers.push(clean.to_string());
                    }
                }
                let answer_count = item.answer_count.max(answers.len() as u32);
                let idx = out.len();
                index_by_q.insert(question.to_string(), idx);
                out.push(CommerceQaItem {
                    id: if item.id.trim().is_empty() {
                        question.chars().take(64).collect()
                    } else {
                        item.id.trim().to_string()
                    },
                    question: question.to_string(),
                    answer_count,
                    answers,
                    date: item.date.trim().to_string(),
                });
            }
        }
    }
    out
}

#[cfg(windows)]
pub(super) async fn async_delay_ms(ms: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(ms));
    })
    .await;
}

#[cfg(windows)]
async fn delay_interruptible(ms: u64, cancel: &AtomicBool) -> bool {
    let mut elapsed = 0u64;
    while elapsed < ms {
        if cancel.load(Ordering::Relaxed) {
            return true;
        }
        let step = (ms - elapsed).min(120);
        async_delay_ms(step).await;
        elapsed += step;
    }
    cancel.load(Ordering::Relaxed)
}

#[cfg(windows)]
fn emit_collect_progress(app: &AppHandle, event: CommerceCollectProgressEvent) {
    let _ = app.emit_to("main", "commerce-collect-progress", event);
}

/// 随时中止当前商品标签正在进行的深度评价、问大家或详情图自动滚屏采集。
#[tauri::command]
pub fn commerce_cancel_collect(state: tauri::State<'_, AppState>, tab_id: String) -> AppResult<bool> {
    let _ = tab_label(&tab_id)?;
    Ok(state.request_commerce_cancel(&tab_id))
}

/// 在当前商品网页中温和自动分段滚动详情区，触发懒加载抓全完整详情图列表（最多 60 张），结束自动恢复原滚动位。
#[tauri::command]
pub async fn commerce_collect_detail_images(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    tab_id: String,
) -> AppResult<CommerceDetailCollectResult> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    #[cfg(windows)]
    {
        let cancel = Arc::new(AtomicBool::new(false));
        state.register_commerce_cancel(&tab_id, cancel.clone());
        let max_rounds = 12usize;
        let mut collected: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut initial_y = 0.0f64;
        let mut stopped = false;

        let run_step = |action: &'static str, restore_y: Option<f64>| {
            let restore_arg = restore_y
                .map(|v| format!("{v:.1}"))
                .unwrap_or_else(|| "null".to_string());
            let script = format!(
                "(() => {{ const collector = {FEEDBACK_COLLECT_SCRIPT}; const taobaoImages = {TAOBAO_IMAGES_SCRIPT}; return collector.collectDetailStep('{action}', {restore_arg}, taobaoImages); }})()"
            );
            let page = page.clone();
            async move { parse_detail_step_json(&eval_webview_json(page, &script).await?) }
        };

        emit_collect_progress(
            &app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.clone(),
                kind: "detail_images".into(),
                collected: 0,
                total_hint: None,
                round: 0,
                max_rounds,
                done: false,
                stopped: false,
                message: "正在定位商品图文详情区…".into(),
            },
        );

        let mut stale_rounds = 0usize;
        for round in 0..max_rounds {
            if cancel.load(Ordering::Relaxed) {
                stopped = true;
                break;
            }
            let action = if round == 0 { "init" } else { "step" };
            let step = match run_step(action, None).await {
                Ok(s) => s,
                Err(_) if !collected.is_empty() => break,
                Err(err) => {
                    state.release_commerce_cancel(&tab_id, &cancel);
                    return Err(err);
                }
            };
            if round == 0 {
                initial_y = step.initial_y;
            }
            let before = collected.len();
            for url in step.images {
                if seen.insert(url.clone()) && collected.len() < 60 {
                    collected.push(url);
                }
            }
            let added = collected.len().saturating_sub(before);
            if added == 0 {
                stale_rounds += 1;
            } else {
                stale_rounds = 0;
            }
            emit_collect_progress(
                &app,
                CommerceCollectProgressEvent {
                    tab_id: tab_id.clone(),
                    kind: "detail_images".into(),
                    collected: collected.len(),
                    total_hint: None,
                    round: round + 1,
                    max_rounds,
                    done: false,
                    stopped: false,
                    message: format!("正在自动滚屏加载详情图 · 已发现 {} 张…", collected.len()),
                },
            );
            if collected.len() >= 60 || (step.at_bottom && stale_rounds >= 2) {
                break;
            }
            if delay_interruptible(if round == 0 { 650 } else { 460 }, &cancel).await {
                stopped = true;
                break;
            }
        }

        let _ = run_step("restore", Some(initial_y)).await;
        state.release_commerce_cancel(&tab_id, &cancel);
        emit_collect_progress(
            &app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.clone(),
                kind: "detail_images".into(),
                collected: collected.len(),
                total_hint: None,
                round: max_rounds,
                max_rounds,
                done: true,
                stopped,
                message: if stopped {
                    format!("已停止滚屏采集，保留 {} 张详情图", collected.len())
                } else {
                    format!("详情图滚屏采集完成，共 {} 张", collected.len())
                },
            },
        );
        return Ok(CommerceDetailCollectResult {
            images: collected,
            stopped,
        });
    }

    #[cfg(not(windows))]
    {
        let _ = (page, state);
        Ok(CommerceDetailCollectResult::default())
    }
}

#[cfg(windows)]
async fn collect_jd_feedback(
    app: &AppHandle,
    tab_id: &str,
    page: tauri::Webview,
    url: &Url,
    kind: FeedbackKind,
    cancel: &AtomicBool,
) -> AppResult<CommerceFeedbackCollection> {
    let (kind_str, label_zh, limit, max_rounds) = match kind {
        FeedbackKind::Reviews => ("reviews", "用户评价", 180usize, 12usize),
        FeedbackKind::Qa => ("qa", "问大家", 80usize, 8usize),
    };
    let product_url = format!("{}{}", url.origin().ascii_serialization(), url.path());
    let expected_page = serde_json::Value::String(product_url);
    let read_stage = |action: &'static str| {
        let script = format!(
            "(() => {{
                if (location.origin + location.pathname !== {expected_page}) return null;
                const collectJdFeedback = {JD_FEEDBACK_SCRIPT}
                return collectJdFeedback('{kind_str}', '{action}', {limit});
            }})()"
        );
        let page = page.clone();
        async move { parse_feedback_stage_json(&eval_webview_json(page, &script).await?) }
    };

    let mut line_batches: Vec<Vec<String>> = Vec::new();
    let mut review_batches: Vec<Vec<CommerceReviewItem>> = Vec::new();
    let mut qa_batches: Vec<Vec<CommerceQaItem>> = Vec::new();
    let mut total_hint: Option<u32> = None;
    let mut stopped = false;
    let mut stale_rounds = 0usize;
    let mut last_count = 0usize;

    for round in 0..max_rounds {
        if cancel.load(Ordering::Relaxed) {
            stopped = true;
            break;
        }
        let action = if round == 0 { "open" } else { "scroll" };
        let stage = match read_stage(action).await {
            Ok(s) => s,
            Err(err) if line_batches.is_empty() && review_batches.is_empty() && qa_batches.is_empty() => {
                return Err(err);
            }
            Err(_) => break,
        };
        if stage.total_hint.is_some() {
            total_hint = stage.total_hint;
        }
        if !stage.items.is_empty() {
            line_batches.push(stage.items);
        }
        if !stage.reviews.is_empty() {
            review_batches.push(stage.reviews);
        }
        if !stage.qa.is_empty() {
            qa_batches.push(stage.qa);
        }
        let current_count = match kind {
            FeedbackKind::Reviews => merge_review_items(&review_batches, limit)
                .len()
                .max(merge_feedback_items(&line_batches, limit).len()),
            FeedbackKind::Qa => merge_qa_items(&qa_batches, limit)
                .len()
                .max(merge_feedback_items(&line_batches, limit).len()),
        };
        if current_count > last_count {
            stale_rounds = 0;
            last_count = current_count;
        } else {
            stale_rounds += 1;
        }
        emit_collect_progress(
            app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.to_string(),
                kind: kind_str.to_string(),
                collected: current_count,
                total_hint,
                round: round + 1,
                max_rounds,
                done: false,
                stopped: false,
                message: format!("正在深度采集{label_zh} · 已获取 {current_count} 条…"),
            },
        );
        if current_count >= limit || (!stage.clicked && round > 0 && stale_rounds >= 2) {
            break;
        }
        let delay = if matches!(kind, FeedbackKind::Reviews) && stage.clicked {
            2200
        } else if round == 0 {
            950
        } else {
            780
        };
        if delay_interruptible(delay, cancel).await {
            stopped = true;
            break;
        }
    }

    let reviews = merge_review_items(&review_batches, limit);
    let qa = merge_qa_items(&qa_batches, limit);
    let lines = merge_feedback_items(&line_batches, limit);
    Ok(CommerceFeedbackCollection {
        kind: kind_str.to_string(),
        total_hint,
        stopped,
        lines,
        reviews,
        qa,
    })
}

/// 采集当前商品页的「用户评价」或「问大家」结构化正文（自动展开弹窗、多轮滚动/翻页、实时进度推送、随时可停止）。
#[tauri::command]
pub async fn commerce_collect_feedback(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    tab_id: String,
    kind: FeedbackKind,
) -> AppResult<CommerceFeedbackCollection> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    let (kind_str, label_zh, limit, max_rounds) = match kind {
        FeedbackKind::Reviews => ("reviews", "用户评价", 180usize, 14usize),
        FeedbackKind::Qa => ("qa", "问大家", 80usize, 10usize),
    };

    #[cfg(windows)]
    {
        let cancel = Arc::new(AtomicBool::new(false));
        state.register_commerce_cancel(&tab_id, cancel.clone());
        emit_collect_progress(
            &app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.clone(),
                kind: kind_str.to_string(),
                collected: 0,
                total_hint: None,
                round: 0,
                max_rounds,
                done: false,
                stopped: false,
                message: format!("正在定位并展开{label_zh}…"),
            },
        );

        let result = if page
            .url()
            .ok()
            .is_some_and(|u| matches!(u.host_str(), Some("item.jd.com" | "item.yiyaojd.com")))
        {
            let url = page.url().map_err(browser_error)?;
            collect_jd_feedback(&app, &tab_id, page.clone(), &url, kind, &cancel).await
        } else {
            let run_stage = |action: &'static str| {
                let script = format!(
                    "(() => {{ const collector = {FEEDBACK_COLLECT_SCRIPT}; return collector.collectFeedback('{kind_str}', '{action}', {limit}); }})()"
                );
                let page = page.clone();
                async move { parse_feedback_stage_json(&eval_webview_json(page, &script).await?) }
            };

            let mut line_batches: Vec<Vec<String>> = Vec::new();
            let mut review_batches: Vec<Vec<CommerceReviewItem>> = Vec::new();
            let mut qa_batches: Vec<Vec<CommerceQaItem>> = Vec::new();
            let mut total_hint: Option<u32> = None;
            let mut stopped = false;
            let mut stale_rounds = 0usize;
            let mut last_count = 0usize;

            for round in 0..max_rounds {
                if cancel.load(Ordering::Relaxed) {
                    stopped = true;
                    break;
                }
                let action = if round == 0 { "open" } else { "next" };
                let stage = match run_stage(action).await {
                    Ok(s) => s,
                    Err(err)
                        if line_batches.is_empty()
                            && review_batches.is_empty()
                            && qa_batches.is_empty() =>
                    {
                        state.release_commerce_cancel(&tab_id, &cancel);
                        return Err(err);
                    }
                    Err(_) => break,
                };
                if stage.total_hint.is_some() {
                    total_hint = stage.total_hint;
                }
                if !stage.items.is_empty() {
                    line_batches.push(stage.items);
                }
                if !stage.reviews.is_empty() {
                    review_batches.push(stage.reviews);
                }
                if !stage.qa.is_empty() {
                    qa_batches.push(stage.qa);
                }

                let current_count = match kind {
                    FeedbackKind::Reviews => merge_review_items(&review_batches, limit)
                        .len()
                        .max(merge_feedback_items(&line_batches, limit).len()),
                    FeedbackKind::Qa => merge_qa_items(&qa_batches, limit)
                        .len()
                        .max(merge_feedback_items(&line_batches, limit).len()),
                };

                if current_count > last_count {
                    stale_rounds = 0;
                    last_count = current_count;
                } else {
                    stale_rounds += 1;
                }

                let hint_suffix = total_hint
                    .map(|total| format!(" / 约 {total} 条"))
                    .unwrap_or_default();
                emit_collect_progress(
                    &app,
                    CommerceCollectProgressEvent {
                        tab_id: tab_id.clone(),
                        kind: kind_str.to_string(),
                        collected: current_count,
                        total_hint,
                        round: round + 1,
                        max_rounds,
                        done: false,
                        stopped: false,
                        message: format!(
                            "正在深度采集{label_zh} · 第 {}/{max_rounds} 轮 · 已获取 {current_count}{hint_suffix}",
                            round + 1
                        ),
                    },
                );

                if current_count >= limit {
                    break;
                }
                if total_hint.is_some_and(|total| total > 0 && current_count >= total as usize)
                    && stale_rounds >= 1
                {
                    break;
                }
                if round >= 1 && !stage.clicked && stale_rounds >= 2 {
                    break;
                }
                if stale_rounds >= 3 {
                    break;
                }

                let wait_ms = if round == 0 { 1050 } else { 720 };
                if delay_interruptible(wait_ms, &cancel).await {
                    stopped = true;
                    break;
                }
            }

            let reviews = merge_review_items(&review_batches, limit);
            let qa = merge_qa_items(&qa_batches, limit);
            let lines = merge_feedback_items(&line_batches, limit);
            Ok(CommerceFeedbackCollection {
                kind: kind_str.to_string(),
                total_hint,
                stopped,
                lines,
                reviews,
                qa,
            })
        };

        state.release_commerce_cancel(&tab_id, &cancel);
        if let Ok(ref res) = result {
            let final_count = match kind {
                FeedbackKind::Reviews => res.reviews.len().max(res.lines.len()),
                FeedbackKind::Qa => res.qa.len().max(res.lines.len()),
            };
            emit_collect_progress(
                &app,
                CommerceCollectProgressEvent {
                    tab_id: tab_id.clone(),
                    kind: kind_str.to_string(),
                    collected: final_count,
                    total_hint: res.total_hint,
                    round: max_rounds,
                    max_rounds,
                    done: true,
                    stopped: res.stopped,
                    message: if res.stopped {
                        format!("已停止采集{label_zh}，保留 {final_count} 条")
                    } else {
                        format!("{label_zh}采集完成，共 {final_count} 条")
                    },
                },
            );
        }
        return result;
    }

    #[cfg(not(windows))]
    {
        let _ = (page, state, limit, max_rounds, label_zh);
        Ok(CommerceFeedbackCollection {
            kind: kind_str.to_string(),
            ..Default::default()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_feedback_stage_json_handles_stage_array_and_wrapped() {
        let stage = parse_feedback_stage_json(r#"{"clicked":true,"items":["[2026-11-08] 效果特别好"]}"#).unwrap();
        assert!(stage.clicked);
        assert_eq!(stage.items, vec!["[2026-11-08] 效果特别好"]);

        let arr = parse_feedback_stage_json(r#"["包装很好","物流很快"]"#).unwrap();
        assert!(!arr.clicked);
        assert_eq!(arr.items, vec!["包装很好", "物流很快"]);

        let wrapped = serde_json::to_string(r#"{"clicked":false,"items":["便携装适合外出吗？"]}"#).unwrap();
        let stage2 = parse_feedback_stage_json(&wrapped).unwrap();
        assert_eq!(stage2.items, vec!["便携装适合外出吗？"]);

        let merged = merge_feedback_items(
            &[
                vec!["包装很好".into(), "短".into()],
                vec!["包装很好".into(), "物流很快".into()],
            ],
            10,
        );
        assert_eq!(merged, vec!["包装很好", "物流很快"]);
    }
}
