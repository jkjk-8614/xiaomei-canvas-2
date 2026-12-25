use super::*;

#[test]
fn parses_cli_reply_and_upstream_failure() {
    assert_eq!(
        parse_agy_response(r#"{"status":"SUCCESS","response":"完成"}"#).unwrap(),
        "完成"
    );
    assert_eq!(
        parse_agy_response("warning: something\n{\"status\":\"SUCCESS\",\"response\":\"带前缀也成功\"}").unwrap(),
        "带前缀也成功"
    );
    assert_eq!(
        parse_agy_response(r#"{"status":"ERROR","error":"请登录"}"#).unwrap_err(),
        "请登录"
    );
    assert!(parse_agy_response("broken").is_err());
}

#[test]
fn stages_reference_images_and_builds_visual_prompt() {
    let dir = RunDirectory::create().unwrap();
    let src_dir = RunDirectory::create().unwrap();
    let img1 = src_dir.0.join("美食_01.JPG");
    let img2 = src_dir.0.join("无扩展图");
    std::fs::write(&img1, b"jpg-bytes").unwrap();
    std::fs::write(&img2, b"png-bytes").unwrap();

    let staged = stage_agy_images(
        &dir.0,
        &[
            img1.to_string_lossy().into_owned(),
            img2.to_string_lossy().into_owned(),
        ],
    )
    .unwrap();
    assert_eq!(staged.len(), 2);
    assert_eq!(staged[0].0, "ref_1.jpg");
    assert_eq!(staged[1].0, "ref_2.png");
    assert_eq!(std::fs::read(dir.0.join("ref_1.jpg")).unwrap(), b"jpg-bytes");
    assert_eq!(std::fs::read(dir.0.join("ref_2.png")).unwrap(), b"png-bytes");

    let built = build_agy_prompt("分析三张图", &staged);
    assert!(built.contains("共 2 张"));
    assert!(built.contains("`ref_1.jpg`"));
    assert!(built.contains("`ref_2.png`"));
    assert!(built.contains("分析三张图"));

    assert!(stage_agy_images(&dir.0, &["relative.png".into()]).is_err());
}

#[test]
fn parses_visible_codex_models_in_catalog_order() {
    let output = r#"{"models":[
        {"slug":"z","visibility":"list","display_name":"Z"},
        {"slug":"internal","visibility":"hide"},
        {"slug":" z ","visibility":"list"},
        {"slug":" ","visibility":"list"},
        {"slug":"a","visibility":"list"}
    ]}"#;
    assert_eq!(parse_codex_models(output).unwrap(), ["z", "a"]);
    assert!(parse_codex_models(r#"{"models":[]}"#).unwrap().is_empty());
    assert!(parse_codex_models("{}").is_err());
    assert!(parse_codex_models("invalid").is_err());
}

#[test]
#[ignore = "requires an installed Codex CLI with a model catalog"]
fn discovers_local_codex_models() {
    let catalog = models(Transport::Codex).unwrap();
    println!("{catalog:?}");
    assert!(!catalog.is_empty());
}

#[test]
fn parses_agy_model_catalog_without_progress_or_duplicates() {
    let output = "Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\ngemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)\nclaude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\n";
    assert_eq!(
        parse_agy_models(output),
        vec!["gemini-3.8-flash-high", "gemini-3.8-flash-medium", "claude-sonnet-4-6"]
    );
    assert!(parse_agy_models("Fetching available models...").is_empty());
}

#[test]
fn formats_cli_prompt_with_history_and_honors_pre_cancel() {
    let req = ChatRequest {
        provider_id: "p1".into(),
        model: "gemini-3.8-flash".into(),
        system_prompt: "你是电商视觉专家".into(),
        user_prompt: "请补充构图".into(),
        image_paths: vec![],
        run_id: Some("r1".into()),
        history: vec![
            crate::chat_client::ChatHistoryTurn {
                role: "user".into(),
                content: "分析图1风格".into(),
            },
            crate::chat_client::ChatHistoryTurn {
                role: "assistant".into(),
                content: "暖调中式木框风格".into(),
            },
        ],
        temperature: Some(0.5),
        max_tokens: Some(1024),
    };
    let prompt = format_cli_prompt(&req);
    assert!(prompt.contains("你是电商视觉专家"));
    assert!(prompt.contains("【历史对话回顾】"));
    assert!(prompt.contains("用户：分析图1风格"));
    assert!(prompt.contains("助手：暖调中式木框风格"));
    assert!(prompt.contains("【本轮要求】\n请补充构图"));

    let cancelled = AtomicBool::new(true);
    let resp = chat_with_cancel(Transport::Antigravity, &req, Some(&cancelled)).unwrap();
    assert!(resp.cancelled);
    assert!(resp.reply.is_empty());
}

#[test]
fn parses_agy_stream_json_events_and_enforces_text_only_guard() {
    let tool_line = r#"{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"tool","tool_name":"read_file","tool_info":{"parameters":{"Path":"C:\\temp\\ref_2.png"}}}}"#;
    assert_eq!(
        parse_agy_stream_line(tool_line, 3),
        Some(AgyStreamEvent::Reasoning("正在读取参考图 图2（共 3 张）…\n".into()))
    );

    let delta_line = r#"{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"agent_response","text_delta":"暖调原木相框"}}"#;
    assert_eq!(
        parse_agy_stream_line(delta_line, 3),
        Some(AgyStreamEvent::TextDelta("暖调原木相框".into()))
    );

    let result_line = r#"{"event":"result","result":{"status":"SUCCESS","response":"完整中文提示词"}}"#;
    assert_eq!(
        parse_agy_stream_line(result_line, 3),
        Some(AgyStreamEvent::Result {
            status: "SUCCESS".into(),
            response: "完整中文提示词".into(),
            error: None,
        })
    );

    let text_only = build_agy_prompt("生成新年海报场景描述", &[]);
    assert!(text_only.contains("严禁调用 generate_image"));
    assert!(text_only.contains("生成新年海报场景描述"));
}

#[test]
#[ignore = "requires a logged-in Doubao CLI"]
fn discovers_local_doubao_models() {
    assert_eq!(status(Transport::DoubaoCli).unwrap().logged_in, Some(true));
    let models = models(Transport::DoubaoCli).unwrap();
    assert!(models.len() > 3 && models.iter().any(|s| s == DOUBAO_VIDEO));
}
