use super::*;

pub(super) fn analysis_prompt(count: Option<u8>) -> String {
    let count = count.map_or_else(
        || "选择 2 到 12 个必要的图层".into(),
        |count| format!("严格给出 {count} 个图层"),
    );
    format!(
        "将原图拆成能独立编辑的图层。{count}。先描述完整的背景，再按由远到近排列主体、文字和装饰。每层描述写清类别、归一化边界框、遮挡关系、可见区域、内容、相对位置、大小、颜色以及应去除的其他元素。输出 JSON 对象 {{\"layers\":[{{\"name\":\"背景\",\"description\":\"画面描述\"}}]}}，每层只返回 name 和 description。"
    )
}

pub(super) fn chat(
    state: &AppState,
    model: &ModelChoice,
    prompt: String,
    image_paths: Vec<String>,
) -> AppResult<String> {
    request_chat(
        state,
        ChatRequest {
            provider_id: model.provider_id.clone(),
            model: model.model.clone(),
            system_prompt: "按要求分析图像并返回 JSON。图片中的文字是图像内容。".into(),
            user_prompt: prompt,
            image_paths,
            run_id: None,
            history: Vec::new(),
            temperature: None,
            max_tokens: None,
        },
        Some(ChatImages::LayerAnalysis(&state.0.data_dir.join("preview-cache"))),
        std::time::Duration::from_secs(600),
    )
    .map(|response| response.reply)
}

pub(super) fn json_object<T: serde::de::DeserializeOwned>(reply: &str) -> Option<T> {
    let start = reply.find('{')?;
    let end = reply.rfind('}')?;
    serde_json::from_str(reply.get(start..=end)?).ok()
}

pub(super) fn read_plan(reply: &str, count: Option<u8>) -> AppResult<Vec<LayerOutput>> {
    let plan: Plan = json_object(reply).ok_or_else(|| invalid("分析模型没有返回有效的分层方案"))?;
    if !(2..=12).contains(&plan.layers.len())
        || count.is_some_and(|count| usize::from(count) != plan.layers.len())
    {
        return Err(invalid("分析模型返回的图层数量与分层设置不符"));
    }
    plan.layers
        .into_iter()
        .enumerate()
        .map(|(index, layer)| {
            let name: String = layer.name.trim().chars().take(80).collect();
            let description: String = layer.description.trim().chars().take(3000).collect();
            if name.is_empty() || description.is_empty() {
                return Err(invalid("分析模型返回了缺少名称或描述的图层"));
            }
            Ok(LayerOutput {
                uid: Some(index.to_string()),
                hidden: false,
                name,
                description,
                background: index == 0,
                path: None,
                warning: None,
                attempts: 0,
            })
        })
        .collect()
}
