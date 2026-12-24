use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};

use reqwest::{
    Url,
    blocking::{Client, Response, multipart},
};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::{
    db::now,
    error::{AppError, AppResult},
};

const GRAPH_LIMIT: usize = 8 * 1024 * 1024;
const IMAGE_LIMIT: u64 = 50 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormField {
    node_id: String,
    input: String,
    label: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    id: String,
    title: String,
    graph: Value,
    form_fields: Option<Vec<FormField>>,
}

fn decode_json<T: serde::de::DeserializeOwned>(text: &str, column: usize) -> rusqlite::Result<T> {
    serde_json::from_str(text).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(
            column,
            rusqlite::types::Type::Text,
            Box::new(err),
        )
    })
}

fn read_workflow(row: &rusqlite::Row<'_>) -> rusqlite::Result<Workflow> {
    let graph: String = row.get(2)?;
    let form: Option<String> = row.get(3)?;
    Ok(Workflow {
        id: row.get(0)?,
        title: row.get(1)?,
        graph: decode_json(&graph, 2)?,
        form_fields: form
            .as_deref()
            .map(|text| decode_json(text, 3))
            .transpose()?,
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<Workflow>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, graph, form_fields FROM comfy_workflows ORDER BY created_at DESC, rowid DESC",
    )?;
    let rows = stmt.query_map([], read_workflow)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn editable_input(node: &Value, input: &str) -> bool {
    let value = &node["inputs"][input];
    value.is_string()
        || value.is_number()
        || value.is_boolean()
        || (node["class_type"] == "LoadImage" && input == "image" && value.is_null())
}

fn default_form(graph: &Map<String, Value>) -> Vec<FormField> {
    let mut nodes: Vec<_> = graph.iter().collect();
    nodes.sort_by_key(|(id, _)| id.parse::<u64>().unwrap_or(u64::MAX));
    let mut fields = Vec::new();
    for input in [
        "image",
        "text",
        "prompt",
        "width",
        "height",
        "batch_size",
        "steps",
        "cfg",
        "denoise",
        "seed",
        "noise_seed",
    ] {
        for (id, node) in &nodes {
            if input == "image" && node["class_type"] != "LoadImage" || !editable_input(node, input)
            {
                continue;
            }
            fields.push(FormField {
                node_id: (*id).clone(),
                input: input.into(),
                label: None,
            });
        }
    }
    fields
}

fn graph_nodes(graph: &Value) -> AppResult<&Map<String, Value>> {
    let graph = graph
        .as_object()
        .filter(|graph| !graph.is_empty())
        .ok_or_else(|| {
            AppError::Invalid("工作流为空，请选择 ComfyUI 导出的 API 格式 JSON".into())
        })?;
    if graph.values().any(|node| {
        node["class_type"].as_str().is_none_or(str::is_empty) || !node["inputs"].is_object()
    }) {
        return Err(AppError::Invalid(
            "请选择 ComfyUI 导出的 API 格式 JSON".into(),
        ));
    }
    Ok(graph)
}

pub fn save(conn: &Connection, title: &str, source: &str) -> AppResult<Workflow> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 || source.len() > GRAPH_LIMIT {
        return Err(AppError::Invalid(
            "工作流名称须为 1 至 160 字，JSON 须小于 8 MB".into(),
        ));
    }
    let mut graph: Value = serde_json::from_str(source)
        .map_err(|_| AppError::Invalid("无法读取工作流 JSON".into()))?;
    if graph["prompt"].is_object() && graph["prompt"]["class_type"].is_null() {
        graph = graph["prompt"].take();
    }
    let form_fields = default_form(graph_nodes(&graph)?);
    let form_json = serde_json::to_string(&form_fields)
        .map_err(|_| AppError::Invalid("无法保存工作流表单".into()))?;
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO comfy_workflows (id, title, graph, created_at, form_fields) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, title, graph.to_string(), now(), form_json],
    )?;
    Ok(Workflow {
        id,
        title: title.into(),
        graph,
        form_fields: Some(form_fields),
    })
}

