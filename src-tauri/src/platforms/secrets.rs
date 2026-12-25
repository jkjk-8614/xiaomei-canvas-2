use crate::error::AppResult;

const SERVICE: &str = "com.xiaomei.canvas";
const LEGACY_KEY_ID: &str = "default";

/// 旧的单 Key 配置直接使用平台 ID 作为凭据账号；多 Key 使用 `平台ID#KeyID`，
/// 这样旧的系统凭据无需迁移就能继续作为「默认 Key」使用。
pub fn account(provider_id: &str, key_id: &str) -> String {
    if key_id == LEGACY_KEY_ID {
        provider_id.to_string()
    } else {
        format!("{provider_id}#{key_id}")
    }
}

fn entry(account: &str) -> AppResult<keyring::Entry> {
    Ok(keyring::Entry::new(SERVICE, account)?)
}

pub fn save_key_for(provider_id: &str, key_id: &str, key: &str) -> AppResult<()> {
    entry(&account(provider_id, key_id))?.set_password(key)?;
    Ok(())
}

pub fn read_key_for(provider_id: &str, key_id: &str) -> AppResult<String> {
    Ok(entry(&account(provider_id, key_id))?.get_password()?)
}

pub fn delete_key_for(provider_id: &str, key_id: &str) -> AppResult<()> {
    drop_credential(&account(provider_id, key_id))
}

pub fn save_key(provider_id: &str, key: &str) -> AppResult<()> {
    save_key_for(provider_id, LEGACY_KEY_ID, key)
}

pub fn read_key(provider_id: &str) -> AppResult<String> {
    read_key_for(provider_id, LEGACY_KEY_ID)
}

pub fn delete_key(provider_id: &str) -> AppResult<()> {
    delete_key_for(provider_id, LEGACY_KEY_ID)
}

fn drop_credential(account: &str) -> AppResult<()> {
    match entry(account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

/// 凭据列表里只展示首尾少量字符，避免完整密钥出现在界面或数据库里。
pub fn hint(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    if chars.len() <= 8 {
        return "•".repeat(chars.len().max(4));
    }
    let head: String = chars.iter().take(3).collect();
    let tail: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{head}…{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_keys_without_exposing_the_middle() {
        assert_eq!(hint("sk-1234567890abcd"), "sk-…abcd");
        assert_eq!(hint("short"), "•••••");
        assert!(!hint("abcdefghijklmnop").contains("defghijklm"));
    }

    #[test]
    fn legacy_keys_keep_the_original_account_name() {
        assert_eq!(account("preset-6789api", "default"), "preset-6789api");
        assert_eq!(account("preset-6789api", "abc"), "preset-6789api#abc");
    }
}
