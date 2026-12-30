use std::collections::BTreeMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::Path;
use std::time::Duration;

use base64::{Engine, engine::general_purpose::URL_SAFE};
use chrono::{DateTime, Utc};
use reqwest::Url;
use reqwest::blocking::{Client, Response, multipart};
use ring::hmac;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::canvas_nodes::worker;
use crate::commands::{AppState, lock};
use crate::error::{AppError, AppResult};
use crate::secrets;

pub(crate) mod gallery;
mod temporary;

const SETTINGS_KEY: &str = "media_storage";
const KEYRING_ACCOUNT: &str = "media-storage";
const MAX_UPLOAD_SIZE: u64 = 200_000_000;

#[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    #[default]
    R2,
    AlibabaOss,
    Cloudinary,
    Qiniu,
    Temp6789,
}

impl Provider {
    fn label(self) -> &'static str {
        match self {
            Self::R2 => "Cloudflare R2",
            Self::AlibabaOss => "阿里云 OSS",
            Self::Cloudinary => "Cloudinary",
            Self::Qiniu => "七牛云",
            Self::Temp6789 => "6789 临时图床",
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageConfig {
    provider: Provider,
    endpoint: String,
    bucket: String,
    public_base_url: String,
    api_folder: String,
    asset_prefix: String,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Credentials {
    access_key: String,
    secret_key: String,
}

#[derive(Serialize, Deserialize)]
struct StoredProfile {
    config: StorageConfig,
    credential_id: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Settings {
    provider: Provider,
    auto_upload: bool,
    profiles: BTreeMap<Provider, StoredProfile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileView {
    config: StorageConfig,
    has_credentials: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    provider: Provider,
    auto_upload: bool,
    profiles: BTreeMap<Provider, ProfileView>,
}

impl From<Settings> for SettingsView {
    fn from(settings: Settings) -> Self {
        Self {
            provider: settings.provider,
            auto_upload: settings.auto_upload,
            profiles: settings
                .profiles
                .into_iter()
                .map(|(provider, profile)| {
                    (
                        provider,
                        ProfileView {
                            config: profile.config,
                            has_credentials: !profile.credential_id.is_empty(),
                        },
                    )
                })
                .collect(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInput {
    config: StorageConfig,
    auto_upload: bool,
    credentials: Option<Credentials>,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Invalid(message.into())
}

fn read_settings(conn: &Connection) -> AppResult<Settings> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = ?1",
            [SETTINGS_KEY],
            |row| row.get(0),
        )
        .optional()?;
    raw.map_or_else(
        || Ok(Settings::default()),
        |data| serde_json::from_str(&data).map_err(|_| invalid("无法读取图床配置")),
    )
}

fn keyring_credentials(id: &str) -> AppResult<Credentials> {
    let stored = secrets::read_key_for(KEYRING_ACCOUNT, id).map_err(|err| match err {
        AppError::Keyring(keyring::Error::NoEntry) => invalid("图床密钥已丢失，请重新输入并保存"),
        other => other,
    })?;
    serde_json::from_str(&stored).map_err(|_| invalid("无法读取图床密钥，请重新保存"))
}

#[tauri::command]
pub async fn get_media_storage(state: State<'_, AppState>) -> AppResult<SettingsView> {
    let state = state.inner().clone();
    worker(move || Ok(read_settings(&*lock(&state)?)?.into())).await
}

#[tauri::command]
pub async fn save_media_storage(
    state: State<'_, AppState>,
    input: StorageInput,
) -> AppResult<SettingsView> {
    let state = state.inner().clone();
    worker(move || {
        let config = input.config.normalized()?;
        let mut conn = lock(&state)?;
        let transaction = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut settings = read_settings(&transaction)?;
        let old_id = settings.profiles.get(&config.provider).map(|profile| profile.credential_id.clone());
        let new_id = match input.credentials {
            _ if config.provider == Provider::Temp6789 => None,
            Some(credentials) => {
                let credentials = credentials.normalized()?;
                let serialized = serde_json::to_string(&credentials).map_err(|_| invalid("无法保存图床密钥"))?;
                let id = uuid::Uuid::new_v4().to_string();
                secrets::save_key_for(KEYRING_ACCOUNT, &id, &serialized)?;
                Some(id)
            }
            None => None,
        };
        let credential_id = new_id.clone().or_else(|| old_id.clone())
            .or_else(|| (config.provider == Provider::Temp6789).then(String::new))
            .ok_or_else(|| invalid("请填写访问密钥 ID 和访问密钥"))?;
        settings.provider = config.provider;
        settings.auto_upload = input.auto_upload;
        settings.profiles.insert(config.provider, StoredProfile { config, credential_id });
        let result = (|| {
            let data = serde_json::to_string(&settings).map_err(|_| invalid("无法保存图床配置"))?;
            transaction.execute(
                "INSERT INTO kv_store (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![SETTINGS_KEY, data, crate::db::now()],
            )?;
            transaction.commit()?;
            Ok(())
        })();
        if let Err(err) = result {
            if let Some(id) = new_id {
                let _ = secrets::delete_key_for(KEYRING_ACCOUNT, &id);
            }
            return Err(err);
        }
        if new_id.is_some() && let Some(id) = old_id {
            let _ = secrets::delete_key_for(KEYRING_ACCOUNT, &id);
        }
        Ok(settings.into())
    }).await
}

#[tauri::command]
pub async fn test_media_storage(
    state: State<'_, AppState>,
    input: StorageInput,
) -> AppResult<String> {
    let state = state.inner().clone();
    worker(move || {
        let config = input.config.normalized()?;
        let credentials = match input.credentials {
            _ if config.provider == Provider::Temp6789 => Credentials::default(),
            Some(credentials) => credentials.normalized()?,
            None => {
                let conn = lock(&state)?;
                let settings = read_settings(&conn)?;
                let profile = settings
                    .profiles
                    .get(&config.provider)
                    .ok_or_else(|| invalid("请填写访问密钥 ID 和访问密钥"))?;
                keyring_credentials(&profile.credential_id)?
            }
        };
        let uploader = MediaUploader::new(config, credentials)?;
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(1, 1)
            .write_to(&mut png, image::ImageFormat::Png)
            .map_err(|_| invalid("无法生成测试图片"))?;
        let key = object_key(
            &uploader.config.api_folder,
            "tests",
            &format!("{}.png", uuid::Uuid::new_v4()),
        );
        let url = uploader.upload(&key, "image/png", png.into_inner())?;
        if uploader.config.provider == Provider::Temp6789 {
            return Ok(url.to_string()); // 临时直链已通过 HEAD 验证
        }
        let response = uploader
            .client
            .get(url.as_str())
            .send()
            .map_err(|_| invalid("测试图片已上传，但无法访问公网地址，请检查域名"))?;
        if !response.status().is_success() {
            return Err(invalid(format!(
                "测试图片已上传，但公网读取返回 HTTP {}，请检查域名和读权限",
                response.status().as_u16()
            )));
        }
        let mut header = Vec::new();
        response
            .take(64)
            .read_to_end(&mut header)
            .map_err(|_| invalid("测试图片已上传，但公网地址无法读取完整的图片内容"))?;
        if image::guess_format(&header).is_err() {
            return Err(invalid(
                "测试图片已上传，但公网地址返回的内容不是图片，请检查访问域名",
            ));
        }
        Ok(url.to_string())
    })
    .await
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum VideoSource {
    #[default]
    Auto,
    Temp6789,
    PublicUrl,
}

fn public_base(prefix: &str) -> AppResult<Url> {
    Url::parse(prefix.trim()).ok().filter(|url| {
        matches!(url.scheme(), "http" | "https") && url.has_host()
            && url.username().is_empty() && url.password().is_none()
            && url.query().is_none() && url.fragment().is_none()
    }).ok_or_else(|| invalid("请在资产管理设置中填写自有公网地址，不含账号、查询参数或片段"))
}

pub(crate) fn public_image_url(prefix: &str, name: &str) -> AppResult<String> {
    let base = public_base(prefix)?;
    Ok(format!("{}/{}", base.as_str().trim_end_matches('/'), encode_key(name)))
}

pub(crate) fn video_uploader(
    state: &AppState, source: VideoSource, requested: bool, prefix: &str,
) -> AppResult<Option<MediaUploader>> {
    match source {
        VideoSource::Auto => generation_uploader(state, true, requested),
        VideoSource::PublicUrl => {
            public_base(prefix)?;
            Ok(None)
        }
        VideoSource::Temp6789 => {
            let config = StorageConfig {
                provider: Provider::Temp6789,
                endpoint: String::new(),
                bucket: String::new(),
                public_base_url: String::new(),
                api_folder: String::new(),
                asset_prefix: String::new(),
            };
            Ok(Some(MediaUploader::new(config, Credentials::default())?))
        }
    }
}

pub(crate) fn active_uploader(
    state: &AppState,
    requested: bool,
) -> AppResult<Option<MediaUploader>> {
    generation_uploader(state, false, requested)
}

impl Settings {
    fn uploads_for(&self, video: bool) -> bool {
        self.auto_upload || (video && self.profiles.contains_key(&self.provider))
    }
}

fn generation_uploader(state: &AppState, video: bool, required: bool) -> AppResult<Option<MediaUploader>> {
    let settings = read_settings(&*lock(state)?)?;
    if !required && !settings.uploads_for(video) {
        return Ok(None);
    }
    let profile = settings
        .profiles
        .get(&settings.provider)
        .ok_or_else(|| invalid("请先在「资产管理设置 → 图床 / 媒体存储」保存图床配置"))?;
    let credentials = if settings.provider == Provider::Temp6789 {
        Credentials::default()
    } else {
        keyring_credentials(&profile.credential_id)?
    };
    Ok(Some(MediaUploader::new(
        profile.config.clone(),
        credentials,
    )?))
}

// Keep the native request format for providers that require local files.
pub(crate) fn upload_generation_inputs<P: AsRef<Path>>(
    state: &AppState, paths: &[P], video: bool,
) -> AppResult<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let Some(uploader) = generation_uploader(state, video, false)? else {
        return Ok(());
    };
    let mut seen = std::collections::HashSet::new();
    for item in paths {
        let path = item.as_ref();
        if !seen.insert(path) {
            continue;
        }
        let extension = path.extension().and_then(|value| value.to_str());
        let mime = match extension.map(str::to_ascii_lowercase).as_deref() {
            Some("gif") => "image/gif",
            Some("bmp") => "image/bmp",
            Some("ogg") => "audio/ogg",
            _ => match crate::canvas_nodes::video_reference(path) {
                Ok(reference) => reference.mime,
                Err(_) => continue,
            },
        };
        if !uploader.supports_reference(mime) {
            return Err(invalid("6789 临时图床不支持此格式，请使用 PNG、JPEG、WebP、MP4、MOV、WebM、MP3、WAV 或 M4A"));
        }
        uploader.upload_file(path, mime, !video)?;
    }
    Ok(())
}

impl Credentials {
    fn normalized(mut self) -> AppResult<Self> {
        self.access_key = self.access_key.trim().to_owned();
        self.secret_key = self.secret_key.trim().to_owned();
        if !identifier(&self.access_key)
            || self.access_key.len() > 256
            || self.secret_key.is_empty()
            || self.secret_key.len() > 512
            || self.secret_key.chars().any(char::is_whitespace)
        {
            return Err(invalid("请填写完整的访问密钥 ID 和访问密钥"));
        }
        Ok(self)
    }
}

impl StorageConfig {
    fn normalized(mut self) -> AppResult<Self> {
        self.endpoint = self.endpoint.trim().to_owned();
        if self.provider == Provider::Temp6789 {
            self.endpoint.clear();
            return Ok(self);
        }
        self.bucket = self.bucket.trim().to_owned();
        self.api_folder = folder(&self.api_folder)?;
        self.asset_prefix = folder(&self.asset_prefix)?;
        if !identifier(&self.bucket)
            || self.bucket.len() > 100
            || (matches!(self.provider, Provider::R2 | Provider::AlibabaOss)
                && self.bucket.contains('_'))
        {
            return Err(invalid(if self.provider == Provider::Cloudinary {
                "请填写 Cloud Name"
            } else {
                "请填写有效的存储桶名称"
            }));
        }
        if self.provider == Provider::Cloudinary {
            self.endpoint.clear();
            self.public_base_url.clear();
            return Ok(self);
        }
        let mut endpoint = https_url(&self.endpoint, "上传端点")?;
        let host = endpoint.host_str().unwrap_or_default();
        let valid_host = match self.provider {
            Provider::R2 => host
                .strip_suffix(".r2.cloudflarestorage.com")
                .is_some_and(|value| {
                    let account = value.split('.').next().unwrap_or_default();
                    account.len() == 32
                        && account.bytes().all(|byte| byte.is_ascii_hexdigit())
                        && (value == account
                            || value.ends_with(".eu") && value.len() == 35
                            || value.ends_with(".fedramp") && value.len() == 40)
                }),
            Provider::AlibabaOss => oss_region(host).is_some(),
            Provider::Qiniu => host.ends_with(".qiniup.com") || host.ends_with(".qbox.me"),
            Provider::Cloudinary | Provider::Temp6789 => unreachable!(),
        };
        let path = endpoint.path().trim_matches('/');
        if !valid_host
            || endpoint.port().is_some()
            || !(path.is_empty() || self.provider == Provider::R2 && path == self.bucket)
        {
            return Err(invalid(format!(
                "请填写 {} 控制台中的 HTTPS 上传端点",
                self.provider.label()
            )));
        }
        endpoint.set_path("");
        self.endpoint = endpoint.as_str().trim_end_matches('/').to_owned();
        self.public_base_url = https_url(&self.public_base_url, "公网访问地址")?
            .as_str()
            .trim_end_matches('/')
            .to_owned();
        Ok(self)
    }
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn folder(value: &str) -> AppResult<String> {
    let clean = value.trim().trim_matches('/');
    if clean.len() > 400
        || clean.contains('\\')
        || clean.chars().any(char::is_control)
        || (!clean.is_empty()
            && clean
                .split('/')
                .any(|part| part.is_empty() || matches!(part, "." | "..")))
    {
        return Err(invalid("目录或素材前缀无效，请用 / 分隔文件夹"));
    }
    Ok(clean.to_owned())
}

fn https_url(value: &str, label: &str) -> AppResult<Url> {
    Url::parse(value.trim())
        .ok()
        .filter(|url| {
            url.scheme() == "https"
                && url.domain().is_some()
                && url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
        })
        .ok_or_else(|| invalid(format!("请填写有效的 HTTPS{label}")))
}

fn oss_region(host: &str) -> Option<&str> {
    let region = host.strip_prefix("oss-")?.strip_suffix(".aliyuncs.com")?;
    (identifier(region) && !region.ends_with("-internal")).then_some(region)
}

fn object_key(folder: &str, category: &str, file_name: &str) -> String {
    if folder.is_empty() {
        format!("{category}/{file_name}")
    } else {
        format!("{folder}/{category}/{file_name}")
    }
}

fn encode_key(value: &str) -> String {
    use std::fmt::Write;
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~' | b'/') {
            encoded.push(char::from(byte));
        } else {
            write!(encoded, "%{byte:02X}").expect("writing to String is infallible");
        }
    }
    encoded
}

pub(crate) struct MediaUploader {
    config: StorageConfig,
    credentials: Credentials,
    client: Client,
}

impl MediaUploader {
    fn new(config: StorageConfig, credentials: Credentials) -> AppResult<Self> {
        let client = crate::network::blocking()
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(120))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| invalid("无法初始化图床连接"))?;
        Ok(Self {
            config,
            credentials,
            client,
        })
    }

    pub(crate) fn upload_file(&self, path: &Path, mime: &str, asset: bool) -> AppResult<String> {
        if self.config.provider == Provider::Temp6789 {
            return temporary::upload_path(&self.client, path, mime);
        }
        let bytes = Self::read_upload(path)?;
        self.upload_bytes(path, mime, asset, bytes).map(|(_, url)| url)
    }

    fn read_upload(path: &Path) -> AppResult<Vec<u8>> {
        let metadata = fs::metadata(path)?;
        if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_UPLOAD_SIZE {
            return Err(invalid("图床上传仅支持 200 MB 以内的非空文件"));
        }
        let mut bytes = Vec::new();
        fs::File::open(path)?
            .take(MAX_UPLOAD_SIZE + 1)
            .read_to_end(&mut bytes)?;
        if bytes.is_empty() || bytes.len() as u64 > MAX_UPLOAD_SIZE {
            return Err(invalid("图床上传仅支持 200 MB 以内的非空文件"));
        }
        Ok(bytes)
    }

    fn upload_bytes(
        &self,
        path: &Path,
        mime: &str,
        asset: bool,
        bytes: Vec<u8>,
    ) -> AppResult<(String, String)> {
        let hash = format!("{:x}", Sha256::digest(&bytes));
        let suffix = path
            .extension()
            .and_then(|value| value.to_str())
            .filter(|value| {
                value.len() <= 8 && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
            .unwrap_or("bin")
            .to_ascii_lowercase();
        let category = if mime.starts_with("video/") {
            "videos"
        } else if mime.starts_with("audio/") {
            "audio"
        } else {
            "images"
        };
        let folder = if asset {
            &self.config.asset_prefix
        } else {
            &self.config.api_folder
        };
        let key = object_key(folder, category, &format!("{hash}.{suffix}"));
        let url = self.upload(&key, mime, bytes)?;
        Ok((key, url.to_string()))
    }

    fn upload(&self, key: &str, mime: &str, bytes: Vec<u8>) -> AppResult<Url> {
        let now = Utc::now();
        let response = match self.config.provider {
            Provider::Temp6789 => return temporary::upload(&self.client, mime, bytes),
            Provider::R2 => {
                let host = https_url(&self.config.endpoint, "上传端点")?;
                let uri = format!("/{}/{}", self.config.bucket, encode_key(key));
                let payload = format!("{:x}", Sha256::digest(&bytes));
                let auth = r2_auth(
                    &self.credentials,
                    host.host_str().unwrap_or_default(),
                    "PUT",
                    &uri,
                    "",
                    &payload,
                    None,
                    now,
                );
                self.client
                    .put(format!("{}{uri}", self.config.endpoint))
                    .header("x-amz-date", timestamp(now))
                    .header("x-amz-content-sha256", payload)
                    .header("authorization", auth)
                    .header("content-type", mime)
                    .body(bytes)
                    .send()
            }
            Provider::AlibabaOss => {
                let endpoint = https_url(&self.config.endpoint, "上传端点")?;
                let host = endpoint.host_str().unwrap_or_default();
                let region =
                    oss_region(host).ok_or_else(|| invalid("阿里云 OSS 上传端点缺少有效的区域"))?;
                let key = encode_key(key);
                let uri = format!("/{}/{key}", self.config.bucket);
                let auth = oss_auth(&self.credentials, region, "PUT", &uri, "", Some(mime), now);
                self.client
                    .put(format!("https://{}.{host}/{key}", self.config.bucket))
                    .header("x-oss-date", timestamp(now))
                    .header("x-oss-content-sha256", "UNSIGNED-PAYLOAD")
                    .header("authorization", auth)
                    .header("content-type", mime)
                    .body(bytes)
                    .send()
            }
            Provider::Cloudinary => {
                let resource_type = if mime.starts_with("image/") {
                    "image"
                } else {
                    "video"
                };
                let (public_id, _) = key.rsplit_once('.').unwrap_or((key, ""));
                let (folder, name) = public_id.rsplit_once('/').unwrap_or(("", public_id));
                let form = multipart::Form::new()
                    .text("public_id", name.to_owned())
                    .text("folder", folder.to_owned())
                    .part("file", file_part(bytes, mime, key)?);
                self.client
                    .post(format!(
                        "https://api.cloudinary.com/v1_1/{}/{resource_type}/upload",
                        self.config.bucket
                    ))
                    .basic_auth(
                        &self.credentials.access_key,
                        Some(&self.credentials.secret_key),
                    )
                    .multipart(form)
                    .send()
            }
            Provider::Qiniu => {
                let token = qiniu_token(
                    &self.credentials,
                    &self.config.bucket,
                    key,
                    now.timestamp() + 3600,
                )?;
                let form = multipart::Form::new()
                    .text("key", key.to_owned())
                    .text("token", token)
                    .part("file", file_part(bytes, mime, key)?);
                self.client
                    .post(&self.config.endpoint)
                    .multipart(form)
                    .send()
            }
        };
        let response = checked_response(response, self.config.provider)?;
        if self.config.provider == Provider::Cloudinary {
            let data: serde_json::Value = response
                .json()
                .map_err(|_| invalid("Cloudinary 上传成功，但返回的地址无法读取"))?;
            return https_url(
                data["secure_url"].as_str().unwrap_or_default(),
                "Cloudinary 素材地址",
            );
        }
        https_url(
            &format!("{}/{}", self.config.public_base_url, encode_key(key)),
            "素材地址",
        )
    }
}

fn file_part(bytes: Vec<u8>, mime: &str, key: &str) -> AppResult<multipart::Part> {
    multipart::Part::bytes(bytes)
        .file_name(key.rsplit('/').next().unwrap_or("media").to_owned())
        .mime_str(mime)
        .map_err(|_| invalid("图床不支持此文件类型"))
}

fn checked_response(
    response: reqwest::Result<Response>,
    provider: Provider,
) -> AppResult<Response> {
    let label = provider.label();
    let response = response.map_err(|err| {
        invalid(if err.is_timeout() {
            format!("上传到 {label} 超时，请重试")
        } else {
            format!("无法连接 {label}，请检查网络和上传端点")
        })
    })?;
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let hint = match status.as_u16() {
        401 | 403 => "请检查密钥和存储桶写入权限",
        404 => "请检查存储桶名称和上传端点",
        413 => "文件超过提供商允许的大小",
        429 => "请求受限，请稍后再试",
        _ => "请检查存储桶配置后重试",
    };
    Err(invalid(format!(
        "{label} 上传失败（HTTP {}），{hint}",
        status.as_u16()
    )))
}

fn timestamp(now: DateTime<Utc>) -> String {
    now.format("%Y%m%dT%H%M%SZ").to_string()
}

fn sign_v4(
    secret: &str,
    key_prefix: &str,
    date: &str,
    scope_parts: [&str; 3],
    message: &str,
) -> String {
    let mut key = format!("{key_prefix}{secret}").into_bytes();
    for part in [date, scope_parts[0], scope_parts[1], scope_parts[2]] {
        key = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &key), part.as_bytes())
            .as_ref()
            .to_vec();
    }
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &key), message.as_bytes())
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn r2_auth(
    credentials: &Credentials,
    host: &str,
    method: &str,
    uri: &str,
    query: &str,
    payload: &str,
    content_md5: Option<&str>,
    now: DateTime<Utc>,
) -> String {
    let date = now.format("%Y%m%d").to_string();
    let stamp = timestamp(now);
    let (checksum_header, signed_headers) = match content_md5 {
        Some(checksum) => (
            format!("content-md5:{checksum}\n"),
            "content-md5;host;x-amz-content-sha256;x-amz-date",
        ),
        None => (String::new(), "host;x-amz-content-sha256;x-amz-date"),
    };
    let canonical = format!(
        "{method}\n{uri}\n{query}\n{checksum_header}host:{host}\nx-amz-content-sha256:{payload}\nx-amz-date:{stamp}\n\n{signed_headers}\n{payload}"
    );
    let scope = format!("{date}/auto/s3/aws4_request");
    let message = format!(
        "AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{:x}",
        Sha256::digest(canonical)
    );
    let signature = sign_v4(
        &credentials.secret_key,
        "AWS4",
        &date,
        ["auto", "s3", "aws4_request"],
        &message,
    );
    format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope},SignedHeaders={signed_headers},Signature={signature}",
        credentials.access_key
    )
}

fn oss_auth(
    credentials: &Credentials,
    region: &str,
    method: &str,
    uri: &str,
    query: &str,
    mime: Option<&str>,
    now: DateTime<Utc>,
) -> String {
    let date = now.format("%Y%m%d").to_string();
    let stamp = timestamp(now);
    let payload = "UNSIGNED-PAYLOAD";
    let content_type = mime.map(|mime| format!("content-type:{mime}\n")).unwrap_or_default();
    let canonical = format!(
        "{method}\n{uri}\n{query}\n{content_type}x-oss-content-sha256:{payload}\nx-oss-date:{stamp}\n\n\n{payload}"
    );
    let scope = format!("{date}/{region}/oss/aliyun_v4_request");
    let message = format!(
        "OSS4-HMAC-SHA256\n{stamp}\n{scope}\n{:x}",
        Sha256::digest(canonical)
    );
    let signature = sign_v4(
        &credentials.secret_key,
        "aliyun_v4",
        &date,
        [region, "oss", "aliyun_v4_request"],
        &message,
    );
    format!(
        "OSS4-HMAC-SHA256 Credential={}/{scope},Signature={signature}",
        credentials.access_key
    )
}

fn qiniu_token(
    credentials: &Credentials,
    bucket: &str,
    key: &str,
    deadline: i64,
) -> AppResult<String> {
    let policy = serde_json::json!({"scope": format!("{bucket}:{key}"), "deadline": deadline});
    let json = serde_json::to_vec(&policy).map_err(|_| invalid("无法生成七牛云上传策略"))?;
    let encoded = URL_SAFE.encode(json);
    let signer = hmac::Key::new(
        hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY,
        credentials.secret_key.as_bytes(),
    );
    let signature = URL_SAFE.encode(hmac::sign(&signer, encoded.as_bytes()).as_ref());
    Ok(format!("{}:{signature}:{encoded}", credentials.access_key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn global_upload_switch_selects_all_generation_or_video_only() {
        let state = AppState::new(crate::db::open_in_memory().unwrap(), "out".into(), Default::default()).unwrap();
        let mut settings = Settings { provider: Provider::Temp6789, ..Settings::default() };
        assert!(!settings.uploads_for(true));
        settings.profiles.insert(settings.provider, StoredProfile {
            config: StorageConfig {
                provider: settings.provider,
                endpoint: String::new(),
                bucket: String::new(),
                public_base_url: String::new(),
                api_folder: String::new(),
                asset_prefix: String::new(),
            },
            credential_id: "saved".into(),
        });
        for enabled in [false, true] {
            settings.auto_upload = enabled;
            lock(&state).unwrap().execute(
                "INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?1, ?2, ?3)",
                params![SETTINGS_KEY, serde_json::to_string(&settings).unwrap(), crate::db::now()],
            ).unwrap();
            assert!(video_uploader(&state, VideoSource::Auto, false, "").unwrap().is_some());
            // An unsupported audio file fails before any network request when upload is enabled.
            let audio = ["voice.wav"];
            assert!(upload_generation_inputs(&state, &audio, true).is_err());
            assert_eq!(upload_generation_inputs(&state, &audio, false).is_err(), enabled);
            assert!(upload_generation_inputs::<String>(&state, &[], false).is_ok());
        }
    }

    #[test]
    fn public_source_validates_prefix_and_encodes_filename() {
        assert_eq!(public_image_url("https://cdn.example.org/files/", "图 #1.png").unwrap(),
            "https://cdn.example.org/files/%E5%9B%BE%20%231.png");
        for bad in ["", "file:///tmp", "https://user@host", "https://cdn.example.org/?q"] {
            assert!(public_image_url(bad, "a.jpg").is_err());
        }
        assert_eq!(serde_json::to_string(&VideoSource::Temp6789).unwrap(), r#""temp6789""#);
        assert_eq!(serde_json::to_string(&VideoSource::PublicUrl).unwrap(), r#""publicUrl""#);
    }

    #[test]
    fn key_escaping_and_folder_validation_preserve_paths() {
        assert_eq!(
            encode_key("图像/a b+%.png"),
            "%E5%9B%BE%E5%83%8F/a%20b%2B%25.png"
        );
        assert_eq!(folder(" /video/refs/ ").unwrap(), "video/refs");
        assert!(folder("video/../refs").is_err());
        assert!(https_url("https://user:pass@example.com", "地址").is_err());
    }

    #[test]
    fn signed_put_headers_match_reference_hmac_sha256_calculations() {
        let now = DateTime::parse_from_rfc3339("2025-04-11T06:41:24Z")
            .unwrap()
            .with_timezone(&Utc);
        let credentials = Credentials {
            access_key: "example".into(),
            secret_key: "yourAccessKeySecret".into(),
        };
        assert_eq!(
            oss_auth(
                &credentials,
                "cn-hangzhou",
                "PUT",
                "/examplebucket/exampleobject",
                "",
                Some("text/plain"),
                now
            ),
            "OSS4-HMAC-SHA256 Credential=example/20250411/cn-hangzhou/oss/aliyun_v4_request,Signature=78f2edeecf3e2ae9b8799718a92cfddc7e93b00a1593b59b81d1b8f018288fa9",
        );
        assert_eq!(
            r2_auth(
                &credentials,
                "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
                "PUT",
                "/bucket/path/demo.png",
                "",
                &format!("{:x}", Sha256::digest(b"demo")),
                None,
                now
            ),
            "AWS4-HMAC-SHA256 Credential=example/20250411/auto/s3/aws4_request,SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=723c5f2f34fc50d1dde7bda0c0bdf2302d04f9b4d10253399f0335b37c7e2ae9",
        );
    }

    #[test]
    fn qiniu_token_is_scoped_to_one_object() {
        let credentials = Credentials {
            access_key: "example".into(),
            secret_key: "test-secret".into(),
        };
        let token = qiniu_token(&credentials, "images", "refs/a.png", 1_800_000_000).unwrap();
        let parts: Vec<_> = token.split(':').collect();
        assert_eq!(parts.len(), 3);
        let policy: serde_json::Value =
            serde_json::from_slice(&URL_SAFE.decode(parts[2]).unwrap()).unwrap();
        assert_eq!(policy["scope"], "images:refs/a.png");
        assert_eq!(policy["deadline"], 1_800_000_000);
    }

    #[test]
    fn r2_console_bucket_endpoint_is_normalized_and_foreign_hosts_fail() {
        let mut config = StorageConfig {
            provider: Provider::R2,
            endpoint: "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/demo"
                .into(),
            bucket: "demo".into(),
            public_base_url: "https://images.example.com/".into(),
            api_folder: String::new(),
            asset_prefix: String::new(),
        };
        assert_eq!(
            config.clone().normalized().unwrap().endpoint,
            "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com"
        );
        config.endpoint.push_str(".example.org");
        assert!(config.normalized().is_err());
    }
}
