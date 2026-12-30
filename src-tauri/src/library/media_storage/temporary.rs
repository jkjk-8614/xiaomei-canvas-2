use super::*;

const APP: &str = "https://xiaomei.6789image.cfd";
const SERVICE: &str = "https://comfy.6789image.cfd";
const ROUTE: &str = "/api/temp-media";
fn check_size(mime: &str, size: u64) -> AppResult<()> {
    let (kind, limit) = match mime.split_once('/') {
        Some(("video", _)) => ("视频", 250),
        Some(("audio", _)) => ("音频", 50),
        _ => ("图片", 25),
    };
    if size == 0 || size > limit * 1024 * 1024 {
        return Err(invalid(format!(
            "6789 {kind}不能为空，单个文件最大 {limit} MiB"
        )));
    }
    Ok(())
}

impl MediaUploader {
    pub(crate) fn supports_reference(&self, mime: &str) -> bool {
        self.config.provider != Provider::Temp6789
            || matches!(
                mime,
                "image/png"
                    | "image/jpeg"
                    | "image/webp"
                    | "video/mp4"
                    | "video/quicktime"
                    | "video/webm"
                    | "audio/mpeg"
                    | "audio/wav"
                    | "audio/mp4"
            )
    }
}

pub(super) fn upload_path(client: &Client, path: &Path, mime: &str) -> AppResult<String> {
    let file = fs::File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(invalid("请选择文件"));
    }
    let size = metadata.len();
    check_size(mime, size)?;
    // 只缓存用于格式检查的文件头，随后按原顺序流式发送。
    let mut reader = file.take(size);
    let mut header = vec![0; size.min(4096) as usize];
    reader.read_exact(&mut header)?;
    let ext = extension(mime, &header)?;
    let body = reqwest::blocking::Body::sized(Cursor::new(header).chain(reader), size);
    Ok(send_upload(client, mime, ext, body)?.to_string())
}

