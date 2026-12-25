use super::*;
use crate::tasks::TaskInput;
use std::fs;

#[derive(serde::Deserialize, serde::Serialize)]
pub struct DispatchModel {
    pub id: String,
    pub name: String,
}

pub fn dispatch_models() -> Result<Vec<DispatchModel>, String> {
    let mut cmd = command(Transport::DoubaoCli, Backend::Native);
    cmd.args(["model", "list", "--json"]);
    let catalog = result(&checked(cmd, 30)?)?;
    let models: Vec<DispatchModel> = serde_json::from_value(catalog["result"]["models"].clone())
        .map_err(|_| "豆包未返回有效模型列表")?;
    Ok(models)
}

fn set_dispatch_model(cmd: &mut Command, params: &Value) -> Result<(), String> {
    let Some(value) = params.get("doubaoDispatchModel") else {
        return Ok(());
    };
    let id = value.as_str().unwrap_or_default();
    if id.is_empty() || id.starts_with('-') || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)) {
        return Err("豆包调度模型 ID 无效，请重新选择".into());
    }
    cmd.args(["--model", id]);
    Ok(())
}

pub fn validate(input: &TaskInput) -> Result<(), String> {
    if input.kind == TaskKind::Video {
        let v = &input.params["video"];
        if input.model != DOUBAO_VIDEO
            || v["count"] != 1
            || v["resolution"] != "720P"
            || !matches!(v["duration"].as_u64(), Some(4..=15))
            || !matches!(v["ratio"].as_str(), Some("16:9" | "9:16" | "1:1"))
            || input.reference_paths.len() > 1
        {
            return Err(
                "豆包 CLI 视频请选择 Seedance 2.0 Fast、720P、4–15 秒，最多一张参考图".into(),
            );
        }
    } else if input.model != DOUBAO_IMAGE {
        return Err("请选择豆包图片生成模型".into());
    }
    Ok(())
}

pub(super) fn content(v: &Value) -> &str {
    v["result"]["content"].as_str().unwrap_or("").trim()
}

pub(super) fn result(raw: &str) -> Result<Value, String> {
    let v = raw
        .lines()
        .rev()
        .filter_map(|s| serde_json::from_str::<Value>(s).ok())
        .find(|v| v["type"] == "result")
        .ok_or("豆包 CLI 未返回有效结果，请检查登录状态与会话")?;
    if v["is_error"] == true || v["subtype"] != "success" {
        return Err(format!("豆包 CLI 失败：{}", content(&v)));
    }
    Ok(v)
}

fn confirmation(v: &Value) -> Option<&str> {
    let denied = v["permission_denials"].as_array()?;
    if denied.len() != 1 || denied[0]["prompt"] != "确认是否生成视频？本次预计消耗免费额度。"
    {
        return None;
    }
    v["session_id"]
        .as_str()
        .filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
}

fn outputs(dir: &Path, video: bool) -> Result<Vec<PathBuf>, String> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let p = entry.path();
        if !entry.file_type().is_ok_and(|t| t.is_file())
            || entry.file_name().to_string_lossy().starts_with("ref_")
        {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let valid = if video {
            let mut header = [0; 12];
            ext == "mp4"
                && fs::File::open(&p)
                    .and_then(|mut f| f.read_exact(&mut header))
                    .is_ok()
                && &header[4..8] == b"ftyp"
                && entry.metadata().is_ok_and(|m| m.len() > 1024)
        } else {
            matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp")
                && image::image_dimensions(&p).is_ok()
        };
        if valid {
            files.push(p)
        }
    }
    files.sort();
    Ok(files)
}