pub fn rename(conn: &Connection, id: &str, title: &str) -> AppResult<()> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 {
        return Err(AppError::Invalid("工作流名称须为 1 至 160 字".into()));
    }
    if conn.execute("UPDATE comfy_workflows SET title = ?2 WHERE id = ?1", params![id, title])? == 0 {
        return Err(AppError::NotFound("工作流已移除".into()));
    }
    Ok(())
}

pub fn update_form(
    conn: &Connection,
    id: &str,
    title: &str,
    mut fields: Vec<FormField>,
) -> AppResult<Workflow> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 {
        return Err(AppError::Invalid("工作流名称须为 1 至 160 字".into()));
    }
    let mut workflow = conn.query_row(
        "SELECT id, title, graph, form_fields FROM comfy_workflows WHERE id = ?1",
        [id],
        read_workflow,
    )?;
    let graph = graph_nodes(&workflow.graph)?;
    let mut seen = HashSet::new();
    for field in &mut fields {
        if !graph
            .get(&field.node_id)
            .is_some_and(|node| editable_input(node, &field.input))
            || !seen.insert((field.node_id.clone(), field.input.clone()))
        {
            return Err(AppError::Invalid(
                "工作流表单含重复或不可编辑的输入项".into(),
            ));
        }
        field.label = field
            .label
            .take()
            .map(|label| label.trim().to_owned())
            .filter(|label| !label.is_empty());
        if field
            .label
            .as_ref()
            .is_some_and(|label| label.chars().count() > 80)
        {
            return Err(AppError::Invalid("字段名称不能超过 80 字".into()));
        }
    }
    let form_json = serde_json::to_string(&fields)
        .map_err(|_| AppError::Invalid("无法保存工作流表单".into()))?;
    conn.execute(
        "UPDATE comfy_workflows SET title = ?2, form_fields = ?3 WHERE id = ?1",
        params![id, title, form_json],
    )?;
    workflow.title = title.into();
    workflow.form_fields = Some(fields);
    Ok(workflow)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM comfy_workflows WHERE id = ?1", [id])?;
    Ok(())
}

fn endpoint(base: &str, path: &str) -> AppResult<Url> {
    let address =
        Url::parse(base.trim()).map_err(|_| AppError::Invalid("ComfyUI 地址无效".into()))?;
    if !matches!(address.scheme(), "http" | "https")
        || address.host_str().is_none()
        || !address.username().is_empty()
        || address.password().is_some()
        || address.query().is_some()
        || address.fragment().is_some()
    {
        return Err(AppError::Invalid(
            "请输入有效的 ComfyUI HTTP 或 HTTPS 服务地址".into(),
        ));
    }
    Url::parse(&format!(
        "{}/{path}",
        address.as_str().trim_end_matches('/')
    ))
    .map_err(|_| AppError::Invalid("ComfyUI 请求地址无效".into()))
}

fn client() -> AppResult<Client> {
    crate::network::blocking()
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(network_error)
}

fn network_error(err: reqwest::Error) -> AppError {
    AppError::State(format!("ComfyUI 请求失败：{}", err.without_url()))
}

fn checked(response: Response) -> AppResult<Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status().as_u16();
    let mut detail = String::new();
    let _ = response.take(8192).read_to_string(&mut detail);
    Err(AppError::State(format!(
        "ComfyUI 返回 HTTP {status}。{}",
        detail.chars().take(500).collect::<String>()
    )))
}

#[derive(Serialize, Default)]
pub struct ModelCatalog {
    groups: std::collections::BTreeMap<String, std::collections::BTreeSet<String>>,
    skipped: Vec<String>,
}