fn extension(mime: &str, bytes: &[u8]) -> AppResult<&'static str> {
    use image::ImageFormat::*;
    let ftyp = bytes.len() >= 12 && &bytes[4..8] == b"ftyp";
    match mime {
        "video/mp4" if ftyp => return Ok("mp4"),
        "audio/mp4" if ftyp => return Ok("m4a"),
        "video/quicktime"
            if ftyp || matches!(bytes.get(4..8), Some(b"moov" | b"mdat" | b"wide")) =>
        {
            return Ok("mov")
        }
        "video/webm"
            if bytes.starts_with(b"\x1a\x45\xdf\xa3")
                && bytes[..bytes.len().min(4096)]
                    .windows(4)
                    .any(|w| w == b"webm") =>
        {
            return Ok("webm")
        }
        "audio/mpeg"
            if bytes.starts_with(b"ID3")
                || matches!(bytes, [0xff, frame, ..] if frame & 0xe6 == 0xe2) =>
        {
            return Ok("mp3")
        }
        "audio/wav" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE") => {
            return Ok("wav")
        }
        _ => {}
    }
    match (mime, image::guess_format(bytes)) {
        ("image/png", Ok(Png)) => Ok("png"),
        ("image/jpeg", Ok(Jpeg)) => Ok("jpg"),
        ("image/webp", Ok(WebP)) => Ok("webp"),
        _ => Err(invalid(
            "6789 不支持此格式或文件已损坏，请确认文件内容与扩展名一致",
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
        return Err(invalid("6789 返回的文件链接已过期"));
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
        .ok_or_else(|| invalid("6789 返回的文件地址与临时图床不匹配"))?;
    Url::parse(&format!("{SERVICE}{ROUTE}/{name}.{ext}")).map_err(|_| invalid("临时文件地址无效"))
}

fn upload_request(
    client: &Client,
    mime: &str,
    body: impl Into<reqwest::blocking::Body>,
) -> reqwest::blocking::RequestBuilder {
    client
        .post(format!("{SERVICE}{ROUTE}"))
        .header("Origin", APP)
        .header("Content-Type", mime)
        .body(body)
}

pub(super) fn upload(client: &Client, mime: &str, bytes: Vec<u8>) -> AppResult<Url> {
    check_size(mime, bytes.len() as u64)?;
    let ext = extension(mime, &bytes)?;
    send_upload(client, mime, ext, bytes.into())
}

fn send_upload(
    client: &Client,
    mime: &str,
    ext: &str,
    body: reqwest::blocking::Body,
) -> AppResult<Url> {
    let request = upload_request(client, mime, body);
    let request = if mime.starts_with("video/") || mime.starts_with("audio/") {
        request.timeout(Duration::from_secs(600))
    } else {
        request
    };
    let response = request
        .send()
        .map_err(|_| invalid("无法确认 6789 上传结果，请检查网络和应用授权"))?;
    if !response.status().is_success() {
        let code = response.status().as_u16();
        let reason = match code {
            401 | 403 => "请联系 6789 确认小美画布已加入白名单，或切换到自有公网",
            413 => "文件超过服务端大小限制",
            415 => "文件格式或内容不受支持",
            429 => "上传频率过高，请稍后再试",
            507 => "临时存储空间不足",
            _ => "请联系服务方",
        };
        return Err(invalid(format!("6789 上传失败（HTTP {code}），{reason}")));
    }
    let receipt = serde_json::from_reader(response.take(65536))
        .map_err(|_| invalid("6789 未返回有效的文件信息"))?;
    let url = direct_url(receipt, ext)?;
    let check = client
        .head(url.clone())
        .header("Cache-Control", "no-store")
        .send()
        .map_err(|_| invalid("文件可能已上传，无法确认 6789 直链可读"))?;
    let content_type = check
        .headers()
        .get("Content-Type")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .unwrap_or_default();
    if check.status() != 200 || !content_type.trim().eq_ignore_ascii_case(mime) {
        return Err(invalid("6789 直链无法公开读取或文件类型不匹配"));
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "需要 ffmpeg 和网络，会向 6789 上传自动生成的纯色视频与静音音频"]
    fn live_temp6789_media_roundtrip() {
        let uploader = MediaUploader::new(
            StorageConfig {
                provider: Provider::Temp6789,
                endpoint: String::new(),
                bucket: String::new(),
                public_base_url: String::new(),
                api_folder: String::new(),
                asset_prefix: String::new(),
            },
            Credentials::default(),
        )
        .unwrap();
        let mut failures = Vec::new();
        for (ext, mime) in [
            ("mp4", "video/mp4"),
            ("wav", "audio/wav"),
            ("mov", "video/quicktime"),
            ("webm", "video/webm"),
            ("mp3", "audio/mpeg"),
            ("m4a", "audio/mp4"),
        ] {
            let source = if mime.starts_with("video/") {
                "color=blue:s=64x64:r=10"
            } else {
                "anullsrc=r=44100:cl=mono"
            };
            let path =
                std::env::temp_dir().join(format!("temp6789-{}.{ext}", uuid::Uuid::new_v4()));
            let status = std::process::Command::new("ffmpeg")
                .args([
                    "-nostdin", "-v", "error", "-f", "lavfi", "-i", source, "-t", "1",
                ])
                .arg(&path)
                .status()
                .unwrap();
            assert!(status.success());
            let original = fs::read(&path).unwrap();
            let result = uploader.upload_file(&path, mime, false);
            fs::remove_file(&path).unwrap();
            match result {
                Ok(url) => {
                    assert!(url.starts_with(SERVICE));
                    let data = uploader
                        .client
                        .get(url)
                        .send()
                        .and_then(|r| r.error_for_status())
                        .and_then(|r| r.bytes())
                        .map_err(|e| e.without_url())
                        .expect("下载测试素材失败");
                    assert!(data.as_ref() == original.as_slice(), "{ext} 回读不一致");
                    println!("{ext} verified {} bytes", data.len());
                }
                Err(err) => failures.push(format!("{ext}: {err}")),
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }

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
    fn checks_image_content() {
        let png = b"\x89PNG\r\n\x1a\n";
        assert_eq!(extension("image/png", png).unwrap(), "png");
        assert!(extension("image/jpeg", png).is_err());
        assert!(extension("image/png", &[]).is_err());
    }

    #[test]
    fn enforces_each_media_size_limit() {
        for (mime, mib) in [("image/png", 25), ("audio/wav", 50), ("video/mp4", 250)] {
            let max = mib * 1024 * 1024;
            assert!(check_size(mime, 0).is_err());
            assert!(check_size(mime, max).is_ok());
            assert!(check_size(mime, max + 1).is_err());
        }
    }

    #[test]
    fn checks_video_and_audio_headers_and_receipts() {
        let cases: &[(&str, &str, &[u8])] = &[
            ("video/mp4", "mp4", b"\0\0\0\x18ftypisom"),
            ("video/quicktime", "mov", b"\0\0\0\x14ftypqt  "),
            ("video/webm", "webm", b"\x1a\x45\xdf\xa3\x42\x82\x84webm"),
            ("audio/mpeg", "mp3", b"ID3\x04"),
            ("audio/wav", "wav", b"RIFF\0\0\0\0WAVE"),
            ("audio/mp4", "m4a", b"\0\0\0\x18ftypM4A "),
        ];
        for &(mime, ext, data) in cases {
            assert_eq!(extension(mime, data).unwrap(), ext);
            assert!(extension(mime, b"invalid media").is_err());
            let path = format!("{ROUTE}/{}.{ext}", "b".repeat(48));
            let receipt = Receipt {
                url: format!("{APP}{path}"),
                expires: None,
            };
            assert_eq!(
                direct_url(receipt, ext).unwrap().as_str(),
                format!("{SERVICE}{path}")
            );
        }
        assert!(extension("audio/aac", b"\xff\xf1").is_err());
        assert!(extension("video/x-matroska", b"\x1a\x45\xdf\xa3").is_err());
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
