use super::*;

#[tauri::command]
pub fn send_commerce_to_canvas(
    state: State<'_, AppState>, canvas_id: String, report: String, image_paths: Vec<String>,
) -> AppResult<CanvasProject> {
    if report.trim().is_empty() {
        return Err(AppError::Invalid("请先填写或生成商品分析报告".into()));
    }
    let conn = lock(&state)?;
    append_canvas_nodes(
        &conn,
        &canvas_id,
        image_paths.into_iter().map(|path| (path, "商品图".into())),
        Some(report),
    )
}

#[tauri::command]
pub fn save_retouch_to_canvas(state: State<'_, AppState>, canvas_id: String, name: String, png: String) -> AppResult<CanvasProject> {
    append_canvas_png(&state, canvas_id, name, png, "retouch", None)
}

fn append_canvas_png(
    state: &AppState, canvas_id: String, name: String, png: String,
    output_folder: &str, prompt: Option<String>,
) -> AppResult<CanvasProject> {
    use base64::Engine;
    if png.len() > 68 * 1024 * 1024 {
        return Err(AppError::Invalid("PNG 文件超过 50 MB".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(png)
        .map_err(|_| AppError::Invalid("无法读取 PNG".into()))?;
    if bytes.len() > 50 * 1024 * 1024 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(AppError::Invalid("请选择小于 50 MB 的 PNG".into()));
    }
    let directory = state.current_output_dir().join(output_folder);
    std::fs::create_dir_all(&directory)?;
    let path = directory.join(format!("{}.png", new_id()));
    std::fs::write(&path, bytes)?;
    let result = lock(state).and_then(|conn| {
        append_canvas_nodes(
            &conn, &canvas_id,
            [(path.to_string_lossy().into_owned(), name.trim().chars().take(120).collect())],
            prompt,
        )
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&path);
    }
    result
}

pub(crate) fn append_canvas_commerce_assets(
    conn: &Connection,
    canvas_id: &str,
    images: Vec<(String, String)>,
    gallery_title: Option<String>,
    group_as_gallery: bool,
    prompt: Option<String>,
) -> AppResult<CanvasProject> {
    let canvas = canvases::get(conn, canvas_id)?;
    let mut graph: serde_json::Value = serde_json::from_str(&canvas.graph_json)
        .map_err(|_| AppError::Invalid("无法读取画布，请选择其他画布".into()))?;
    if graph == serde_json::json!({}) {
        graph = serde_json::json!({"nodes": [], "edges": []});
    }
    if !graph["edges"].is_array() {
        return Err(AppError::Invalid("画布连线格式无效".into()));
    }
    let nodes = graph["nodes"]
        .as_array_mut()
        .ok_or_else(|| AppError::Invalid("画布节点格式无效".into()))?;
    let right = nodes
        .iter()
        .filter_map(|node| node["position"]["x"].as_f64())
        .filter(|x| x.is_finite())
        .reduce(f64::max)
        .map_or(80.0, |x| x + 480.0);
    let mut x = right;

    if group_as_gallery && images.len() > 1 {
        let upload_images: Vec<serde_json::Value> = images
            .iter()
            .map(|(path, label)| serde_json::json!({ "path": path, "label": label }))
            .collect();
        let first_path = images[0].0.clone();
        let label = gallery_title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| images[0].1.clone());
        nodes.push(serde_json::json!({
            "id": new_id(),
            "type": "uploadNode",
            "position": { "x": x, "y": 80 },
            "data": {
                "path": first_path,
                "label": label,
                "uploadImages": upload_images,
                "uploadSelection": [images[0].0]
            }
        }));
        x += 420.0;
    } else {
        for (path, label) in images {
            nodes.push(serde_json::json!({
                "id": new_id(),
                "type": "uploadNode",
                "position": { "x": x, "y": 80 },
                "data": { "path": path, "label": label }
            }));
            x += 320.0;
        }
    }

    if let Some(text) = prompt.filter(|text| !text.trim().is_empty()) {
        nodes.push(serde_json::json!({
            "id": new_id(),
            "type": "promptNode",
            "position": { "x": x, "y": 80 },
            "data": { "text": text }
        }));
    }
    canvases::save_graph(conn, canvas_id, &graph.to_string())
}

fn append_canvas_nodes(
    conn: &Connection, canvas_id: &str, images: impl IntoIterator<Item = (String, String)>, prompt: Option<String>,
) -> AppResult<CanvasProject> {
    append_canvas_commerce_assets(conn, canvas_id, images.into_iter().collect(), None, false, prompt)
}