impl ModelCatalog {
    fn add(&mut self, category: &str, files: Vec<String>) {
        let key = category.to_ascii_lowercase();
        for file in files {
            let path = file.replace('\\', "/");
            if path.split('/').any(|part| part.starts_with('.')) {
                continue;
            }
            let ext = path.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase());
            if !matches!(ext.as_deref(), Some("safetensors" | "ckpt" | "pt" | "pth" | "bin" | "onnx" | "gguf" | "sft" | "pkl" | "pt2" | "engine" | "tflite" | "h5" | "safetensor" | "torchscript" | "patch" | "model")) && !(key == "diffusers" && ext.is_none()) {
                continue;
            }
            self.groups.entry(key.clone()).or_default().insert(path);
        }
    }
}

pub fn model_catalog(base: &str) -> AppResult<ModelCatalog> {
    let http = client()?;
    let root = endpoint(base, "models")?;
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    let read = |url: Url| -> AppResult<Vec<String>> {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            return Err(AppError::State("读取模型列表超时".into()));
        }
        let response = checked(http.get(url).timeout(remaining.min(Duration::from_secs(5)))
            .send().map_err(network_error)?)?;
        response.json().map_err(network_error)
    };
    let categories = read(root.clone())?;
    let mut catalog = ModelCatalog::default();
    for category in categories {
        if matches!(category.as_str(), "custom_nodes" | "datasets" | "configs" | "kjnodes_fonts")
            || category.is_empty() || category.starts_with('.') || category.contains(['/', '\\']) {
            continue;
        }
        let mut url = root.clone();
        url.path_segments_mut().map_err(|_| AppError::Invalid("模型地址无效".into()))?.push(&category);
        match read(url) {
            Ok(files) => catalog.add(&category, files),
            Err(_) => catalog.skipped.push(category),
        }
    }
    Ok(catalog)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInput {
    node_id: String,
    path: PathBuf,
}

pub fn queue(state: &crate::commands::AppState, base: &str, mut graph: Value, images: Vec<ImageInput>) -> AppResult<String> {
    let nodes = graph_nodes(&graph)?;
    for image in &images {
        if nodes
            .get(&image.node_id)
            .and_then(|node| node["class_type"].as_str())
            != Some("LoadImage")
        {
            return Err(AppError::Invalid(
                "参考图须对应工作流中的 LoadImage 节点".into(),
            ));
        }
        if !image.path.is_absolute() || fs::metadata(&image.path)?.len() > IMAGE_LIMIT {
            return Err(AppError::Invalid("请选择小于 50 MB 的本地图片".into()));
        }
    }
    let paths: Vec<_> = images.iter().map(|image| &image.path).collect();
    crate::media_storage::upload_generation_inputs(state, &paths, false)?;
    let client = client()?;
    for image in images {
        let extension = image
            .path
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or("png");
        let part = multipart::Part::file(&image.path)?.file_name(format!(
            "xiaomei-{}.{}",
            uuid::Uuid::new_v4(),
            extension
        ));
        let response = checked(
            client
                .post(endpoint(base, "upload/image")?)
                .multipart(
                    multipart::Form::new()
                        .part("image", part)
                        .text("type", "input"),
                )
                .send()
                .map_err(network_error)?,
        )?;
        let uploaded: Value = response.json().map_err(network_error)?;
        let name = uploaded["name"]
            .as_str()
            .filter(|name| !name.is_empty())
            .ok_or_else(|| AppError::State("ComfyUI 未返回上传文件名".into()))?;
        let directory = uploaded["subfolder"].as_str().unwrap_or_default();
        graph[&image.node_id]["inputs"]["image"] = Value::String(if directory.is_empty() {
            name.into()
        } else {
            format!("{directory}/{name}")
        });
    }
    let response: Value = checked(
        client
            .post(endpoint(base, "prompt")?)
            .json(&serde_json::json!({ "prompt": graph }))
            .send()
            .map_err(network_error)?,
    )?
    .json()
    .map_err(network_error)?;
    response["prompt_id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| AppError::State("ComfyUI 未返回任务编号".into()))
}

#[derive(Clone, Deserialize, Serialize)]
pub struct OutputImage {
    filename: String,
    subfolder: String,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum RunState {
    Waiting,
    Failed { message: String },
    Finished { images: Vec<OutputImage> },
}

fn parse_status(history: &Value, id: &str) -> RunState {
    let task = &history[id];
    if task["status"]["status_str"] == "error" {
        let detail = task["status"]["messages"]
            .as_array()
            .and_then(|messages| {
                messages.iter().find_map(|message| {
                    (message[0] == "execution_error")
                        .then(|| message[1]["exception_message"].as_str())
                        .flatten()
                })
            })
            .unwrap_or("请在 ComfyUI 中查看执行日志。");
        return RunState::Failed {
            message: detail.chars().take(800).collect(),
        };
    }
    if task["status"]["completed"] != true && task["status"]["status_str"] != "success" {
        return RunState::Waiting;
    }
    let images = task["outputs"]
        .as_object()
        .into_iter()
        .flat_map(|outputs| outputs.values())
        .filter_map(|output| output["images"].as_array())
        .flatten()
        .filter_map(|image| serde_json::from_value::<OutputImage>(image.clone()).ok())
        .filter(|image| matches!(image.kind.as_str(), "output" | "temp"))
        .collect();
    RunState::Finished { images }
}

pub fn status(base: &str, id: &str) -> AppResult<RunState> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(AppError::Invalid("ComfyUI 任务编号无效".into()));
    }
    let history: Value = checked(
        client()?
            .get(endpoint(base, &format!("history/{id}"))?)
            .send()
            .map_err(network_error)?,
    )?
    .json()
    .map_err(network_error)?;
    Ok(parse_status(&history, id))
}

