use crate::tasks::Task;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};
static LOCAL: OnceLock<PathBuf> = OnceLock::new();
pub fn init(local: PathBuf) {
    let _ = LOCAL.set(local);
}

fn ratio(size: &str) -> Result<&'static str, String> {
    let (w, h) = size
        .split_once('x')
        .and_then(|(w, h)| Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?)))
        .ok_or("Flow 需要明确的画面比例")?;
    let r = w as f64 / h as f64;
    for (name, target) in [
        ("8:1", 8.),
        ("1:8", 1. / 8.),
        ("4:1", 4.),
        ("1:4", 1. / 4.),
        ("21:9", 21. / 9.),
        ("2:3", 2. / 3.),
        ("3:2", 3. / 2.),
        ("5:4", 5. / 4.),
        ("4:5", 4. / 5.),
        ("1:1", 1.),
        ("16:9", 16. / 9.),
        ("9:16", 9. / 16.),
        ("4:3", 4. / 3.),
        ("3:4", 3. / 4.),
    ] {
        if (r / target - 1.).abs() < 0.025 {
            return Ok(name);
        }
    }
    Err("请在画布中选择 Flow 支持的画面比例".into())
}

fn acquire_browser(cancelled: &impl Fn() -> bool) -> Result<std::fs::File, String> {
    let local = LOCAL.get().ok_or("Flow 未初始化")?;
    std::fs::create_dir_all(local).map_err(|e| e.to_string())?;
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(local.join("flow.lock"))
        .map_err(|e| e.to_string())?;
    loop {
        if cancelled() {
            return Err("已取消".into());
        }
        match lock.try_lock() {
            Ok(()) => break,
            Err(std::fs::TryLockError::WouldBlock) => {
                std::thread::sleep(Duration::from_millis(400))
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(lock)
}

pub fn generate(
    app: &tauri::AppHandle,
    task: &Task,
    dir: &Path,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let _lock = acquire_browser(&cancelled)?;
    let dir = dir.join(&task.id);
    let settings = if task.kind == crate::tasks::TaskKind::Video {
        let v = video_input(&task.provider_id, &task.model, &task.prompt, &task.reference_paths, &task.params)?;
        json!({"model":v.model,"ratio":v.ratio,"resolution":v.resolution,"duration":v.duration,"mode":v.mode,"count":v.count,"video":true})
    } else {
        let size = ratio(task.params["size"].as_str().unwrap_or("1024x1024"))?;
        let mut settings = json!({"model":task.model,"ratio":size,"count":task.params["n"].as_u64().unwrap_or(1),"video":false});
        if task.model == "Nano Banana 3" {
            let options = &task.params["flowImage"];
            let resolution = options["resolution"].as_str().unwrap_or("2K");
            let thinking = options["thinking"].as_str().unwrap_or("medium");
            if !matches!(resolution, "1K" | "2K") || !matches!(thinking, "low" | "medium" | "high") {
                return Err("请检查 Flow 分辨率和思考等级".into());
            }
            settings["resolution"] = json!(resolution);
            settings["thinking"] = json!(thinking);
        }
        settings
    };
    crate::web_provider::flow::run(app, task, &dir, settings, cancelled)
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInput {
    provider_id: String,
    model: String,
    prompt: String,
    mode: String,
    ratio: String,
    duration: u8,
    resolution: String,
    count: u8,
    refs: Vec<String>,
}

impl VideoInput {
    fn validate(&self) -> Result<(), String> {
        if self.prompt.trim().is_empty()
            || self.model != "Omni 1.2 Flash"
            || !matches!(self.ratio.as_str(), "16:9" | "9:16")
            || !matches!(self.resolution.as_str(), "360P" | "720P")
            || !(3..=15).contains(&self.duration)
            || !(1..=4).contains(&self.count)
        {
            return Err("请检查 Flow 视频提示词、模型、比例、清晰度、时长和数量".into());
        }
        if self.refs.iter().any(|p| {
            !matches!(
                Path::new(p)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .as_deref(),
                Some("png" | "jpg" | "jpeg" | "webp" | "gif")
            )
        }) {
            return Err("Flow 视频参考素材仅支持图片文件".into());
        }
        match self.mode.as_str() {
            "frames" if (1..=2).contains(&self.refs.len()) => Ok(()),
            "ingredients" if self.refs.len() <= 10 => Ok(()),
            "ingredients" => Err("Flow 素材参考最多支持 10 张图片".into()),
            _ => Err("帧模式需要首帧，可选尾帧".into()),
        }
    }
}

pub(crate) fn video_input(
    provider: &str,
    model: &str,
    prompt: &str,
    refs: &[String],
    params: &Value,
) -> Result<VideoInput, String> {
    let settings = &params["video"];
    let input: VideoInput = serde_json::from_value(json!({
        "providerId":provider,"model":model,"prompt":prompt,"refs":refs,
        "mode":settings["mode"],"ratio":settings["ratio"],"count":settings["count"],
        "resolution":settings["resolution"],"duration":settings["duration"]
    }))
    .map_err(|_| "请检查 Flow 视频参数")?;
    input.validate()?;
    Ok(input)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn flow_ratios() {
        assert_eq!(ratio("576x1024").unwrap(), "9:16");
        assert_eq!(ratio("1365x1024").unwrap(), "4:3");
        assert!(ratio("0x0").is_err());
        assert_eq!(ratio("1536x1024").unwrap(), "3:2");
        assert_eq!(ratio("3504x432").unwrap(), "8:1");
        assert_eq!(ratio("432x3504").unwrap(), "1:8");
        assert_eq!(ratio("1024x1280").unwrap(), "4:5");
        assert!(ratio("2000x1000").is_err());
    }

    #[test]
    fn video_settings_reject_invalid_requests_before_connecting() {
        let mut job: VideoInput = serde_json::from_value(json!({
          "providerId":"flow","model":"Omni 1.2 Flash","prompt":"test","mode":"ingredients",
          "ratio":"16:9","resolution":"720P","duration":8,"count":4,"refs":[]
        }))
        .unwrap();
        assert!(job.validate().is_ok());
        job.mode = "frames".into();
        assert!(job.validate().is_err());
        job.refs.push("first.png".into());
        assert!(job.validate().is_ok());
        job.refs.push("clip.mp4".into());
        assert!(job.validate().is_err());
        job.refs.pop();
        job.mode = "ingredients".into();
        job.refs = vec!["a.png".into(); 11];
        assert!(job.validate().is_err());
        job.refs.truncate(10);
        assert!(job.validate().is_ok());
        job.count = 5;
        assert!(job.validate().is_err());
    }
}
