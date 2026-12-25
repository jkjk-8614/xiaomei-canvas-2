use super::*;
use base64::engine::general_purpose::STANDARD;
use std::collections::BTreeSet;

const PAGE_SIZE: &str = "64";
const R2_DELETE_BATCH_SIZE: usize = 1_000;
const MAX_GALLERY_DOWNLOAD_BYTES: u64 = 50 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryImage {
    key: String,
    url: String,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryPage {
    provider: Provider,
    provider_name: &'static str,
    location: String,
    storage_id: String,
    images: Vec<GalleryImage>,
    next_cursor: Option<String>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryDeletion {
    deleted_keys: Vec<String>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename = "Delete")]
struct R2DeleteRequest<'a> {
    #[serde(rename = "@xmlns")]
    xmlns: &'static str,
    #[serde(rename = "Object")]
    objects: Vec<R2DeleteObject<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct R2DeleteObject<'a> {
    key: &'a str,
}

#[derive(Deserialize)]
struct R2DeleteResult {
    #[serde(rename = "$value", default)]
    entries: Vec<R2DeleteEntry>,
}

#[derive(Deserialize)]
enum R2DeleteEntry {
    Deleted {
        #[serde(rename = "Key")]
        key: String,
    },
    Error {
        #[serde(rename = "Code")]
        code: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct S3Listing {
    #[serde(default)]
    contents: Vec<S3Object>,
    next_continuation_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct S3Object {
    key: String,
    size: u64,
}

#[derive(Deserialize)]
struct CloudinaryListing {
    resources: Vec<CloudinaryImage>,
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
struct CloudinaryImage {
    public_id: String,
    format: Option<String>,
    secure_url: Option<String>,
    #[serde(default)]
    bytes: u64,
}

#[derive(Deserialize)]
struct QiniuLine {
    item: Option<QiniuObject>,
    #[serde(default)]
    marker: String,
}

#[derive(Deserialize)]
struct QiniuObject {
    key: String,
    fsize: u64,
    #[serde(default, rename = "mimeType")]
    mime_type: String,
}

#[tauri::command]
pub async fn list_media_storage_images(
    state: State<'_, AppState>,
    cursor: Option<String>,
) -> AppResult<GalleryPage> {
    let state = state.inner().clone();
    worker(move || {
        let uploader = active_uploader(&state, true)?
            .ok_or_else(|| invalid("请先在资产管理设置中保存图床配置"))?;
        let cursor = cursor.as_deref().filter(|cursor| !cursor.is_empty());
        let (images, next_cursor) = match uploader.config.provider {
            Provider::R2 | Provider::AlibabaOss => uploader.list_s3_images(cursor)?,
            Provider::Cloudinary => uploader.list_cloudinary_images(cursor)?,
            Provider::Qiniu => uploader.list_qiniu_images(cursor)?,
            Provider::Temp6789 => return Err(invalid("6789 临时图床不支持浏览历史图片")),
        };
        Ok(GalleryPage {
            provider: uploader.config.provider,
            provider_name: uploader.config.provider.label(),
            storage_id: gallery_storage_id(&uploader.config),
            location: uploader.config.bucket,
            images,
            next_cursor: next_cursor
                .filter(|next| !next.is_empty() && Some(next.as_str()) != cursor),
        })
    })
    .await
}

fn gallery_upload_mime(path: &Path, bytes: &[u8]) -> AppResult<&'static str> {
    use image::ImageFormat;
    let format = image::guess_format(bytes)
        .map_err(|_| invalid("无法识别图片格式"))?;
    if !matches!(format, ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP)
        || ImageFormat::from_path(path).ok() != Some(format)
    {
        return Err(invalid("请选择扩展名与内容一致的 PNG、JPEG 或 WebP 图片"));
    }
    Ok(format.to_mime_type())
}

#[tauri::command]
pub async fn upload_media_storage_image(
    state: State<'_, AppState>,
    storage_id: String,
    path: String,
) -> AppResult<GalleryImage> {
    let state = state.inner().clone();
    worker(move || {
        let uploader = active_uploader(&state, true)?
            .ok_or_else(|| invalid("请先在资产管理设置中保存图床配置"))?;
        if uploader.config.provider == Provider::Temp6789
            || gallery_storage_id(&uploader.config) != storage_id
        {
            return Err(invalid("图床配置已变更，请刷新列表后重新选择图片"));
        }
        let path = Path::new(&path);
        let bytes = MediaUploader::read_upload(path)?;
        let mime = gallery_upload_mime(path, &bytes)?;
        let size = bytes.len() as u64;
        let (key, url) = uploader.upload_bytes(path, mime, true, bytes)?;
        Ok(GalleryImage { key, url, size })
    })
    .await
}

#[tauri::command]
pub async fn delete_media_storage_images(
    state: State<'_, AppState>,
    storage_id: String,
    keys: Vec<String>,
) -> AppResult<GalleryDeletion> {
    let state = state.inner().clone();
    worker(move || {
        let uploader = active_uploader(&state, true)?
            .ok_or_else(|| invalid("请先在资产管理设置中保存图床配置"))?;
        if gallery_storage_id(&uploader.config) != storage_id {
            return Err(invalid("图床配置已变更，请刷新列表后重新选择图片"));
        }
        if uploader.config.provider != Provider::R2 {
            return Err(invalid("图床图片删除目前支持 Cloudflare R2"));
        }
        if keys.is_empty()
            || keys
                .iter()
                .any(|key| !image_key(key) || !valid_object_key(key))
        {
            return Err(invalid("请选择有效的图床图片"));
        }

        let keys = keys
            .into_iter()
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        let mut outcome = GalleryDeletion::default();
        for batch in keys.chunks(R2_DELETE_BATCH_SIZE) {
            match uploader.delete_r2_images(batch) {
                Ok(result) => {
                    outcome.deleted_keys.extend(result.deleted_keys);
                    outcome.error = outcome.error.or(result.error);
                }
                Err(error) => {
                    outcome.error = Some(error.to_string());
                    break;
                }
            }
        }
        Ok(outcome)
    })
    .await
}

#[tauri::command]
pub async fn download_media_storage_image(
    state: State<'_, AppState>,
    url: String,
) -> AppResult<String> {
    let state = state.inner().clone();
    worker(move || {
        let uploader = active_uploader(&state, true)?
            .ok_or_else(|| invalid("请先在资产管理设置中保存图床配置"))?;
        let target = validate_gallery_download_url(&uploader.config, &url)?;
        let cache_dir = state.0.data_dir.join("media-storage-cache");
        fs::create_dir_all(&cache_dir)?;

        let hash_full = format!("{:x}", Sha256::digest(target.as_str().as_bytes()));
        let stem = &hash_full[..24];
        for ext in ["png", "jpg", "webp", "gif", "bmp", "avif"] {
            let candidate = cache_dir.join(format!("{stem}.{ext}"));
            if candidate.is_file() {
                return Ok(candidate.to_string_lossy().into_owned());
            }
        }

        let response = uploader
            .client
            .get(target.clone())
            .send()
            .map_err(|_| invalid("无法下载图床图片，请检查网络连接"))?;
        let status = response.status().as_u16();
        if !(200..=299).contains(&status) {
            return Err(invalid(format!("下载图床图片失败（HTTP {status}）")));
        }

        let mut bytes = Vec::new();
        response
            .take(MAX_GALLERY_DOWNLOAD_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| invalid("读取图床图片数据失败"))?;
        if bytes.is_empty() || bytes.len() as u64 > MAX_GALLERY_DOWNLOAD_BYTES {
            return Err(invalid("图床图片大小超出限制（最大 50 MB）"));
        }

        let ext = detect_image_extension(&bytes, target.path())?;
        let dest = cache_dir.join(format!("{stem}.{ext}"));
        let tmp = cache_dir.join(format!("{stem}.{ext}.tmp"));
        fs::write(&tmp, &bytes)?;
        if fs::rename(&tmp, &dest).is_err() {
            let _ = fs::remove_file(&tmp);
            if !dest.is_file() {
                fs::write(&dest, &bytes)?;
            }
        }
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
}

fn validate_gallery_download_url(config: &StorageConfig, raw: &str) -> AppResult<Url> {
    let target = https_url(raw.trim(), "图床图片地址")?;
    let host = target
        .host_str()
        .ok_or_else(|| invalid("图床图片地址缺少主机名"))?
        .to_ascii_lowercase();
    if config.provider == Provider::Cloudinary {
        if host == "res.cloudinary.com" || host.ends_with(".cloudinary.com") {
            return Ok(target);
        }
        if !config.public_base_url.trim().is_empty() {
            let base = https_url(&config.public_base_url, "图床公开访问地址")?;
            if base
                .host_str()
                .is_some_and(|allowed| allowed.eq_ignore_ascii_case(&host))
            {
                return Ok(target);
            }
        }
        return Err(invalid("只能下载当前已配置图床内的图片"));
    }
    let base = https_url(&config.public_base_url, "图床公开访问地址")?;
    if !base
        .host_str()
        .is_some_and(|allowed| allowed.eq_ignore_ascii_case(&host))
    {
        return Err(invalid("只能下载当前已配置图床内的图片"));
    }
    Ok(target)
}

fn detect_image_extension(bytes: &[u8], path: &str) -> AppResult<&'static str> {
    if let Ok(format) = image::guess_format(bytes) {
        return match format {
            image::ImageFormat::Png => Ok("png"),
            image::ImageFormat::Jpeg => Ok("jpg"),
            image::ImageFormat::WebP => Ok("webp"),
            image::ImageFormat::Gif => Ok("gif"),
            image::ImageFormat::Bmp => Ok("bmp"),
            image::ImageFormat::Avif => Ok("avif"),
            _ => Err(invalid("图床返回的文件不是画布支持的图片格式")),
        };
    }
    let ext = path
        .rsplit('/')
        .next()
        .and_then(|name| name.rsplit_once('.'))
        .map(|(_, e)| e.to_ascii_lowercase());
    match ext.as_deref() {
        Some("png") => Ok("png"),
        Some("jpg" | "jpeg") => Ok("jpg"),
        Some("webp") => Ok("webp"),
        Some("gif") => Ok("gif"),
        _ => Err(invalid("图床返回的文件不是有效的图片")),
    }
}

fn gallery_storage_id(config: &StorageConfig) -> String {
    let location = format!(
        "{}\n{}\n{}",
        config.provider.label(),
        config.endpoint,
        config.bucket
    );
    format!("{:x}", Sha256::digest(location))
}

impl MediaUploader {
    fn delete_r2_images(&self, keys: &[String]) -> AppResult<GalleryDeletion> {
        let body = r2_delete_body(keys)?;
        let endpoint = https_url(&self.config.endpoint, "图床端点")?;
        let host = endpoint.host_str().unwrap_or_default();
        let uri = format!("/{}", self.config.bucket);
        let now = Utc::now();
        let payload = format!("{:x}", Sha256::digest(body.as_bytes()));
        let checksum = STANDARD.encode(<md5::Md5 as md5::Digest>::digest(body.as_bytes()));
        let auth = r2_auth(
            &self.credentials,
            host,
            "POST",
            &uri,
            "delete=",
            &payload,
            Some(&checksum),
            now,
        );
        let response = self
            .client
            .post(format!(
                "{}{uri}?delete=",
                endpoint.as_str().trim_end_matches('/')
            ))
            .header("x-amz-date", timestamp(now))
            .header("x-amz-content-sha256", payload)
            .header("authorization", auth)
            .header("content-type", "application/xml")
            .header("content-md5", checksum)
            .body(body)
            .send()
            .map_err(|_| invalid("无法确认 Cloudflare R2 的删除结果，请检查网络并刷新列表"))?;

        let status = response.status().as_u16();
        match status {
            200..=299 => {}
            401 | 403 => return Err(invalid(r2_delete_permission_error())),
            429 => return Err(invalid("Cloudflare R2 请求达到限额，请稍后重试")),
            _ => {
                return Err(invalid(format!(
                    "Cloudflare R2 删除请求失败（HTTP {status}），请刷新列表后重试"
                )));
            }
        }
        let body = response
            .text()
            .map_err(|_| invalid("无法读取 Cloudflare R2 的删除结果，请刷新列表"))?;
        parse_r2_delete_result(&body, keys)
    }

    fn list_s3_images(
        &self,
        cursor: Option<&str>,
    ) -> AppResult<(Vec<GalleryImage>, Option<String>)> {
        let query = list_query(cursor);
        let now = Utc::now();
        let endpoint = https_url(&self.config.endpoint, "图床端点")?;
        let host = endpoint.host_str().unwrap_or_default();
        let response = match self.config.provider {
            Provider::R2 => {
                let uri = format!("/{}", self.config.bucket);
                let payload = format!("{:x}", Sha256::digest([]));
                let auth = r2_auth(
                    &self.credentials,
                    host,
                    "GET",
                    &uri,
                    &query,
                    &payload,
                    None,
                    now,
                );
                self.client
                    .get(format!(
                        "{}{uri}?{query}",
                        endpoint.as_str().trim_end_matches('/')
                    ))
                    .header("x-amz-date", timestamp(now))
                    .header("x-amz-content-sha256", payload)
                    .header("authorization", auth)
                    .send()
            }
            Provider::AlibabaOss => {
                let region =
                    oss_region(host).ok_or_else(|| invalid("阿里云 OSS 端点缺少有效的区域"))?;
                let bucket = &self.config.bucket;
                let uri = format!("/{bucket}/");
                let auth = oss_auth(&self.credentials, region, "GET", &uri, &query, None, now);
                self.client
                    .get(format!("https://{bucket}.{host}/?{query}"))
                    .header("x-oss-date", timestamp(now))
                    .header("x-oss-content-sha256", "UNSIGNED-PAYLOAD")
                    .header("authorization", auth)
                    .send()
            }
            _ => unreachable!("only S3 and OSS listings use XML"),
        };
        let body = listing_response(response, self.config.provider)?
            .text()
            .map_err(|_| invalid("无法读取图床返回的图片列表"))?;
        parse_s3_listing(&body, &self.config.public_base_url)
    }

    fn list_cloudinary_images(
        &self,
        cursor: Option<&str>,
    ) -> AppResult<(Vec<GalleryImage>, Option<String>)> {
        let mut request = self
            .client
            .get(format!(
                "https://api.cloudinary.com/v1_1/{}/resources/image/upload",
                self.config.bucket
            ))
            .basic_auth(
                &self.credentials.access_key,
                Some(&self.credentials.secret_key),
            )
            .query(&[("max_results", PAGE_SIZE)]);
        if let Some(cursor) = cursor {
            request = request.query(&[("next_cursor", cursor)]);
        }
        let listing: CloudinaryListing = listing_response(request.send(), self.config.provider)?
            .json()
            .map_err(|_| invalid("无法读取 Cloudinary 返回的图片列表"))?;
        let images = listing
            .resources
            .into_iter()
            .filter_map(|image| {
                let url = https_url(image.secure_url.as_deref()?, "Cloudinary 图片地址").ok()?;
                let key = match image.format {
                    Some(format) => format!("{}.{format}", image.public_id),
                    None => image.public_id,
                };
                Some(GalleryImage {
                    key,
                    url: url.to_string(),
                    size: image.bytes,
                })
            })
            .collect();
        Ok((images, listing.next_cursor))
    }

    fn list_qiniu_images(
        &self,
        cursor: Option<&str>,
    ) -> AppResult<(Vec<GalleryImage>, Option<String>)> {
        let mut url = Url::parse("https://rsf.qiniuapi.com/v2/list").expect("fixed Qiniu endpoint");
        url.query_pairs_mut()
            .append_pair("bucket", &self.config.bucket)
            .append_pair("limit", PAGE_SIZE);
        if let Some(cursor) = cursor {
            url.query_pairs_mut().append_pair("marker", cursor);
        }
        let signing = format!("{}?{}\n", url.path(), url.query().unwrap_or_default());
        let key = hmac::Key::new(
            hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY,
            self.credentials.secret_key.as_bytes(),
        );
        let signature = URL_SAFE.encode(hmac::sign(&key, signing.as_bytes()).as_ref());
        let auth = format!("QBox {}:{signature}", self.credentials.access_key);
        let response = self
            .client
            .get(url)
            .header("content-type", "application/x-www-form-urlencoded")
            .header("authorization", auth)
            .send();
        let body = listing_response(response, self.config.provider)?
            .text()
            .map_err(|_| invalid("无法读取七牛云返回的图片列表"))?;
        parse_qiniu_listing(&body, &self.config.public_base_url)
    }
}

fn r2_delete_body(keys: &[String]) -> AppResult<String> {
    quick_xml::se::to_string(&R2DeleteRequest {
        xmlns: "http://s3.amazonaws.com/doc/2006-03-01/",
        objects: keys.iter().map(|key| R2DeleteObject { key }).collect(),
    })
    // A literal carriage return is normalized to a line feed by XML parsers.
    .map(|xml| xml.replace('\r', "&#13;"))
    .map_err(|_| invalid("无法生成 Cloudflare R2 图片删除请求"))
}

fn r2_delete_permission_error() -> &'static str {
    "Cloudflare R2 拒绝删除，请检查当前密钥是否有此存储桶的对象读写权限"
}

fn parse_r2_delete_result(body: &str, keys: &[String]) -> AppResult<GalleryDeletion> {
    let result: R2DeleteResult = quick_xml::de::from_str(body)
        .map_err(|_| invalid("无法读取 Cloudflare R2 的删除结果，请刷新列表"))?;
    let requested = keys.iter().collect::<BTreeSet<_>>();
    let mut deleted = BTreeSet::new();
    let mut error = None;
    for entry in result.entries {
        match entry {
            R2DeleteEntry::Deleted { key } if requested.contains(&key) => {
                deleted.insert(key);
            }
            R2DeleteEntry::Error { code } if code == "AccessDenied" => {
                error = Some(r2_delete_permission_error().to_owned());
            }
            R2DeleteEntry::Error { code } => {
                error.get_or_insert_with(|| format!("Cloudflare R2 返回 {code}，请刷新列表后重试"));
            }
            R2DeleteEntry::Deleted { .. } => {}
        }
    }
    if deleted.len() < keys.len() && error.is_none() {
        error = Some("Cloudflare R2 未确认部分图片的删除结果，请刷新列表".to_owned());
    }
    Ok(GalleryDeletion {
        deleted_keys: deleted.into_iter().collect(),
        error,
    })
}

fn list_query(cursor: Option<&str>) -> String {
    let settings = format!("list-type=2&max-keys={PAGE_SIZE}");
    match cursor {
        Some(cursor) => format!(
            "continuation-token={}&{settings}",
            encode_key(cursor).replace('/', "%2F")
        ),
        None => settings,
    }
}

fn listing_response(
    response: reqwest::Result<Response>,
    provider: Provider,
) -> AppResult<Response> {
    let name = provider.label();
    let response = response.map_err(|err| {
        if err.is_timeout() {
            invalid(format!("读取 {name} 图片超时，请刷新重试"))
        } else {
            invalid(format!("无法连接 {name}，请检查网络和图床配置"))
        }
    })?;
    let status = response.status().as_u16();
    match status {
        200..=299 => Ok(response),
        401 | 403 => Err(invalid(format!(
            "{name} 拒绝读取图片列表（HTTP {status}），请检查密钥和列出对象的权限"
        ))),
        429 => Err(invalid(format!("{name} 的读取请求达到限额，请稍后刷新"))),
        _ => Err(invalid(format!(
            "读取 {name} 图片列表失败（HTTP {status}），请检查图床配置"
        ))),
    }
}

fn parse_s3_listing(
    body: &str,
    public_base_url: &str,
) -> AppResult<(Vec<GalleryImage>, Option<String>)> {
    let listing: S3Listing =
        quick_xml::de::from_str(body).map_err(|_| invalid("图床返回的对象列表格式无效"))?;
    let images = listing
        .contents
        .into_iter()
        .filter(|object| image_key(&object.key))
        .filter_map(|object| public_image(public_base_url, object.key, object.size))
        .collect();
    Ok((images, listing.next_continuation_token))
}

fn parse_qiniu_listing(
    body: &str,
    public_base_url: &str,
) -> AppResult<(Vec<GalleryImage>, Option<String>)> {
    let mut images = Vec::new();
    let mut marker = None;
    for line in body.lines().filter(|line| !line.trim().is_empty()) {
        let entry: QiniuLine =
            serde_json::from_str(line).map_err(|_| invalid("七牛云返回的对象列表格式无效"))?;
        marker = Some(entry.marker);
        if let Some(item) = entry.item
            && (item.mime_type.starts_with("image/") || image_key(&item.key))
            && let Some(image) = public_image(public_base_url, item.key, item.fsize)
        {
            images.push(image);
        }
    }
    Ok((images, marker))
}

fn image_key(key: &str) -> bool {
    let filename = key.rsplit('/').next().unwrap_or_default();
    filename.rsplit_once('.').is_some_and(|(_, extension)| {
        matches!(
            extension.to_ascii_lowercase().as_str(),
            "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "bmp" | "svg" | "ico"
        )
    })
}

fn public_image(public_base_url: &str, key: String, size: u64) -> Option<GalleryImage> {
    if !valid_object_key(&key) {
        return None;
    }
    let url = https_url(
        &format!("{public_base_url}/{}", encode_key(&key)),
        "图床图片地址",
    )
    .ok()?;
    Some(GalleryImage {
        key,
        url: url.to_string(),
        size,
    })
}

fn valid_object_key(key: &str) -> bool {
    !key.is_empty() && !key.split('/').any(|value| matches!(value, "." | ".."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gallery_upload_checks_content_and_extension() {
        let png = b"\x89PNG\r\n\x1a\n";
        assert_eq!(gallery_upload_mime(Path::new("图.PNG"), png).unwrap(), "image/png");
        assert!(gallery_upload_mime(Path::new("图.jpg"), png).is_err());
        assert!(gallery_upload_mime(Path::new("图.png"), b"text").is_err());
    }

    #[test]
    fn r2_delete_request_preserves_the_exact_object_keys() {
        let xml = r2_delete_body(&["产品 & 细节/a+b<1>\r.png".to_owned()]).unwrap();
        assert_eq!(
            xml,
            r#"<Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Object><Key>产品 &amp; 细节/a+b&lt;1&gt;&#13;.png</Key></Object></Delete>"#,
        );
    }

    #[test]
    fn r2_delete_result_confirms_only_requested_keys_when_objects_fail() {
        let xml = r#"<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
          <Deleted><Key>产品 &amp; 细节/a+b.PNG</Key></Deleted>
          <Error><Key>locked.png</Key><Code>AccessDenied</Code><Message>Access Denied</Message></Error>
          <Deleted><Key>tests/b.png</Key></Deleted>
          <Deleted><Key>unrequested.png</Key></Deleted>
        </DeleteResult>"#;
        let keys = ["产品 & 细节/a+b.PNG", "tests/b.png", "locked.png"].map(String::from);
        let result = parse_r2_delete_result(xml, &keys).unwrap();
        assert_eq!(result.deleted_keys, ["tests/b.png", "产品 & 细节/a+b.PNG"]);
        assert_eq!(result.error.as_deref(), Some(r2_delete_permission_error()));

        let result = parse_r2_delete_result("<DeleteResult/>", &keys).unwrap();
        assert!(result.deleted_keys.is_empty());
        assert!(result.error.is_some());
    }

    #[test]
    fn s3_listing_filters_nonimages_and_preserves_paging_and_escaped_keys() {
        let xml = r#"<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
          <Contents><Key>产品 &amp; 细节/a+b.PNG</Key><Size>123</Size></Contents>
          <Contents><Key>notes/a.txt</Key><Size>1</Size></Contents>
          <Contents><Key>photos/../same.jpg</Key><Size>1</Size></Contents>
          <NextContinuationToken>abc+/=</NextContinuationToken>
        </ListBucketResult>"#;
        let (images, cursor) = parse_s3_listing(xml, "https://images.example.com").unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].size, 123);
        assert_eq!(images[0].key, "产品 & 细节/a+b.PNG");
        assert_eq!(
            images[0].url,
            "https://images.example.com/%E4%BA%A7%E5%93%81%20%26%20%E7%BB%86%E8%8A%82/a%2Bb.PNG"
        );
        assert_eq!(
            list_query(cursor.as_deref()),
            "continuation-token=abc%2B%2F%3D&list-type=2&max-keys=64"
        );
    }

    #[test]
    fn qiniu_listing_uses_last_marker_even_when_a_row_has_no_image() {
        let body = r#"{"item":{"key":"cover","fsize":42,"mimeType":"image/png"},"marker":"first"}
{"item":null,"marker":"second"}"#;
        let (images, cursor) = parse_qiniu_listing(body, "https://images.example.com").unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].url, "https://images.example.com/cover");
        assert_eq!(cursor.as_deref(), Some("second"));
    }

    #[test]
    fn gallery_download_url_must_match_configured_host() {
        let config = StorageConfig {
            provider: Provider::R2,
            endpoint: "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com".into(),
            bucket: "demo".into(),
            public_base_url: "https://images.example.com".into(),
            api_folder: String::new(),
            asset_prefix: String::new(),
        };
        assert!(validate_gallery_download_url(&config, "https://images.example.com/a/b.png").is_ok());
        assert!(validate_gallery_download_url(&config, "https://evil.example.org/a/b.png").is_err());
        assert!(validate_gallery_download_url(&config, "http://images.example.com/a/b.png").is_err());
    }
}
