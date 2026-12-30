use super::{
    command, execute_until, process_path, Backend, Task, Transport, CANCELLED_ERR, OUTPUT_LIMIT,
};
use crate::image_client::{DiscoveredModel, ModelKind};
use serde_json::Value;
use std::path::Path;

const KIND: Transport = Transport::DreaminaCanvas;

fn invoke(
    backend: Backend,
    args: &[&str],
    seconds: u64,
    cancel: impl Fn() -> bool,
) -> Result<Value, String> {
    if cancel() {
        return Err(CANCELLED_ERR.into());
    }
    let mut cmd = command(KIND, backend);
    cmd.args(["--format", "json", "--non-interactive"])
        .args(args);
    let output = execute_until(cmd, seconds, cancel, 16 * OUTPUT_LIMIT)?;
    let mut body: Value = serde_json::from_slice(&output.stdout)
        .or_else(|_| serde_json::from_slice(&output.stderr))
        .map_err(|_| format!("即梦画布 CLI 未返回有效 JSON（{}）", output.status))?;
    if !output.status.success() || body["ok"] != true {
        if body["error"]["code"] == 3 {
            return Err("请先登录即梦画布 CLI，再拉取模型".into());
        }
        let msg = body["error"]["message"].as_str().unwrap_or("命令失败");
        return Err(format!(
            "即梦画布 CLI：{}",
            msg.chars().take(400).collect::<String>()
        ));
    }
    Ok(body["data"].take())
}

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str, String> {
    v[key]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("即梦画布未返回 {key}"))
}

pub(super) fn version(backend: Backend) -> Result<String, String> {
    Ok(field(&invoke(backend, &["version"], 10, || false)?, "version")?.into())
}

pub(super) fn logged_in(backend: Backend) -> Option<bool> {
    match invoke(backend, &["auth", "account"], 15, || false) {
        Ok(_) => Some(true),
        Err(e) if e.starts_with("请先登录") => Some(false),
        _ => None,
    }
}

pub fn models() -> Result<Vec<DiscoveredModel>, String> {
    let (backend, _) = super::detect(KIND)?;
    catalog(&invoke(
        backend,
        &["model", "ls", "--type", "image", "--refresh"],
        40,
        || false,
    )?)
}

fn catalog(data: &Value) -> Result<Vec<DiscoveredModel>, String> {
    let mut ids = Vec::new();
    for row in data["items"].as_array().ok_or("即梦画布未返回模型目录")? {
        if row["type"] != "image" {
            continue;
        }
        let Some(id) = row["model"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if !ids.iter().any(|m: &DiscoveredModel| m.id == id) {
            ids.push(DiscoveredModel {
                id: id.to_owned(),
                kind: ModelKind::Image,
                specs: Some(serde_json::json!({
                    "displayName":row["displayName"], "modes":row["modes"]
                })),
            });
        }
    }
    if ids.is_empty() {
        return Err("即梦画布未返回可用图片模型，请检查账号和空间权限".into());
    }
    Ok(ids)
}

fn ratio(size: Option<&str>) -> &'static str {
    let target = size
        .and_then(|s| s.split_once('x').or_else(|| s.split_once(':')))
        .and_then(|(w, h)| Some(w.parse::<u32>().ok()? as f64 / h.parse::<u32>().ok()? as f64))
        .filter(|v| v.is_finite() && *v > 0.)
        .unwrap_or(1.);
    let options = [
        ("1:1", 1.),
        ("3:4", 3. / 4.),
        ("4:3", 4. / 3.),
        ("2:3", 2. / 3.),
        ("3:2", 3. / 2.),
        ("16:9", 16. / 9.),
        ("9:16", 9. / 16.),
        ("21:9", 21. / 9.),
        ("9:21", 9. / 21.),
        ("4:5", 4. / 5.),
        ("5:4", 5. / 4.),
    ];
    options
        .into_iter()
        .min_by(|a, b| (a.1 - target).abs().total_cmp(&(b.1 - target).abs()))
        .unwrap()
        .0
}

