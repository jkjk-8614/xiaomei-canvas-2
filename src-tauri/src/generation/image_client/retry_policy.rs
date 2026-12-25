use super::*;

fn is_safety_or_auth_error(status: u16, body_lower: &str) -> bool {
    if matches!(status, 401 | 402 | 403 | 429) {
        return true;
    }
    [
        "content_policy_violation",
        "moderation_blocked",
        "prohibited_content",
        "safety_block",
        "invalid_api_key",
        "insufficient_quota",
    ]
    .iter()
    .any(|needle| body_lower.contains(needle))
}

pub(super) fn is_parameter_unsupported_error(status: u16, raw_body: &str) -> bool {
    if !matches!(status, 400 | 422) {
        return false;
    }
    let lower = raw_body.to_ascii_lowercase();
    if is_safety_or_auth_error(status, &lower) {
        return false;
    }
    if [
        "not supported model",
        "unsupported model",
        "unsupported endpoint",
        "unknown route",
        "invalid endpoint",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
    {
        return false;
    }
    [
        "请求参数不受支持",
        "参数不受支持",
        "不支持的参数",
        "不支持该参数",
        "参数无效",
        "参数错误",
        "分辨率不支持",
        "尺寸不支持",
        "unsupported parameter",
        "invalid parameter",
        "unknown parameter",
        "unrecognized request argument",
        "invalid_request_error",
        "invalid size",
        "unsupported size",
        "invalid quality",
        "does not support",
    ]
    .iter()
    .any(|needle| lower.contains(needle) || raw_body.contains(needle))
}

pub(super) fn is_fallback_http_error(status: u16, raw_body: &str, gemini_preferred: bool) -> bool {
    let lower = raw_body.to_ascii_lowercase();
    if is_safety_or_auth_error(status, &lower) {
        return false;
    }
    if matches!(status, 404 | 405 | 501) {
        return true;
    }
    if gemini_preferred && matches!(status, 400 | 422 | 500 | 502 | 503) {
        return true;
    }
    if status == 400 || status == 422 {
        if is_parameter_unsupported_error(status, raw_body) {
            return true;
        }
        return [
            "not supported model for image generation",
            "use an imagen or configured gemini image model",
            "not supported for",
            "unsupported endpoint",
            "unsupported model",
            "does not support image",
            "invalid endpoint",
            "unknown route",
            "unknown url",
            "images/edits",
            "images/generations",
            "generatecontent",
            "only supports chat",
            "use /v1/chat/completions",
            "use /v1beta/models",
        ]
        .iter()
        .any(|needle| lower.contains(needle));
    }
    false
}

pub(super) fn should_retry_gemini_without_image_config(err: &ProtocolError) -> bool {
    if err.status != Some(400) {
        return false;
    }
    let lower = err.raw_body.to_ascii_lowercase();
    [
        "imageconfig",
        "image_config",
        "imagesize",
        "image_size",
        "aspectratio",
        "aspect_ratio",
        "unknown name",
        "invalid json payload",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}
