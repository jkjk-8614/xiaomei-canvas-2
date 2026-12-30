use super::*;

#[derive(Deserialize)]
struct ModelsEnvelope {
    data: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    id: String,
    architecture: Option<ModelArchitecture>,
    #[serde(default)]
    supported_endpoint_types: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct ModelArchitecture {
    output_modalities: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelKind {
    Image,
    Chat,
    Video,
    Other,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct DiscoveredModel {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub specs: Option<serde_json::Value>,
    pub id: String,
    pub kind: ModelKind,
}

pub(crate) fn is_media_service(id: &str) -> bool {
    let full = id.trim().to_ascii_lowercase();
    let short = full.rsplit('/').next().unwrap_or(&full);
    matches!(short, "video-dub" | "video-dubbing" | "video-depth" | "video-depth-anything")
        || short.split(|c: char| !c.is_ascii_alphanumeric()).any(|word| matches!(word, "music" | "voice"))
}

fn model_kind_with_endpoints(id: &str, outputs: &[String], endpoints: &[String]) -> ModelKind {
    use ModelKind::*;

    if is_media_service(id) {
        return Other;
    }

    for (modality, kind) in [("video", Video), ("image", Image), ("text", Chat)] {
        if outputs.iter().any(|output| output.eq_ignore_ascii_case(modality)) {
            return kind;
        }
    }
    if !outputs.is_empty() {
        return Other;
    }

    let endpoint_lower: Vec<String> = endpoints.iter().map(|e| e.to_ascii_lowercase()).collect();
    if endpoint_lower.iter().any(|e| e.contains("video")) {
        return Video;
    }
    if endpoint_lower.iter().any(|e| e.contains("image") || e.contains("mj") || e.contains("midjourney")) {
        return Image;
    }

    let full = id.trim().to_ascii_lowercase();
    let short = full.rsplit('/').next().unwrap_or(&full);
    let words: Vec<_> = short
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let has_word = |needle: &str| words.contains(&needle);
    let has_any_word = |list: &[&str]| list.iter().any(|w| has_word(w));
    let has_any_sub = |list: &[&str]| list.iter().any(|sub| short.contains(sub));

    if has_any_word(&[
        "embedding", "embeddings", "embed", "rerank", "reranker", "moderation",
        "tts", "whisper", "transcribe", "transcription", "realtime", "asr",
        "speech", "audio", "suno", "udio", "bge",
    ]) {
        return Other;
    }

    if has_any_word(&["video", "i2v", "t2v", "s2v", "v2v", "gen3", "gen4", "pika", "luma", "vidu", "sora", "veo", "kling", "hailuo", "pixverse", "mochi", "happyhorse", "inkling", "happywan", "magi2", "omnihuman"])
        || short.contains("minimax-h3")
        // A Runway generation marker must start a token (e.g. not in imagen-4).
        || ["gen-3", "gen-4"].iter().any(|marker| {
            short.match_indices(marker).any(|(i, _)| i == 0 || !short.as_bytes()[i - 1].is_ascii_alphanumeric())
        })
        || has_any_sub(&["seedance", "cogvideo", "runway", "wan2.", "wan-2", "wan2_", "wan3.", "wan-3", "wan3_", "wanx-video", "hunyuan-video", "jimeng-video", "minimax-video", "muse-video", "ray-2", "magi-2", "h3-highspeed", "lib-video"])
    {
        return Video;
    }

    if has_any_word(&["image", "images", "img", "flux", "imagen", "mj", "midjourney", "sdxl", "sd3", "kolors", "ideogram", "recraft", "kontext", "cogview", "wanx", "hidream", "bagel", "dalle", "jimeng"])
        || has_any_word(&["imagen3", "imagen4"])
        || has_any_sub(&["dall-e", "stable-diffusion", "seedream", "nano-banana", "banana", "sd-3", "gpt-image", "qwen-image", "z-image", "ernie-irag"])
    {
        return Image;
    }

    if has_any_word(&[
        "gpt", "chatgpt", "claude", "gemini", "deepseek", "qwen", "qwq", "llama",
        "mistral", "mixtral", "grok", "glm", "kimi", "moonshot", "doubao",
        "o1", "o3", "o4", "gemma", "phi", "yi", "baichuan", "hunyuan", "ernie",
        "minimax", "abab", "sonar", "step", "internlm", "nemotron", "nova", "command",
    ]) || ["gpt-", "chatgpt-", "claude", "gemini", "deepseek", "qwen", "llama", "mistral", "grok", "glm-", "kimi", "doubao", "o1", "o3", "o4"]
        .iter().any(|prefix| short.starts_with(prefix))
    {
        return Chat;
    }
    Other
}

pub fn model_kind(id: &str, outputs: &[String]) -> ModelKind {
    model_kind_with_endpoints(id, outputs, &[])
}

pub fn models_endpoint(base_url: &str) -> String {
    format!("{}/models", api_prefix(base_url))
}

pub fn fetch_models(base_url: &str, api_key: &str) -> Result<Vec<DiscoveredModel>, String> {
    let client = crate::network::blocking()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let resp = client
        .get(models_endpoint(base_url))
        .bearer_auth(api_key)
        .send()
        .map_err(|e| {
            if e.is_timeout() {
                "拉取模型超时，请重试。".to_string()
            } else {
                format!("请求模型列表失败，请检查请求地址和网络连接。{e}")
            }
        })?;
    let status = resp.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 | 403 => format!("模型接口返回 {status}，请检查 API Key 和模型访问权限。"),
            404 => "找不到模型列表接口（404），请检查平台的请求地址。".into(),
            _ => format!("模型接口返回 {status}，请稍后重试。"),
        });
    }
    let text = resp.text().map_err(|e| format!("读取模型列表失败：{e}"))?;
    parse_models(&text)
}

