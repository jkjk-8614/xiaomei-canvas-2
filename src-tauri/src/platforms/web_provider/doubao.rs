use super::*;

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    Video,
}

#[derive(Deserialize)]
pub struct Selection {
    model: String,
    ratio: String,
    seconds: u8,
}

impl Selection {
    fn valid(&self, kind: Kind) -> bool {
        let prefix = match kind {
            Kind::Image => "Seedream ",
            Kind::Video => "Seedance ",
        };
        let valid_number = |x: &str| x.parse::<u8>().is_ok_and(|v| (1..=99).contains(&v));
        self.model.starts_with(prefix)
            && self.model.len() < 45
            && self
                .model
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b' ' | b'.'))
            && (self.ratio == "自动"
                || self
                    .ratio
                    .split_once(':')
                    .is_some_and(|(x, y)| valid_number(x) && valid_number(y)))
            && (4..=15).contains(&self.seconds)
    }
}

// The main window may request only typed options. No arbitrary script, URL or browser handle.
#[tauri::command]
pub async fn doubao_controls(
    app: AppHandle,
    kind: Kind,
    selection: Option<Selection>,
) -> AppResult<serde_json::Value> {
    if selection.as_ref().is_some_and(|s| !s.valid(kind)) {
        return Err(AppError::Invalid("豆包参数无效".into()));
    }
    if selection.is_some() {
        open_web_platform(app.clone(), Site::Doubao).await?;
    }
    #[cfg(windows)]
    {
        let _guard = ProfileOperation::start(Site::Doubao)?;
        let Some(page) = app.get_webview(&Site::Doubao.label()) else {
            return Ok(serde_json::Value::Null);
        };
        let evaluate = |step: &str| {
            let args = serde_json::json!({
                "kind":kind, "step":step,
                "model":selection.as_ref().map(|s| &s.model),
                "ratio":selection.as_ref().map(|s| &s.ratio),
                "seconds":selection.as_ref().map(|s| s.seconds)
            });
            let script = format!("({})({args})", include_str!("doubao.js"));
            let view = page.clone();
            async move {
                if view
                    .url()
                    .map_err(window_error)?
                    .origin()
                    .ascii_serialization()
                    != "https://www.doubao.com"
                {
                    return Ok(serde_json::Value::Null);
                }
                let result = crate::commerce_browser::eval_webview_json(view, &script)
                    .await
                    .map_err(|_| AppError::State("读取豆包页面失败，请检查内置窗口".into()))?;
                if result.len() > 8192 {
                    return Err(AppError::Invalid("豆包选项过多".into()));
                }
                Ok(serde_json::from_str(&result).unwrap_or_default())
            }
        };
        if selection.is_none() {
            return evaluate("scan").await;
        }
        let delay = || {
            tauri::async_runtime::spawn_blocking(|| {
                std::thread::sleep(std::time::Duration::from_millis(280))
            })
        };
        for step in [
            "mode", "models", "choose", "sizes", "ratio", "duration", "verify",
        ] {
            if step == "duration" && matches!(kind, Kind::Image) {
                continue;
            }
            let mut ready = false;
            let attempts = match step {
                "mode" => 40, // Allow initial WebView navigation and hydration.
                "duration" => 13, // Up to eleven slider steps, then verify.
                "models" => 18,
                _ => 5,
            };
            for _ in 0..attempts {
                if evaluate(step).await? == true {
                    ready = true;
                    break;
                }
                let _ = delay().await;
            }
            if !ready {
                let field = match step {
                    "mode" => "生成模式",
                    "models" | "choose" => "模型",
                    "sizes" | "ratio" => "画面比例",
                    "duration" => "视频时长",
                    _ => "最终参数",
                };
                return Err(AppError::Invalid(format!("豆包未能确认{field}，请在网页核对后生成")));
            }
            let _ = delay().await;
        }
        Ok(serde_json::Value::Bool(true))
    }
    #[cfg(not(windows))]
    Ok(serde_json::Value::Null)
}

#[cfg(test)]
#[test]
fn validates_options_by_media_type() {
    let mut input = Selection {
        model: "Seedance 2.0 Fast".into(),
        ratio: "16:9".into(),
        seconds: 10,
    };
    assert!(input.valid(Kind::Video));
    assert!(!input.valid(Kind::Image));
    input.ratio = "0:0".into();
    assert!(!input.valid(Kind::Video));
    input.ratio = "自动".into();
    input.seconds = 16;
    assert!(!input.valid(Kind::Video));
}