fn resources(data: &Value) -> Result<Vec<&str>, String> {
    let mut ids = Vec::new();
    for r in data["resources"]
        .as_array()
        .ok_or("即梦画布未返回生成资源，请重试查询原任务")?
    {
        if matches!(
            r["state"].as_str(),
            Some("failed" | "error" | "cancelled" | "canceled")
        ) {
            return Err(r["message"]
                .as_str()
                .unwrap_or("即梦画布生成失败")
                .to_owned());
        }
        ids.push(field(r, "resourceId")?);
    }
    if ids.is_empty() {
        return Err("即梦画布未返回生成资源，请重试查询原任务".into());
    }
    Ok(ids)
}

pub(crate) fn interpolate(source: &Path, output: &Path, fps: u32, credits: u32) -> Result<(), String> {
    let (backend, _) = super::detect(KIND)?;
    let call = |args: &[&str], timeout| invoke(backend, args, timeout, || false);
    let created = call(&["canvas", "create", "小美画布 · 视频补帧"], 45)?;
    let project = field(&created["project"], "projectId")?;
    let input = process_path(backend, source)?;
    let uploaded = call(&[
        "resource", "upload", "--project-id", project, "--type", "video", "--file", &input,
    ], 300)?;
    let imported = call(&[
        "node", "create", "video", "--project-id", project, "--resource-id",
        field(&uploaded, "resourceId")?, "--import-kind", "local_upload",
    ], 120)?;
    let node = field(&imported["node"], "nodeId")?;
    let submit = uuid::Uuid::new_v4().to_string();
    let finish = || -> Result<(), String> {
        call(&[
            "node", "interpolate", "video", "--project-id", project, "--node-id", node,
            "--submit-id", &submit, "--fps", &fps.to_string(), "--credit-ceiling", &credits.to_string(), "--yes",
        ], 120)?;
        let result = call(&["operation", "wait", &submit, "--project-id", project, "--timeout", "10m"], 630)?;
        let target = process_path(backend, output)?;
        call(&["resource", "download", resources(&result)?[0], "--project-id", project, "--output", &target], 300)?;
        Ok(())
    };
    finish().map_err(|e| format!("{e}。请先在即梦核对项目 {project} 的任务 {submit}，避免重复扣费。"))
}

fn quote_total(quote: &Value, node: &str) -> Result<u64, String> {
    let item = &quote["items"][0];
    if quote["confirmable"] != true
        || item["nodeId"] != node
        || !item["error"].is_null()
        || quote["draftVersion"].is_null()
        || !quote["consumptionSubject"].is_object()
    {
        return Err(item["error"]["message"]
            .as_str()
            .unwrap_or("即梦未返回可确认的报价，未提交生成。")
            .to_owned());
    }
    quote["totalMaxCredits"]
        .as_u64()
        .ok_or_else(|| "即梦报价缺少积分上限，未提交生成。".into())
}

pub fn generate(
    task: &Task,
    root: &Path,
    approve: impl Fn(u64, Option<&str>, Option<&str>) -> Result<bool, String>,
    save: impl Fn(Option<&str>) -> Result<(), String>,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let (backend, _) = super::detect(KIND)?;
    run(
        backend,
        task,
        root,
        approve,
        save,
        &cancelled,
        |args, timeout| invoke(backend, args, timeout, &cancelled),
    )
}