pub(super) fn parse_models(text: &str) -> Result<Vec<DiscoveredModel>, String> {
    let env: ModelsEnvelope =
        serde_json::from_str(text).map_err(|_| "平台未返回有效的模型列表，请检查请求地址。".to_string())?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for model in &env.data {
        let id = model.id.trim();
        if !id.is_empty() && !id.chars().any(|c| matches!(c, '\n' | '\r' | ','))
            && seen.insert(id)
        {
            let outputs = model.architecture.as_ref()
                .and_then(|architecture| architecture.output_modalities.as_deref())
                .unwrap_or_default();
            let endpoints = model.supported_endpoint_types.as_deref().unwrap_or_default();
            out.push(DiscoveredModel { specs: None, id: id.into(), kind: model_kind_with_endpoints(id, outputs, endpoints) });
        }
    }
    Ok(out)
}

#[test]
fn separates_video_processing_from_generation() {
    for id in ["video-dub", "video-dubbing", "video-depth", "vendor/VIDEO-DEPTH-ANYTHING"] {
        assert_eq!(model_kind(id, &[]), ModelKind::Other);
        assert_eq!(model_kind_with_endpoints(id, &["video".into()], &["video".into()]), ModelKind::Other);
    }
    assert_eq!(model_kind_with_endpoints("custom", &[], &["video".into()]), ModelKind::Video);
}

#[test]
fn distinguishes_imagen_from_video_generation_markers() {
    for id in ["google/imagen-3.0-fast-generate-001", "Imagen-4", "imagen4.0"] {
        assert_eq!(model_kind(id, &[]), ModelKind::Image, "{id}");
    }
    for id in ["gen-3-alpha", "custom_gen-4.5", "gen4.5"] {
        assert_eq!(model_kind(id, &[]), ModelKind::Video, "{id}");
    }
    assert_eq!(model_kind("imagen-4", &["video".into()]), ModelKind::Video);
}