pub fn save_image(base: &str, image: OutputImage, directory: &Path) -> AppResult<String> {
    if !matches!(image.kind.as_str(), "output" | "temp") {
        return Err(AppError::Invalid("请选择 ComfyUI 的生成结果".into()));
    }
    let mut url = endpoint(base, "view")?;
    url.query_pairs_mut()
        .append_pair("filename", &image.filename)
        .append_pair("subfolder", &image.subfolder)
        .append_pair("type", &image.kind);
    let mut bytes = Vec::new();
    checked(client()?.get(url).send().map_err(network_error)?)?
        .take(IMAGE_LIMIT + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > IMAGE_LIMIT {
        return Err(AppError::Invalid("结果图片超过 50 MB".into()));
    }
    let extension = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err(AppError::Invalid("ComfyUI 返回的内容不是支持的图片".into()));
    };
    fs::create_dir_all(directory)?;
    let path = directory.join(format!("comfy-{}.{}", uuid::Uuid::new_v4(), extension));
    fs::write(&path, bytes)?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn imports_api_graph_and_rejects_editor_graph() {
        let conn = crate::db::open_in_memory().unwrap();
        let item = save(
            &conn,
            "测试",
            r#"{"1":{"class_type":"LoadImage","inputs":{"image":"test.png"}}}"#,
        )
        .unwrap();
        assert_eq!(list(&conn).unwrap()[0].graph, item.graph);
        assert!(save(&conn, "图形", r#"{"nodes":[],"links":[]}"#).is_err());
        delete(&conn, &item.id).unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }

    #[test]
    #[ignore = "requires a running local ComfyUI service"]
    fn live_comfy_models() {
        let catalog = model_catalog("http://127.0.0.1:8188").unwrap();
        assert!(catalog.skipped.is_empty(), "{:?}", catalog.skipped);
        for (category, files) in &catalog.groups {
            println!("{category}: {}", files.len());
        }
        assert!(!catalog.groups.is_empty());
    }

    #[test]
    fn model_catalog_merges_aliases_and_ignores_download_files() {
        let mut catalog = ModelCatalog::default();
        catalog.add("SEEDVR2", vec![r"sub\model.safetensors".into(), ".cache/old.pt".into(),
            "x.safetensors.part".into(), "config.json".into()]);
        catalog.add("seedvr2", vec!["sub/model.safetensors".into(), "second.gguf".into()]);
        assert_eq!(catalog.groups.len(), 1);
        assert_eq!(catalog.groups["seedvr2"].len(), 2);
        assert!(catalog.groups["seedvr2"].contains("sub/model.safetensors"));
    }

    #[test]
    fn rename_changes_only_the_workflow_title() {
        let conn = crate::db::open_in_memory().unwrap();
        let row = save(&conn, "原名称", r#"{"1":{"class_type":"LoadImage","inputs":{"image":"a.png"}}}"#).unwrap();
        rename(&conn, &row.id, "  商品精修  ").unwrap();
        assert!(rename(&conn, &row.id, "  ").is_err());
        assert!(rename(&conn, &row.id, &"图".repeat(161)).is_err());
        assert!(rename(&conn, "missing", "测试").is_err());
        let stored = list(&conn).unwrap().pop().unwrap();
        assert_eq!(stored.title, "商品精修");
        assert_eq!(stored.id, row.id);
        assert_eq!(stored.graph, row.graph);
        assert_eq!(stored.form_fields, row.form_fields);
    }

    #[test]
    fn persists_workflow_form_order_and_labels_without_rewriting_inputs() {
        let conn = crate::db::open_in_memory().unwrap();
        let graph = json!({
            "1": {"class_type":"LoadImage", "inputs":{"image":"source.png"}},
            "2": {"class_type":"ImageScale", "inputs":{
                "image":["1",0], "width":320, "height":240,
                "upscale_method":"nearest-exact", "crop":"disabled"
            }},
            "3": {"class_type":"SaveImage", "inputs":{"images":["2",0],"filename_prefix":"original"}}
        });
        let workflow = save(&conn, "缩放图片", &graph.to_string()).unwrap();
        let mut fields = workflow.form_fields.unwrap();
        assert_eq!(
            fields
                .iter()
                .map(|field| field.input.as_str())
                .collect::<Vec<_>>(),
            ["image", "width", "height"]
        );
        fields.swap(1, 2);
        fields[2].label = Some(" 输出宽度 ".into());
        update_form(&conn, &workflow.id, " 修改名称 ", fields.clone()).unwrap();
        let stored = list(&conn).unwrap().pop().unwrap();
        assert_eq!(stored.id, workflow.id);
        assert_eq!(stored.title, "修改名称");
        assert_eq!(stored.graph, graph);
        let saved_fields = stored.form_fields.unwrap();
        assert_eq!(saved_fields[1].input, "height");
        assert_eq!(saved_fields[2].label.as_deref(), Some("输出宽度"));
        let mut invalid = fields.clone();
        invalid.push(fields[0].clone());
        assert!(update_form(&conn, &workflow.id, "重复项", invalid).is_err());
        fields[0].node_id = "3".into();
        assert!(update_form(&conn, &workflow.id, "无效项", fields).is_err());
        assert_eq!(list(&conn).unwrap()[0].title, "修改名称");
    }

    #[test]
    fn classifies_history_without_claiming_pending_results() {
        assert!(matches!(parse_status(&json!({}), "x"), RunState::Waiting));
        assert!(matches!(
            parse_status(&json!({"x":{"status":{"status_str":"error"}}}), "x"),
            RunState::Failed { .. }
        ));
        assert!(
            matches!(parse_status(&json!({"x":{"status":{"completed":true},"outputs":{"3":{"images":[{"filename":"a.png","subfolder":"","type":"output"}]}}}}), "x"),
            RunState::Finished { images } if images.len() == 1)
        );
    }
}
