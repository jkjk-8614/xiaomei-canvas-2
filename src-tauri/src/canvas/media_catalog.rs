use super::*;
use serde_json::Value;

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MediaModel {
    id: String,
    voices: Vec<String>,
    speed: Option<[f64; 2]>,
    instructions: bool,
    chinese: bool,
    wav: bool,
}

fn names(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() < 180)
        .take(1500)
        .map(str::to_owned)
        .collect()
}
fn parse(data: &Value, operation: &str, router: bool) -> AppResult<Vec<MediaModel>> {
    let items = data["data"]
        .as_array()
        .or_else(|| data.as_array())
        .ok_or_else(|| invalid("模型目录不可用"))?;
    let mut models = Vec::new();
    for m in items {
        let Some(id) = m["id"]
            .as_str()
            .or_else(|| m.as_str())
            .filter(|id| !id.is_empty() && id.len() < 180 && !id.contains("://"))
        else {
            continue;
        };
        let mut entry = MediaModel {
            id: id.into(),
            voices: vec![],
            speed: None,
            instructions: false,
            chinese: false,
            wav: false,
        };
        if router {
            let speech = operation == "speech";
            let Some(out) = m["output_modalities"].as_array().and_then(|a| {
                a.iter()
                    .find(|o| o["type"] == if speech { "speech" } else { "transcription" })
            }) else {
                continue;
            };
            let params = &out["supported_parameters"];
            entry.chinese = names(&out["languages"]).iter().any(|l| l.starts_with("zh"));
            if speech {
                entry.voices = names(&params["voice"]["values"]);
                let formats = names(&params["response_format"]["values"]);
                entry.wav = !formats.iter().any(|f| f == "mp3");
                if entry.voices.is_empty() || (entry.wav && !formats.iter().any(|f| f == "wav")) {
                    continue;
                }
                entry.instructions = params.get("instructions").is_some();
                if let (Some(a), Some(b)) = (
                    params["speed"]["min"].as_f64(),
                    params["speed"]["max"].as_f64(),
                ) {
                    if a <= 1. && b >= 1. {
                        entry.speed = Some([a.max(0.25), b.min(4.)])
                    }
                }
            } else if params["response_format"]["values"].is_array()
                && !names(&params["response_format"]["values"])
                    .iter()
                    .any(|f| f == "json")
            {
                continue;
            }
        }
        models.push(entry)
    }
    Ok(models)
}

fn fetch(base: &str, key: &str, operation: &str) -> AppResult<Vec<MediaModel>> {
    let prefix = crate::image_client::api_prefix(base);
    let router = prefix == "https://openrouter.ai/api/v1";
    let path = match (router, operation) {
        (true, "speech") => "audio/speech/models",
        (true, "transcribe") => "audio/transcriptions/models",
        (true, _) => return Ok(vec![]),
        (false, _) => "models",
    };
    let response = crate::network::blocking()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(16))
        .build()
        .and_then(|c| c.get(format!("{prefix}/{path}")).bearer_auth(key).send())
        .map_err(|_| invalid("无法获取平台模型，请检查网络"))?;
    if !response.status().is_success() {
        return Err(invalid(&format!(
            "获取模型失败，HTTP {}",
            response.status().as_u16()
        )));
    }
    let value: Value = serde_json::from_reader(response.take(16 * 1024 * 1024))
        .map_err(|_| invalid("模型目录格式错误"))?;
    parse(&value, operation, router)
}

#[tauri::command]
pub async fn canvas_media_models(
    state: State<'_, AppState>,
    provider_id: String,
    operation: String,
) -> AppResult<Vec<MediaModel>> {
    let provider = {
        let db = lock(&state)?;
        providers::get(&db, &provider_id)?
    };
    if provider.transport != Transport::Http {
        return Err(invalid("请选择 HTTP 平台"));
    }
    worker(move || {
        let key = provider
            .active_key()
            .ok_or_else(|| invalid("请先在 API 设置中保存密钥"))?;
        fetch(&provider.base_url, &key, &operation)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_audio() {
        let wav = serde_json::json!([{"id":"voice","output_modalities":[{"type":"speech","supported_parameters":{"voice":{"values":["A"]},"response_format":{"values":["pcm","wav"]}}}]}]);
        assert!(parse(&wav, "speech", true).unwrap()[0].wav);
        let data = serde_json::json!({"data":[{"id":"speech","output_modalities":[{"type":"speech","languages":["zh"],"supported_parameters":{"voice":{"values":["A"]},"speed":{"min":0.7,"max":1.2},"response_format":{"values":["mp3"]}}}]},{"id":"pcm","output_modalities":[{"type":"speech"}]},{"id":"asr","output_modalities":[{"type":"transcription"}]}]});
        let models = parse(&data, "speech", true).unwrap();
        assert_eq!(models.len(), 1);
        assert!(models[0].chinese);
        assert_eq!(models[0].speed, Some([0.7, 1.2]));
        assert_eq!(parse(&data, "transcribe", true).unwrap()[0].id, "asr");
    }
}
