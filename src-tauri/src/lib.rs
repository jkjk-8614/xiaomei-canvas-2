mod assets;
mod canvases;
mod chat_client;
mod comfy_manager;
mod commands;
mod db;
mod error;
mod image_client;
mod local_cli;
mod prompts;
mod providers;
mod secrets;
mod skills;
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
      let state = commands::AppState::new(conn, data_dir.join("outputs"), data_dir.clone());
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
      commands::enable_cli_provider,
      commands::detect_cli,
      commands::open_cli_login,
      commands::web_search_key_status,
      commands::save_web_search_key,
      commands::clear_web_search_key,
      commands::search_web,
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
      commands::list_canvases,
      commands::create_canvas,
      commands::rename_canvas,
      commands::update_canvas_graph,
      commands::delete_canvas,
      commands::get_canvas_workspace,
      commands::manage_canvas,
      commands::manage_canvas_folder,
      commands::list_canvas_workflows,
      commands::save_canvas_workflow,
      commands::delete_canvas_workflow,
      commands::list_skills,
      commands::create_skill,
      commands::delete_skill,
      commands::run_multimodal_chat,
      commands::get_app_preferences,
      commands::save_app_preferences,
      commands::pick_folder,
      commands::hide_to_tray,
      commands::probe_comfy,
      commands::detect_comfy_installs,
      commands::launch_comfy,
      commands::comfy_setup_info,
      commands::set_comfy_autostart,
      commands::start_comfy,
      commands::stop_comfy,
      commands::read_comfy_log,
      commands::open_comfy_folder,
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
