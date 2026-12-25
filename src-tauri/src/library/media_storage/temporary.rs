use super::*;

const APP: &str = "https://xiaomei.6789image.cfd";
const SERVICE: &str = "https://comfy.6789image.cfd";
const ROUTE: &str = "/api/temp-media";
const LIMIT: u64 = 25 * 1024 * 1024;

impl MediaUploader {
    pub(crate) fn supports_reference(&self, mime: &str) -> bool {
        self.config.provider != Provider::Temp6789 || mime.starts_with("image/")
    }
}

pub(super) fn upload_path(client: &Client, path: &Path, mime: &str) -> AppResult<String> {
    let file = fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(invalid("请选择图片文件"));
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut bytes)?;
    Ok(upload(client, mime, bytes)?.to_string())
}

fn extension(mime: &str, bytes: &[u8]) -> AppResult<&'static str> {
    if bytes.is_empty() || bytes.len() as u64 > LIMIT {
        return Err(invalid("6789 仅支持 25 MiB 以内的非空图片"));
    }
    use image::ImageFormat::*;
    match (mime, image::guess_format(bytes)) {
        ("image/png", Ok(Png)) => Ok("png"),
        ("image/jpeg", Ok(Jpeg)) => Ok("jpg"),
        ("image/webp", Ok(WebP)) => Ok("webp"),
        _ => Err(invalid(
            "6789 仅支持 PNG、JPEG、WebP，请确认文件内容与扩展名一致",
        )),
    }
}

#[derive(Deserialize)]
struct Receipt {
    url: String,
    #[serde(rename = "expiresAt")]
    expires: Option<String>,
}

fn direct_url(receipt: Receipt, ext: &str) -> AppResult<Url> {
    if receipt
        .expires
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .is_some_and(|time| time <= Utc::now())
    {
        return Err(invalid("6789 返回的图片链接已过期"));
    }
    // 部分响应使用应用域名。只提取文件名，始终在固定服务域名上验证。
    let name = [SERVICE, APP]
        .into_iter()
        .find_map(|host| receipt.url.strip_prefix(&format!("{host}{ROUTE}/")))
        .and_then(|name| name.strip_suffix(&format!(".{ext}")))
        .filter(|id| {
            id.len() == 48
                && id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
        .ok_or_else(|| invalid("6789 返回的图片地址与临时图床不匹配"))?;
    Url::parse(&format!("{SERVICE}{ROUTE}/{name}.{ext}")).map_err(|_| invalid("临时图片地址无效"))
}

fn upload_request(
    client: &Client,
    mime: &str,
    bytes: Vec<u8>,
) -> reqwest::blocking::RequestBuilder {
    client
        .post(format!("{SERVICE}{ROUTE}"))
        .header("Origin", APP)
        .header("Content-Type", mime)
        .body(bytes)
}

pub(super) fn upload(client: &Client, mime: &str, bytes: Vec<u8>) -> AppResult<Url> {
    let ext = extension(mime, &bytes)?;
    let response = upload_request(client, mime, bytes)
        .send()
        .map_err(|_| invalid("无法确认 6789 上传结果，请检查网络和应用授权"))?;
    if !response.status().is_success() {
        let code = response.status().as_u16();
        let reason = match code {
            401 | 403 => "请联系 6789 确认小美画布已加入白名单，或切换到自有公网",
            413 => "图片超过服务端大小限制",
            415 => "图片格式或内容不受支持",
            429 => "上传频率过高，请稍后再试",
            507 => "临时存储空间不足",
            _ => "请联系服务方",
        };
        return Err(invalid(format!("6789 上传失败（HTTP {code}），{reason}")));
    }
    let receipt = serde_json::from_reader(response.take(65536))
        .map_err(|_| invalid("6789 未返回有效的图片信息"))?;
    let url = direct_url(receipt, ext)?;
    let check = client
        .head(url.clone())
        .header("Cache-Control", "no-store")
        .send()
        .map_err(|_| invalid("图片可能已上传，无法确认 6789 直链可读"))?;
    let content_type = check
        .headers()
        .get("Content-Type")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .unwrap_or_default();
    if check.status() != 200 || !content_type.trim().eq_ignore_ascii_case(mime) {
        return Err(invalid("6789 直链无法公开读取或图片类型不匹配"));
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_request_uses_builtin_origin_and_raw_body() {
        let request = upload_request(&Client::new(), "image/png", vec![1, 2, 3])
            .build()
            .unwrap();
        assert_eq!(request.method(), reqwest::Method::POST);
        assert_eq!(
            request.url().as_str(),
            "https://comfy.6789image.cfd/api/temp-media"
        );
        assert_eq!(request.headers()["Origin"], "https://xiaomei.6789image.cfd");
        assert_eq!(request.headers()["Content-Type"], "image/png");
        assert_eq!(request.body().unwrap().as_bytes().unwrap(), &[1, 2, 3]);
    }

    #[test]
    fn checks_image_content_and_limits() {
        let png = b"\x89PNG\r\n\x1a\n";
        assert_eq!(extension("image/png", png).unwrap(), "png");
        assert!(extension("image/jpeg", png).is_err());
        assert!(extension("image/png", &[]).is_err());
        assert!(extension("image/png", &vec![0; LIMIT as usize + 1]).is_err());
    }

    #[test]
    fn accepts_only_service_paths_and_live_links() {
        let path = format!("{ROUTE}/{}.jpg", "a".repeat(48));
        let parse = |url, expires| direct_url(Receipt { url, expires }, "jpg");
        for host in [APP, SERVICE] {
            assert_eq!(
                parse(format!("{host}{path}"), None).unwrap().as_str(),
                format!("{SERVICE}{path}")
            );
        }
        for url in [
            format!("https://other.example{path}"),
            format!("{APP}{path}?x"),
            format!("{APP}{path}.png"),
            format!("{APP}{ROUTE}/a.jpg"),
        ] {
            assert!(parse(url, None).is_err());
        }
        assert!(parse(format!("{APP}{path}"), Some("2000-01-01T00:00:00Z".into())).is_err());
    }
}