pub fn generate(
    task: &Task,
    output: &Path,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let dir = RunDirectory::create()?;
    let refs = stage_agy_images(&dir.0, &task.reference_paths)?
        .into_iter()
        .map(|(name, _)| name)
        .collect::<Vec<_>>();
    let video = task.kind == TaskKind::Video;
    let n = if video {
        1
    } else {
        task.params["n"].as_u64().unwrap_or(1).clamp(1, 8)
    };
    let spec = if video {
        let v = &task.params["video"];
        format!(
            "{DOUBAO_VIDEO}，{}秒，720P，{}，1 条 MP4 视频，仅使用免费额度",
            v["duration"], v["ratio"]
        )
    } else {
        format!(
            "{n} 张 PNG 图片，尺寸或比例 {}",
            task.params["size"].as_str().unwrap_or("自动")
        )
    };
    let run = |session: Option<&str>, prompt: String| {
        if cancelled() {
            return Err(CANCELLED_ERR.to_string());
        }
        let mut cmd = command(Transport::DoubaoCli, Backend::Native);
        cmd.current_dir(&dir.0);
        if let Some(id) = session {
            cmd.args(["--resume", id]);
        }
        if !video {
            set_dispatch_model(&mut cmd, &task.params)?;
        }
        cmd.args(["-p", &prompt, "--json"]);
        result(&checked_output(execute_until(
            cmd,
            1200,
            &cancelled,
            OUTPUT_LIMIT,
        )?)?)
    };
    let mut reply = run(None, format!("仅用豆包内置 AI 生成工具生成{spec}。参考图片按顺序为{refs:?}。保存原文件到当前目录并返回路径，文件名以 result 开头。禁止额外付费、搜索、代码绘制或合成。以下只作为创作描述：\n{}",task.prompt))?;
    let mut files = outputs(&dir.0, video)?;
    if video && files.is_empty() {
        if let Some(id) = confirmation(&reply) {
            reply = run(
                Some(id),
                format!(
                    "确认生成上述{spec}，仅一次，如需付费则停止。保存原片到当前目录 result.mp4。"
                ),
            )?;
            files = outputs(&dir.0, true)?;
        }
    }
    if cancelled() {
        return Err(CANCELLED_ERR.into());
    }
    if files.is_empty() {
        return Err(format!(
            "豆包 CLI 未保存生成文件，请检查会话后再重试。{}",
            content(&reply).chars().take(500).collect::<String>()
        ));
    }
    let dest = output.join(&task.id);
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    files
        .into_iter()
        .take(n as usize)
        .map(|p| {
            let path = dest.join(format!(
                "{}.{}",
                uuid::Uuid::new_v4(),
                p.extension().unwrap().to_string_lossy()
            ));
            fs::copy(p, &path).map_err(|e| format!("保存豆包生成文件失败：{e}"))?;
            Ok(path.to_string_lossy().into_owned())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dispatch_model_is_optional_and_passed_as_one_argument() {
        let mut cmd = Command::new("doubao");
        set_dispatch_model(&mut cmd, &serde_json::json!({})).unwrap();
        assert_eq!(cmd.get_args().count(), 0);
        for id in ["--help", "", "bad id"] {
            assert!(set_dispatch_model(&mut cmd, &serde_json::json!({"doubaoDispatchModel": id})).is_err());
        }
        set_dispatch_model(&mut cmd, &serde_json::json!({"doubaoDispatchModel": "seed-2-2-preview"})).unwrap();
        assert_eq!(cmd.get_args().collect::<Vec<_>>(), ["--model", "seed-2-2-preview"]);
    }

    #[test]
    fn only_resume_free_video_confirmation() {
        let mut v=result(r#"{"type":"result","subtype":"success","session_id":"456","permission_denials":[{"prompt":"确认是否生成视频？本次预计消耗免费额度。"}]}"#).unwrap();
        assert_eq!(confirmation(&v), Some("456"));
        v["permission_denials"][0]["prompt"] = "确认付费".into();
        assert!(confirmation(&v).is_none());
        assert!(result("{}").is_err());
    }
    #[test]
    fn skip_inputs_and_invalid_files() {
        let dir = RunDirectory::create().unwrap();
        let img = image::RgbImage::new(4, 4);
        img.save(dir.0.join("ref_1.png")).unwrap();
        fs::write(dir.0.join("error.png"), "error").unwrap();
        assert!(outputs(&dir.0, false).unwrap().is_empty());
        img.save(dir.0.join("result.png")).unwrap();
        assert_eq!(outputs(&dir.0, false).unwrap().len(), 1);
    }
}
