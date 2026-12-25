use super::*;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub output_dir: String,
    pub auto_index_outputs: bool,
    pub comfy_server_url: String,
    pub comfy_install_dir: String,
    pub comfy_timeout_secs: u64,
    pub theme_mode: String,
    #[serde(default)]
    pub ui_font: UiFont,
    pub ui_scale: u32,
    #[serde(default = "default_interface_scale")]
    pub interface_scale: u32,
    #[serde(default)]
    pub accent_color: AccentColor,
    pub canvas_grid_style: String,
    #[serde(default)]
    pub task_notifications: bool,
    #[serde(default)]
    pub notification_kind: Option<String>,
    #[serde(default = "default_asset_storage_mode")]
    pub asset_storage_mode: String,
    #[serde(default)]
    pub reverse_prompt_template: String,
    #[serde(default)]
    pub smart_classify_prompt: String,
    #[serde(default)]
    pub video_reference_source: crate::media_storage::VideoSource,
    #[serde(default)]
    pub video_asset_public_base_url: String,
    #[serde(default)]
    pub video_asset_dir: String,
    #[serde(default)]
    pub video_output_dir: String,
    #[serde(default)]
    pub comfy_backends: Vec<String>,
    #[serde(default)]
    pub active_skill_id: String,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UiFont {
    #[default]
    System,
    Sans,
    Rounded,
    Serif,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AccentColor {
    Ink,
    #[default]
    Teal,
    Green,
    Purple,
    Orange,
    Pink,
}

fn default_interface_scale() -> u32 {
    100
}

fn default_asset_storage_mode() -> String {
    "local".into()
}

impl AppPreferences {
    #[cfg(any(windows, test))]
    pub(super) fn notifies(&self, video: bool) -> bool {
        self.task_notifications && match self.notification_kind.as_deref() {
            Some("video") => video,
            Some("image") => !video,
            _ => true,
        }
    }

    fn default_with_dir(dir: &std::path::Path) -> Self {
        Self {
            output_dir: dir.to_string_lossy().into_owned(),
            auto_index_outputs: true,
            comfy_server_url: "http://127.0.0.1:8188".into(),
            comfy_install_dir: String::new(),
            comfy_timeout_secs: 180,
            theme_mode: "light".into(),
            ui_font: UiFont::default(),
            ui_scale: 16,
            interface_scale: default_interface_scale(),
            accent_color: AccentColor::default(),
            canvas_grid_style: "dots".into(),
            task_notifications: false,
            notification_kind: None,
            asset_storage_mode: default_asset_storage_mode(),
            reverse_prompt_template: String::new(),
            smart_classify_prompt: String::new(),
            video_reference_source: Default::default(),
            video_asset_public_base_url: String::new(),
            video_asset_dir: dir.join("video_workbench").join("assets").to_string_lossy().into_owned(),
            video_output_dir: dir.join("video_workbench").join("outputs").to_string_lossy().into_owned(),
            comfy_backends: vec!["http://127.0.0.1:8188".into()],
            active_skill_id: String::new(),
        }
    }
}

#[tauri::command]
pub fn get_app_preferences(state: State<'_, AppState>) -> AppResult<AppPreferences> {
    let conn = lock(&state)?;
    read_app_preferences(&conn, &state.current_output_dir())
}

pub(crate) fn read_app_preferences(conn: &Connection, fallback_dir: &std::path::Path) -> AppResult<AppPreferences> {
    use rusqlite::OptionalExtension;
    let raw = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'app_preferences'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    let Some(json) = raw else {
        return Ok(AppPreferences::default_with_dir(fallback_dir));
    };
    if let Ok(prefs) = serde_json::from_str::<AppPreferences>(&json)
        && !prefs.output_dir.trim().is_empty()
    {
        return Ok(prefs);
    }
    // Older installations may lack required fields or contain retired enum values.
    let mut prefs = AppPreferences::default_with_dir(fallback_dir);
    if let Ok(serde_json::Value::Object(fields)) = serde_json::from_str(&json) {
        for (key, value) in fields {
            if key == "outputDir" && value.as_str().is_none_or(|s| s.trim().is_empty()) {
                continue;
            }
            if let Ok(updated) = merge_app_preferences(prefs.clone(), [(key, value)].into_iter().collect()) {
                prefs = updated;
            }
        }
    }
    Ok(prefs)
}

#[tauri::command]
pub fn save_app_preferences(
    state: State<'_, AppState>,
    prefs: serde_json::Map<String, serde_json::Value>,
) -> AppResult<AppPreferences> {
    let conn = lock(&state)?;
    let current = read_app_preferences(&conn, &state.current_output_dir())?;
    let update_output_dir = prefs.contains_key("outputDir");
    let mut prefs = merge_app_preferences(current, prefs)?;
    let output_dir = if update_output_dir {
        let trimmed = prefs.output_dir.trim();
        if trimmed.is_empty() {
            return Err(AppError::Invalid("资产输出目录不能为空".into()));
        }
        let path = std::path::absolute(trimmed)?;
        std::fs::create_dir_all(&path).map_err(|err| {
            AppError::Invalid(format!("无法打开或创建素材目录（{}）：{err}", path.display()))
        })?;
        prefs.output_dir = path.to_string_lossy().into_owned();
        Some(path)
    } else {
        None
    };
    let serialized =
        serde_json::to_string(&prefs).map_err(|e| AppError::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO kv_store (key, value, updated_at)
         VALUES ('app_preferences', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![serialized, crate::db::now()],
    )?;
    if let Some(path) = output_dir
        && let Ok(mut guard) = state.0.output_dir.lock()
    {
        #[cfg(windows)]
        remember_output_dir(INSTALL_KEY, &path);
        *guard = path;
    }
    Ok(prefs)
}

fn merge_app_preferences(
    current: AppPreferences,
    patch: serde_json::Map<String, serde_json::Value>,
) -> AppResult<AppPreferences> {
    let mut fields = serde_json::to_value(current)
        .map_err(|e| AppError::Invalid(e.to_string()))?;
    if let serde_json::Value::Object(fields) = &mut fields {
        fields.extend(patch);
    }
    serde_json::from_value(fields).map_err(|e| AppError::Invalid(e.to_string()))
}

#[cfg(test)]
mod app_preferences_tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn reinstall_recovers_output_dir_with_a_fresh_database() {
        use winreg::{RegKey, enums::HKEY_CURRENT_USER};
        let key = format!(r"Software\xiaomei-test-{}", uuid::Uuid::new_v4());
        let chosen = PathBuf::from(r"D:\我的素材\输出 文件");
        remember_output_dir(&key, &chosen);
        let recovered = installation_output_dir(&key);
        RegKey::predef(HKEY_CURRENT_USER).delete_subkey(&key).unwrap();
        assert!(installation_output_dir(&key).is_none());
        let state = AppState::new(crate::db::open_in_memory().unwrap(), recovered.unwrap(), PathBuf::new()).unwrap();
        assert_eq!(state.current_output_dir(), chosen);
        let prefs = read_app_preferences(&lock(&state).unwrap(), &state.current_output_dir()).unwrap();
        assert_eq!(PathBuf::from(prefs.output_dir), chosen);
    }

    #[test]
    fn legacy_output_dir_beats_backup_even_with_incompatible_settings() {
        let conn = crate::db::open_in_memory().unwrap();
        for (raw, expected) in [
            (r#"{"outputDir":"chosen","autoIndexOutputs":false,"uiFont":"retired"}"#, "chosen"),
            (r#"{"outputDir":"  ","autoIndexOutputs":false}"#, "backup"),
        ] {
            conn.execute(
                "INSERT OR REPLACE INTO kv_store VALUES ('app_preferences', ?1, ?2)",
                rusqlite::params![raw, crate::db::now()],
            ).unwrap();
            let prefs = read_app_preferences(&conn, Path::new("backup")).unwrap();
            assert_eq!(prefs.output_dir, expected);
            assert!(!prefs.auto_index_outputs);
        }
    }

    #[test]
    fn legacy_preferences_accept_appearance_updates_without_changing_other_settings() {
        let legacy = serde_json::json!({
            "outputDir": "custom-output",
            "autoIndexOutputs": false,
            "comfyServerUrl": "http://localhost:8189",
            "comfyInstallDir": "custom-comfy",
            "comfyTimeoutSecs": 240,
            "themeMode": "dark",
            "uiScale": 110,
            "canvasGridStyle": "lines"
        });
        let current: AppPreferences = serde_json::from_value(legacy).unwrap();
        assert!(!current.task_notifications);
        assert!(matches!(current.ui_font, UiFont::System));
        assert!(matches!(current.accent_color, AccentColor::Teal));
        assert_eq!(current.interface_scale, 100);
        let patch = serde_json::json!({
            "taskNotifications": true,
            "notificationKind": "video",
            "themeMode": "paper",
            "accentColor": "purple",
            "uiFont": "rounded",
            "interfaceScale": 90,
            "assetStorageMode": "local",
            "reversePromptTemplate": "主体材质与布光拆解"
        });
        let updated = merge_app_preferences(current, serde_json::from_value(patch).unwrap()).unwrap();
        assert_eq!(updated.theme_mode, "paper");
        assert!(matches!(updated.accent_color, AccentColor::Purple));
        assert!(matches!(updated.ui_font, UiFont::Rounded));
        assert_eq!(updated.ui_scale, 110);
        assert_eq!(updated.interface_scale, 90);
        assert!(updated.notifies(true));
        assert!(!updated.notifies(false));
        assert_eq!(updated.canvas_grid_style, "lines");
        assert_eq!(updated.output_dir, "custom-output");
        assert_eq!(updated.comfy_server_url, "http://localhost:8189");
        assert_eq!(updated.asset_storage_mode, "local");
        assert_eq!(updated.reverse_prompt_template, "主体材质与布光拆解");

        let pink_patch = serde_json::json!({
            "themeMode": "pink",
            "accentColor": "pink"
        });
        let pink_updated =
            merge_app_preferences(updated, serde_json::from_value(pink_patch).unwrap()).unwrap();
        assert_eq!(pink_updated.theme_mode, "pink");
        assert!(matches!(pink_updated.accent_color, AccentColor::Pink));
    }

    #[test]
    fn validates_external_urls() {
        assert_eq!(
            validate_external_url(" https://www.comfy.org/download ").unwrap(),
            "https://www.comfy.org/download"
        );
        assert!(validate_external_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("not-a-url").is_err());
    }
}

fn validate_external_url(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| AppError::Invalid("无效的网页地址".into()))?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() {
        return Err(AppError::Invalid("仅允许打开 HTTP/HTTPS 外部网页链接".into()));
    }
    Ok(parsed.to_string())
}

#[tauri::command]
pub fn open_external_url(url: String) -> AppResult<()> {
    let safe_url = validate_external_url(&url)?;
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &safe_url])
            .spawn()
            .map_err(|err| AppError::Invalid(format!("无法打开系统浏览器：{err}")))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&safe_url)
            .spawn()
            .map_err(|err| AppError::Invalid(format!("无法打开系统浏览器：{err}")))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&safe_url)
            .spawn()
            .map_err(|err| AppError::Invalid(format!("无法打开系统浏览器：{err}")))?;
        return Ok(());
    }
}

#[tauri::command]
pub fn open_folder(path: String) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Invalid("目录路径不能为空".into()));
    }
    let dir = std::path::Path::new(trimmed);
    if !dir.exists() {
        std::fs::create_dir_all(dir)
            .map_err(|err| AppError::Invalid(format!("无法创建目录（{}）：{err}", dir.display())))?;
    }
    crate::comfy_manager::open_in_explorer(trimmed)
}

#[tauri::command]
pub fn pick_folder() -> AppResult<Option<String>> {
    let picked = rfd::FileDialog::new()
        .set_title("选择文件夹目录")
        .pick_folder();
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn hide_to_tray(window: tauri::Window) -> AppResult<()> {
    let _ = window.minimize();
    Ok(())
}
