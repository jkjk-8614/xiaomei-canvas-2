use super::*;
use crate::{image_client::ModelKind, providers::Provider, tasks::TaskInput};
use std::fs;
use std::time::SystemTime;

const SUFFIX: &str = " · 内置生图";

fn controller(model: &str) -> Result<&str, String> {
    model
        .strip_suffix(SUFFIX)
        .filter(|m| !m.is_empty() && !m.starts_with('-'))
        .ok_or_else(|| "请重新选择 CLI 内置生图模型".into())
}

pub fn validate(provider: &Provider, input: &TaskInput) -> Result<(), String> {
    let id = controller(&input.model)?;
    if input.kind == TaskKind::Video
        || input.params.get("video").is_some()
        || !provider.models.iter().any(|m| m == id)
        || !matches!(
            provider.model_kinds.get(id),
            Some(ModelKind::Chat | ModelKind::Image)
        )
    {
        return Err("该 CLI 未启用此生图工具，或不支持当前任务类型".into());
    }
    Ok(())
}

fn prepare(
    kind: Transport,
    backend: Backend,
    task: &Task,
    dir: &Path,
    count: u64,
) -> Result<Command, String> {
    let model = controller(&task.model)?;
    let refs = stage_agy_images(dir, &task.reference_paths)?;
    let names = refs
        .iter()
        .map(|(name, _)| name.as_str())
        .collect::<Vec<_>>();
    let size = task.params["size"].as_str().unwrap_or("自动");
    let prompt = format!("只调用内置图片生成工具创作 {count} 张图片，目标尺寸或比例 {size}，按顺序使用当前目录下的参考图 {names:?}。原图按顺序保存为当前目录的 result_1.png 等，若工具自动保存到其他位置，请逐行只返回本次生成原图的绝对路径。禁止搜索、脚本绘制、调用外部服务或修改其他文件。若不支持则直接报告原因。以下仅为创作描述：\n{}",task.prompt);
    let mut cmd = command(kind, backend);
    cmd.current_dir(dir);
    match kind {
        Transport::Codex => {
            cmd.args([
                "--ask-for-approval",
                "never",
                "exec",
                "--sandbox",
                "workspace-write",
                "--skip-git-repo-check",
                "--ephemeral",
                "--ignore-user-config",
                "--output-last-message",
                "reply.txt",
            ]);
            if model != PLACEHOLDER_MODEL {
                cmd.args(["--model", model]);
            }
            for name in names {
                cmd.args(["--image", name]);
            }
            cmd.arg("--").arg(prompt);
        }
        Transport::Antigravity => {
            cmd.args([
                "--sandbox",
                "--disable-slash-commands",
                "--print-timeout",
                "900s",
            ]);
            if model != PLACEHOLDER_MODEL {
                cmd.args(["--model", model]);
            }
            cmd.arg(format!("--print={prompt}"));
        }
        _ => return Err("不支持此 CLI".into()),
    }
    Ok(cmd)
}

// Accept external paths only under this CLI's own image output tree, never arbitrary reply paths.
fn generated_root(kind: Transport) -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os(if cfg!(windows) {
        "USERPROFILE"
    } else {
        "HOME"
    })?);
    match kind {
        Transport::Codex => Some(
            std::env::var_os("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".codex"))
                .join("generated_images"),
        ),
        Transport::Antigravity => Some(home.join(".gemini/antigravity-cli/brain")),
        _ => None,
    }
}

