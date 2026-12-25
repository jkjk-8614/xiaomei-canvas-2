use super::*;

#[tauri::command]
pub fn list_ecommerce_presets(
    state: State<'_, AppState>,
    workflow: Option<String>,
) -> AppResult<Vec<crate::ecommerce::EcommercePreset>> {
    let conn = lock(&state)?;
    crate::ecommerce::list_presets(&conn, workflow.as_deref())
}

#[tauri::command]
pub fn save_ecommerce_preset(
    state: State<'_, AppState>,
    input: crate::ecommerce::SaveEcommercePresetInput,
) -> AppResult<crate::ecommerce::EcommercePreset> {
    let conn = lock(&state)?;
    crate::ecommerce::save_preset(&conn, &new_id(), input)
}

#[tauri::command]
pub fn delete_ecommerce_preset(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    crate::ecommerce::delete_preset(&conn, &id)
}
