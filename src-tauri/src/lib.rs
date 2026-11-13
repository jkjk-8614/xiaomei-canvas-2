mod assets;
mod commands;
mod db;
mod error;
mod image_client;
mod prompts;
mod providers;
mod secrets;
mod tasks;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      let data_dir = app.path().app_data_dir()?;
      let conn = db::open(&data_dir.join("xiaomei-canvas.sqlite"))?;
      let state = commands::AppState::new(conn, data_dir.join("outputs"));
      commands::spawn_worker(state.clone());
      app.manage(state);
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      commands::list_providers,
      commands::create_provider,
      commands::update_provider,
      commands::delete_provider,
      commands::set_provider_key,
      commands::clear_provider_key,
      commands::list_tasks,
      commands::create_task,
      commands::cancel_task,
      commands::retry_task,
      commands::delete_task,
      commands::fetch_provider_models,
      commands::read_image_data_url,
      commands::list_prompt_templates,
      commands::create_prompt_template,
      commands::update_prompt_template,
      commands::delete_prompt_template,
      commands::list_assets,
      commands::import_asset,
      commands::update_asset,
      commands::trash_asset,
      commands::restore_asset,
      commands::purge_asset,
      commands::pick_image_files,
      commands::load_canvas_graph,
      commands::save_canvas_graph,
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