fn run(
    backend: Backend,
    task: &Task,
    root: &Path,
    approve: impl Fn(u64, Option<&str>, Option<&str>) -> Result<bool, String>,
    save: impl Fn(Option<&str>) -> Result<(), String>,
    cancelled: impl Fn() -> bool,
    call: impl Fn(&[&str], u64) -> Result<Value, String>,
) -> Result<Vec<String>, String> {
    let dir = root.join(&task.id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let remote = if let Some(remote) = &task.remote_id {
        remote.clone()
    } else {
        let directory = call(&["model", "ls", "--type", "image"], 40)?;
        let mode = if task.reference_paths.is_empty() {
            "t2i"
        } else {
            "i2i"
        };
        let spec = directory["items"]
            .as_array()
            .and_then(|items| {
                items
                    .iter()
                    .find(|r| r["type"] == "image" && r["model"] == task.model)
            })
            .and_then(|row| row["modes"].as_array())
            .and_then(|modes| modes.iter().find(|m| m["name"] == mode))
            .ok_or("当前账号的即梦画布模型不支持此模式，请刷新目录并选择可用模型")?;
        let flag = |name: &str| {
            spec["flags"]
                .as_array()
                .and_then(|flags| flags.iter().find(|f| f["flag"] == name))
                .unwrap_or(&Value::Null)
        };
        let count = task.params["n"].as_u64().unwrap_or(1);
        let min = flag("--count")["min"].as_u64().unwrap_or(1);
        let max = flag("--count")["max"].as_u64().unwrap_or(u64::MAX);
        if !(min..=max).contains(&count) {
            return Err(format!("该模型每次生成数量应为 {min} 至 {max} 张"));
        }
        if spec["references"]["max"]
            .as_u64()
            .is_some_and(|n| task.reference_paths.len() as u64 > n)
        {
            return Err("参考图数量超过当前即梦画布模型限制".into());
        }
        let res_flag = flag("--resolution");
        let resolution = task.params["dreaminaCanvasResolution"]
            .as_str()
            .or_else(|| res_flag["defaultValue"].as_str());
        if let (Some(res), Some(allowed)) = (resolution, res_flag["values"].as_array()) {
            if !allowed.iter().any(|v| v == res) {
                return Err("分辨率不可用，请刷新模型目录并重新选择".into());
            }
        }
        let ratio = ratio(task.params["size"].as_str());
        if flag("--ratio")["values"]
            .as_array()
            .is_some_and(|list| !list.iter().any(|v| v == ratio))
        {
            return Err(format!("该模型不支持 {ratio}，请更换比例"));
        }
        let project_data = call(&["canvas", "create", "小美画布 · 图片生成"], 45)?;
        let project = field(&project_data["project"], "projectId")?;
        let mut refs = Vec::new();
        for path in &task.reference_paths {
            let path = process_path(backend, Path::new(path))?;
            let uploaded = call(
                &[
                    "resource",
                    "upload",
                    "--project-id",
                    project,
                    "--type",
                    "image",
                    "--file",
                    &path,
                ],
                120,
            )?;
            refs.push(format!("res:{}", field(&uploaded, "resourceId")?));
        }
        let submit = uuid::Uuid::new_v4().to_string();
        let count = count.to_string();
        let mut args = vec![
            "node",
            "create",
            "image",
            "--title",
            "小美画布 · 图片生成",
            "--project-id",
            project,
            "--mode",
            mode,
            "--model",
            &task.model,
            "--prompt",
            &task.prompt,
            "--ratio",
            ratio,
            "--count",
            &count,
        ];
        if let Some(res) = resolution {
            args.extend(["--resolution", res]);
        }
        for reference in &refs {
            args.extend(["--ref", reference]);
        }
        if cancelled() {
            return Err(CANCELLED_ERR.into());
        }
        // Saving a draft is required for a quote. Do not use --run here.
        let draft = call(&args, 120)?;
        let node = field(&draft["node"], "nodeId")?;
        let quote_args = ["node", "quote", "--project-id", project, "--node-id", node];
        let quote = call(&quote_args, 40)?;
        let credits = quote_total(&quote, node)?;
        let subject = &quote["consumptionSubject"];
        let team =
            (subject["kind"] == "team").then(|| subject["teamName"].as_str().unwrap_or("团队"));
        if !approve(credits, resolution, team)? || cancelled() {
            return Err(CANCELLED_ERR.into());
        }
        // Recheck the saved draft and payer. The server also enforces the approved ceiling.
        let latest = call(&quote_args, 40)?;
        if quote_total(&latest, node)? != credits
            || latest["draftVersion"] != quote["draftVersion"]
            || latest["consumptionSubject"] != *subject
        {
            return Err("即梦报价、扣费账号或草稿已变化，未提交生成。请重新确认。".into());
        }
        let confirmed = call(
            &[
                "node",
                "confirm",
                "--project-id",
                project,
                "--node-id",
                node,
                "--credit-ceiling",
                &credits.to_string(),
                "--yes",
            ],
            40,
        )?;
        if confirmed["creditCeiling"].as_u64() != Some(credits)
            || (!confirmed["consumptionSubject"].is_null()
                && confirmed["consumptionSubject"] != *subject)
        {
            return Err("即梦返回的积分额度或扣费账号不一致，未提交生成。".into());
        }
        let token = field(&confirmed, "creditConfirmationToken")?;
        if cancelled() {
            return Err(CANCELLED_ERR.into());
        }
        let remote = format!("{project}:{submit}");
        save(Some(&remote))?;
        // Only a dispatched operation can be resumed. Never repeat a timed-out run.
        let receipt = call(
            &[
                "node",
                "run",
                "--project-id",
                project,
                "--node-id",
                node,
                "--submit-id",
                &submit,
                "--credit-token",
                token,
            ],
            120,
        )?;
        if let Some(error) = receipt["items"][0]["error"]["message"].as_str() {
            return Err(error.to_owned());
        }
        remote
    };
    let (project, submit) = remote.split_once(':').ok_or("即梦画布任务编号无效")?;
    let result = call(
        &[
            "operation",
            "wait",
            submit,
            "--project-id",
            project,
            "--timeout",
            "10m",
        ],
        630,
    )?;
    let mut paths = Vec::new();
    for (index, id) in resources(&result)?.into_iter().enumerate() {
        let temp = dir.join(format!("image-{index}.part"));
        let target = process_path(backend, &temp)?;
        call(
            &[
                "resource",
                "download",
                id,
                "--project-id",
                project,
                "--output",
                &target,
            ],
            120,
        )?;
        let reader = image::ImageReader::open(&temp)
            .and_then(|r| r.with_guessed_format())
            .map_err(|e| e.to_string())?;
        let ext = match reader.format() {
            Some(image::ImageFormat::Png) => "png",
            Some(image::ImageFormat::Jpeg) => "jpg",
            Some(image::ImageFormat::WebP) => "webp",
            _ => return Err("即梦画布下载结果不是支持的图片".into()),
        };
        reader.into_dimensions().map_err(|e| e.to_string())?;
        let path = temp.with_extension(ext);
        std::fs::rename(temp, &path).map_err(|e| e.to_string())?;
        paths.push(path.to_string_lossy().into_owned());
    }
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tasks::{TaskKind, TaskStatus};
    use serde_json::json;
    use std::cell::RefCell;

    #[test]
    fn directory_uses_image_ids_and_preserves_specs() {
        let data = json!({"items":[{"type":"image","model":"future","displayName":"新模型"},
            {"type":"audio","model":"music"},{"type":"image","model":"future"}]});
        let rows = catalog(&data).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "future");
        assert_eq!(rows[0].specs.as_ref().unwrap()["displayName"], "新模型");
        assert!(catalog(&json!({"items":[]})).is_err());
        assert!(resources(&json!({"resources":[{"state":"failed","resourceId":"x"}]})).is_err());
    }

    #[test]
    #[ignore = "requires a logged-in Dreamina Canvas account; read-only"]
    fn live_image_directory() {
        let backend = super::super::detect(KIND).unwrap().0;
        assert_eq!(logged_in(backend), Some(true));
        let ids = models().unwrap();
        println!(
            "{} image models, Seedream 5.5: {}",
            ids.len(),
            ids.iter().any(|m| m.id == "seedream_5.5")
        );
        assert!(ids.iter().all(|m| m.kind == ModelKind::Image));
    }

    fn test_quote(total: u64) -> Value {
        json!({"confirmable":true,"totalMaxCredits":total,"draftVersion":1,"items":[{"nodeId":"node_1"}],"consumptionSubject":{"kind":"personal"}})
    }

    fn test_task() -> Task {
        Task {
            id: "test".into(),
            kind: TaskKind::Image2Image,
            status: TaskStatus::Running,
            provider_id: "dreamina_canvas".into(),
            model: "seedream_5.5".into(),
            prompt: "test".into(),
            params: json!({"size":"1536x2048"}),
            reference_paths: vec!["reference.png".into()],
            result_paths: vec![],
            svg_paths: vec![],
            error: None,
            remote_id: None,
            attempts: 1,
            created_at: 0,
            updated_at: 0,
            started_at: None,
            canvas_log_hidden: false,
            transfer_details: None,
        }
    }

    #[test]
    fn cancellation_and_changed_quotes_never_authorize_or_run() {
        let root = super::super::RunDirectory::create().unwrap();
        for approved in [false, true] {
            let reads = std::cell::Cell::new(0);
            let mut task = test_task();
            task.kind = TaskKind::Text2Image;
            task.reference_paths.clear();
            task.params["dreaminaCanvasCreditCeiling"] = json!(1000);
            let err=run(Backend::Native,&task,&root.0,|amount,_,_|{
                assert_eq!(amount,0);
                Ok(approved)
            },|_|panic!("must not record submission"),||false,|args,_|{
                match args[1] {
                    "ls"=> Ok(json!({"items":[{"type":"image","model":"seedream_5.5","modes":[{"name":"t2i"}]}]})),
                    "create" if args[0]=="canvas"=>Ok(json!({"project":{"projectId":"project"}})),
                    "create"=>{assert!(!args.contains(&"--run"));Ok(json!({"node":{"nodeId":"node_1"}}))},
                    "quote"=>{let n=reads.get();reads.set(n+1);Ok(test_quote(n))},
                    _=>panic!("unexpected authorization or submission"),
                }
            }).unwrap_err();
            if approved {
                assert!(err.contains("变化"));
            } else {
                assert_eq!(err, CANCELLED_ERR);
            }
        }
        assert!(quote_total(&json!({}), "node_1").is_err());
        assert!(quote_total(&test_quote(4), "other").is_err());
    }

    #[test]
    fn simulated_submission_timeout_and_download() {
        let root = super::super::RunDirectory::create().unwrap();
        let mut task = test_task();
        let saved = RefCell::new(None);
        let err=run(Backend::Native,&task,&root.0,|credits,res,_|{assert_eq!((credits,res),(4,Some("1.5K")));Ok(true)},|s|{*saved.borrow_mut()=s.map(str::to_owned);Ok(())},||false,|args,_|{
            match args[0] {
                "model"=>Ok(json!({"items":[{"type":"image","model":"seedream_5.5","modes":[{"name":"i2i","flags":[{"flag":"--resolution","defaultValue":"1.5K"}]}]}]})),
                "canvas"=>Ok(json!({"project":{"projectId":"project"}})),
                "resource"=>Ok(json!({"resourceId":"resource_42"})),
                "node" if args[1]=="create"=>{
                    for value in ["res:resource_42","i2i","1.5K","3:4"] {assert!(args.contains(&value));}
                    assert!(!args.contains(&"--run"));
                    Ok(json!({"node":{"nodeId":"node_1"}}))
                },
                "node" if args[1]=="quote"=>Ok(test_quote(4)),
                "node" if args[1]=="confirm"=>{
                    assert!(args.windows(2).any(|p|p==["--credit-ceiling","4"]));
                    Ok(json!({"creditConfirmationToken":"approved","creditCeiling":4,"consumptionSubject":{"kind":"personal"}}))
                },
                "node" if args[1]=="run"=>{
                    assert!(args.contains(&"approved"));
                    Err("timeout".into())
                },
                _=>panic!("unexpected call")
            }
        }).unwrap_err();
        assert_eq!(err, "timeout");
        task.remote_id = saved.into_inner();
        let paths = run(
            Backend::Native,
            &task,
            &root.0,
            |_, _, _| panic!("duplicate approval"),
            |_| panic!("duplicate submission"),
            || false,
            |args, _| match args[0] {
                "operation" => Ok(json!({"resources":[{"resourceId":"result"}]})),
                "resource" => {
                    assert_eq!(args[1], "download");
                    image::RgbImage::new(2, 2)
                        .save_with_format(args.last().unwrap(), image::ImageFormat::Png)
                        .unwrap();
                    Ok(json!({}))
                }
                _ => panic!("resubmission"),
            },
        )
        .unwrap();
        assert!(paths[0].ends_with(".png"));
    }
}
