use super::*;

#[tauri::command]
pub fn load_canvas_graph(state: State<'_, AppState>) -> AppResult<Option<String>> {
    use rusqlite::OptionalExtension;
    let conn = lock(&state)?;
    let raw = conn
        .query_row(
            "SELECT value FROM kv_store WHERE key = 'canvas_graph'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok(raw)
}

#[tauri::command]
pub fn save_canvas_graph(state: State<'_, AppState>, graph_json: String) -> AppResult<()> {
    let conn = lock(&state)?;
    conn.execute(
        "INSERT INTO kv_store (key, value, updated_at)
         VALUES ('canvas_graph', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![graph_json, crate::db::now()],
    )?;
    Ok(())
}

#[tauri::command]
pub fn list_canvases(state: State<'_, AppState>) -> AppResult<Vec<CanvasProject>> {
    let conn = lock(&state)?;
    canvases::list(&conn)
}

#[tauri::command]
pub fn create_canvas(
    state: State<'_, AppState>,
    input: CanvasCreateInput,
) -> AppResult<CanvasProject> {
    let conn = lock(&state)?;
    canvases::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn rename_canvas(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> AppResult<CanvasProject> {
    let conn = lock(&state)?;
    canvases::rename(&conn, &id, &title)
}

#[tauri::command(async)]
pub fn update_canvas_graph(
    state: State<'_, AppState>,
    id: String,
    graph_json: String,
) -> AppResult<CanvasProject> {
    let conn = lock(&state)?;
    canvases::save_graph(&conn, &id, &graph_json)
}

#[tauri::command]
pub fn delete_canvas(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::delete(&conn, &id)
}

#[tauri::command]
pub fn get_canvas_workspace(state: State<'_, AppState>) -> AppResult<CanvasWorkspace> {
    let conn = lock(&state)?;
    canvases::workspace(&conn)
}

#[tauri::command]
pub fn trash_canvases(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<()> {
    let mut conn = lock(&state)?;
    canvases::trash_canvases(&mut conn, &ids)
}

#[tauri::command]
pub fn manage_canvas(state: State<'_, AppState>, id: String, action: CanvasAction) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::canvas_action(&conn, &id, action)
}

#[tauri::command]
pub fn manage_canvas_folder(state: State<'_, AppState>, action: FolderAction) -> AppResult<Option<String>> {
    let conn = lock(&state)?;
    canvases::folder_action(&conn, action)
}

#[tauri::command]
pub fn list_canvas_workflows(state: State<'_, AppState>) -> AppResult<Vec<CanvasWorkflow>> {
    let conn = lock(&state)?;
    canvases::list_workflows(&conn)
}

#[tauri::command]
pub fn save_canvas_workflow(state: State<'_, AppState>, title: String, graph_json: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::save_workflow(&conn, &new_id(), &title, &graph_json)
}

#[tauri::command]
pub fn delete_canvas_workflow(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    canvases::delete_workflow(&conn, &id)
}

#[tauri::command]
pub fn list_skills(state: State<'_, AppState>) -> AppResult<Vec<Skill>> {
    let conn = lock(&state)?;
    skills::list(&conn)
}

#[tauri::command]
pub fn create_skill(state: State<'_, AppState>, input: SkillInput) -> AppResult<Skill> {
    let conn = lock(&state)?;
    skills::create(&conn, &new_id(), input)
}

#[tauri::command]
pub fn update_skill(state: State<'_, AppState>, id: String, input: SkillUpdate) -> AppResult<Skill> {
    let conn = lock(&state)?;
    skills::update(&conn, &id, input)
}

#[tauri::command]
pub fn delete_skill(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = lock(&state)?;
    skills::delete(&conn, &id)
}
