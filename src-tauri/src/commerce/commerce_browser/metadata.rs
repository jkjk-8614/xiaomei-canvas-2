use super::*;

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn extract_tag_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let needle = attr_name.as_bytes();
    let mut i = 0;
    while i + needle.len() < bytes.len() {
        if &bytes[i..i + needle.len()] == needle {
            let before_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
            let mut j = i + needle.len();
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if before_ok && j < bytes.len() && bytes[j] == b'=' {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j >= tag.len() {
                    return None;
                }
                let quote = bytes[j];
                if quote == b'"' || quote == b'\'' {
                    let start = j + 1;
                    if let Some(rel_end) = tag[start..].find(quote as char) {
                        return Some(decode_html_entities(&tag[start..start + rel_end]));
                    }
                } else {
                    let start = j;
                    let end = tag[start..]
                        .find(|c: char| c.is_ascii_whitespace() || c == '>')
                        .map_or(tag.len(), |rel| start + rel);
                    return Some(decode_html_entities(&tag[start..end]));
                }
            }
        }
        i += 1;
    }
    None
}

fn extract_title_tag(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start_tag = lower.find("<title")?;
    let content_start = lower[start_tag..].find('>')? + start_tag + 1;
    let content_end = lower[content_start..].find("</title>")? + content_start;
    let raw = html.get(content_start..content_end)?;
    let decoded = decode_html_entities(raw);
    (!decoded.is_empty()).then_some(decoded)
}

fn push_unique_image(base: &Url, raw: &str, out: &mut Vec<String>) {
    if out.len() >= MAX_META_IMAGES {
        return;
    }
    let cleaned = raw.trim();
    if cleaned.is_empty()
        || cleaned.starts_with("data:")
        || cleaned.to_ascii_lowercase().ends_with(".svg")
    {
        return;
    }
    let resolved = if cleaned.starts_with("//") {
        Url::parse(&format!("{}:{cleaned}", base.scheme())).ok()
    } else {
        base.join(cleaned).ok()
    };
    let Some(url) = resolved else {
        return;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return;
    }
    let href = url.to_string();
    if !out.contains(&href) {
        out.push(href);
    }
}

pub(super) fn extract_page_meta(base_url: &Url, html: &str) -> CommercePageMeta {
    let taobao_item = matches!(
        base_url.host_str(),
        Some("detail.tmall.com" | "detail.tmall.hk" | "item.taobao.com")
    ) && base_url.path().eq_ignore_ascii_case("/item.htm");
    let mut og_title = None;
    let mut og_desc = None;
    let mut meta_desc = None;
    let mut images = Vec::new();

    let mut rest = html;
    while let Some(open) = rest.find('<') {
        rest = &rest[open + 1..];
        let Some(close) = rest.find('>') else {
            break;
        };
        let tag = &rest[..close];
        rest = &rest[close + 1..];

        let trimmed = tag.trim_start();
        let lower_prefix = trimmed.get(..5).unwrap_or(trimmed).to_ascii_lowercase();
        if lower_prefix.starts_with("meta")
            && trimmed
                .as_bytes()
                .get(4)
                .is_some_and(u8::is_ascii_whitespace)
        {
            let key = extract_tag_attr(trimmed, "property")
                .or_else(|| extract_tag_attr(trimmed, "name"))
                .unwrap_or_default()
                .to_ascii_lowercase();
            let content = extract_tag_attr(trimmed, "content").unwrap_or_default();
            if content.is_empty() {
                continue;
            }
            match key.as_str() {
                "og:title" | "twitter:title" if og_title.is_none() => og_title = Some(content),
                "og:description" | "twitter:description" if og_desc.is_none() => {
                    og_desc = Some(content)
                }
                "description" if meta_desc.is_none() => meta_desc = Some(content),
                "og:image" | "twitter:image" => push_unique_image(base_url, &content, &mut images),
                _ => {}
            }
        } else if lower_prefix.starts_with("img")
            && !taobao_item
            && trimmed
                .as_bytes()
                .get(3)
                .is_some_and(u8::is_ascii_whitespace)
            && images.len() < MAX_META_IMAGES
        {
            for attr in ["data-src", "data-ks-lazyload", "src"] {
                if let Some(src) = extract_tag_attr(trimmed, attr) {
                    if !src.is_empty() {
                        push_unique_image(base_url, &src, &mut images);
                        break;
                    }
                }
            }
        }
    }

    let title = og_title
        .or_else(|| extract_title_tag(html))
        .unwrap_or_default();
    let description = og_desc.or(meta_desc).unwrap_or_default();

    CommercePageMeta {
        url: base_url.to_string(),
        title,
        description,
        images,
    }
}

#[tauri::command]
pub async fn commerce_fetch_page_meta(app: AppHandle, url: String) -> AppResult<CommercePageMeta> {
    let development = app.config().build.dev_url.clone();
    let parsed_url = Url::parse(&url)
        .ok()
        .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
        .ok_or_else(|| AppError::Invalid("仅支持提取公网 HTTP/HTTPS 商品网页信息".into()))?;

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommercePageMeta> {
        let client = crate::network::blocking()
            .timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::limited(5))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
            .build()
            .map_err(|err| AppError::State(format!("初始化网页提取客户端失败：{err}")))?;

        let response = client
            .get(parsed_url.clone())
            .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
            .send()
            .map_err(|err| AppError::State(format!("拉取商品网页失败：{err}")))?;

        let final_url = response.url().clone();
        if !is_public_fetch_url(&final_url, None) {
            return Err(AppError::Invalid("目标跳转地址不允许访问".into()));
        }

        let mut buf = Vec::with_capacity(64 * 1024);
        response
            .take(MAX_FETCH_HTML_BYTES as u64)
            .read_to_end(&mut buf)
            .map_err(|err| AppError::State(format!("读取商品网页内容失败：{err}")))?;

        let html = String::from_utf8_lossy(&buf);
        Ok(extract_page_meta(&final_url, &html))
    })
    .await
    .map_err(|err| AppError::State(format!("网页提取任务中断：{err}")))?
}