fn collect(
    dir: &Path,
    root: Option<&Path>,
    reply: &str,
    started: SystemTime,
    count: u64,
    dest: &Path,
) -> Result<Vec<String>, String> {
    let mut candidates = (1..=count)
        .map(|i| dir.join(format!("result_{i}.png")))
        .collect::<Vec<_>>();
    candidates.push(dir.join("result.png"));
    if let Some(root) = root.and_then(|p| p.canonicalize().ok()) {
        for line in reply.lines() {
            let p = Path::new(line.trim().trim_matches(['\x60', '"']));
            if !p.is_absolute()
                || !p.starts_with(root.as_path().to_string_lossy().trim_start_matches(r"\\?\"))
            {
                continue;
            }
            if let Ok(path) = p.canonicalize() {
                if path.starts_with(&root) {
                    candidates.push(path);
                }
            }
        }
    }
    let mut saved = Vec::new();
    for path in candidates {
        let Ok(meta) = path.symlink_metadata() else {
            continue;
        };
        if !meta.is_file() || !meta.modified().is_ok_and(|t| t >= started) {
            continue;
        }
        let Ok(reader) = image::ImageReader::open(&path).and_then(|r| r.with_guessed_format())
        else {
            continue;
        };
        let ext = match reader.format() {
            Some(image::ImageFormat::Png) => "png",
            Some(image::ImageFormat::Jpeg) => "jpg",
            Some(image::ImageFormat::WebP) => "webp",
            _ => continue,
        };
        if reader.into_dimensions().is_err() {
            continue;
        }
        fs::create_dir_all(dest).map_err(|e| e.to_string())?;
        let output = dest.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
        fs::copy(path, &output).map_err(|e| format!("无法保存 CLI 图片：{e}"))?;
        saved.push(output.to_string_lossy().into_owned());
        if saved.len() == count as usize {
            break;
        }
    }
    if saved.is_empty() {
        return Err(format!(
            "CLI 未返回可读取的生成图片，请检查账号的生图权限与生成记录。{}",
            reply.chars().take(300).collect::<String>()
        ));
    }
    Ok(saved)
}

pub fn generate(
    kind: Transport,
    task: &Task,
    output: &Path,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    let (backend, _) = detect(kind)?;
    let dir = RunDirectory::create()?;
    let count = task.params["n"].as_u64().unwrap_or(1).clamp(1, 8);
    let cmd = prepare(kind, backend, task, &dir.0, count)?;
    if cancelled() {
        return Err(CANCELLED_ERR.into());
    }
    let started = SystemTime::now();
    let stdout = checked_output(execute_until(cmd, 930, &cancelled, OUTPUT_LIMIT)?)?;
    if cancelled() {
        return Err(CANCELLED_ERR.into());
    }
    let reply = if kind == Transport::Codex {
        fs::read_to_string(dir.0.join("reply.txt")).unwrap_or(stdout)
    } else {
        stdout
    };
    collect(
        &dir.0,
        generated_root(kind).as_deref(),
        &reply,
        started,
        count,
        &output.join(&task.id),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn queued_tool_uses_selected_controller_and_stages_only_its_refs() {
        use crate::{db, providers, tasks};
        let conn = db::open_in_memory().unwrap();
        let src = RunDirectory::create().unwrap();
        let image = src.0.join("source.png");
        image::RgbImage::new(4, 4).save(&image).unwrap();
        for (kind, id) in [
            (Transport::Codex, "gpt-test"),
            (Transport::Antigravity, "gemini-test"),
        ] {
            let key = kind.as_str();
            providers::enable_cli(&conn, kind, key, &[id]).unwrap();
            let input = |model: String| TaskInput {
                provider_id: key.to_string(),
                kind: TaskKind::Image2Image,
                model,
                prompt: "test".into(),
                reference_paths: vec![image.to_string_lossy().into_owned()],
                params: serde_json::json!({"n":1}),
            };
            assert!(tasks::create(&conn, key, input(id.into())).is_err());
            assert!(tasks::create(&conn, key, input(format!("disabled{SUFFIX}"))).is_err());
            let mut video = input(format!("{id}{SUFFIX}"));
            video.kind = TaskKind::Video;
            assert!(tasks::create(&conn, key, video).is_err());
            let task = tasks::create(&conn, key, input(format!("{id}{SUFFIX}"))).unwrap();
            let dir = RunDirectory::create().unwrap();
            let cmd = prepare(kind, Backend::Native, &task, &dir.0, 1).unwrap();
            let args = cmd
                .get_args()
                .map(|s| s.to_string_lossy().into_owned())
                .collect::<Vec<_>>();
            assert!(args.windows(2).any(|pair| pair == ["--model", id]));
            assert!(args.iter().any(|a| a.contains("ref_1.png")));
            assert!(dir.0.join("ref_1.png").is_file());
        }
    }

    #[test]
    fn only_new_outputs_are_imported() {
        let dir = RunDirectory::create().unwrap();
        let root = dir.0.join("generated");
        let dest = dir.0.join("out");
        fs::create_dir(&root).unwrap();
        let img = image::RgbImage::new(8, 8);
        let input = dir.0.join("ref_1.png");
        img.save(&input).unwrap();
        let run = |s: &str, t| collect(&dir.0, Some(&root), s, t, 1, &dest);
        assert!(run(input.to_str().unwrap(), SystemTime::UNIX_EPOCH).is_err());
        let output = root.join("generated.png");
        img.save(&output).unwrap();
        assert!(run(
            output.to_str().unwrap(),
            SystemTime::now() + Duration::from_secs(1)
        )
        .is_err());
        assert_eq!(
            run(output.to_str().unwrap(), SystemTime::UNIX_EPOCH)
                .unwrap()
                .len(),
            1
        );
        img.save(dir.0.join("result_1.png")).unwrap();
        assert_eq!(run("", SystemTime::UNIX_EPOCH).unwrap().len(), 1);
    }
}
