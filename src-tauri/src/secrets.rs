use crate::error::AppResult;

const SERVICE: &str = "com.xiaomei.canvas";

fn entry(provider_id: &str) -> AppResult<keyring::Entry> {
    Ok(keyring::Entry::new(SERVICE, provider_id)?)
}

pub fn save_key(provider_id: &str, key: &str) -> AppResult<()> {
    entry(provider_id)?.set_password(key)?;
    Ok(())
}

pub fn read_key(provider_id: &str) -> AppResult<String> {
    Ok(entry(provider_id)?.get_password()?)
}

pub fn delete_key(provider_id: &str) -> AppResult<()> {
    match entry(provider_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}
