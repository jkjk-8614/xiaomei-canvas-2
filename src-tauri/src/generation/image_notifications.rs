use std::path::Path;
use std::sync::OnceLock;

use quick_xml::escape::escape;
use windows::Data::Xml::Dom::XmlDocument;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize};
use windows::core::HSTRING;
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

const APP_ID: &str = "com.xiaomei.canvas";

// Local builds run without the Start menu shortcut created by the installer.
fn register(icon: &Path) -> std::io::Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(format!(r"Software\Classes\AppUserModelId\{APP_ID}"))?;
    key.set_value("DisplayName", &"小美画布2.0")?;
    if icon.is_file() {
        key.set_value("IconUri", &icon.as_os_str())?;
    }
    Ok(())
}

fn toast_xml(message: &str, icon: &Path) -> String {
    let logo = tauri::Url::from_file_path(icon)
        .ok()
        .filter(|_| icon.is_file())
        .map(|uri| {
            format!(
                r#"<image placement="appLogoOverride" src="{}"/>"#,
                escape(uri.as_str())
            )
        })
        .unwrap_or_default();
    format!(
        r#"<toast><visual><binding template="ToastGeneric"><text>小美画布 · 生成完成</text><text>{}</text>{logo}</binding></visual><audio silent="true"/></toast>"#,
        escape(message)
    )
}

fn send(xml: &str) -> windows::core::Result<()> {
    let document = XmlDocument::new()?;
    document.LoadXml(&HSTRING::from(xml))?;
    let toast = ToastNotification::CreateToastNotification(&document)?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_ID))?.Show(&toast)
}

pub fn show(message: &str) -> Result<(), Box<dyn std::error::Error>> {
    static REGISTERED: OnceLock<()> = OnceLock::new();
    let icon = std::env::current_exe()?
        .with_file_name("icons")
        .join("128x128.png");
    REGISTERED.get_or_init(|| {
        if let Err(err) = register(&icon) {
            log::warn!("注册生图通知失败：{err}");
        }
    });
    let xml = toast_xml(message, &icon);
    // Release the WinRT objects before uninitializing this worker's apartment.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    let result = send(&xml);
    unsafe { RoUninitialize() };
    Ok(result?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_matches_app_identifier_and_escapes_model_text() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], APP_ID);
        let xml = toast_xml("A&B <image>", Path::new("missing.png"));
        assert!(xml.contains("<text>小美画布 · 生成完成</text>"));
        assert!(xml.contains(r#"<audio silent="true"/>"#));
        assert!(xml.contains("<text>A&amp;B &lt;image&gt;</text>"));
        assert!(!xml.contains("<image"));
    }
}
