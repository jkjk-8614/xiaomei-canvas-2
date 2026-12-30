mod browser;
mod canvas;
mod chat;
mod comfy;
mod commands;
mod commerce;
mod db;
mod error;
mod generation;
mod library;
mod video_tools;
mod network;
mod platforms;
mod updates;
mod video_workbench;

// Preserve crate-level paths for IPC registration and cross-feature calls.
use canvas::{
    canvas_background, canvas_chats, canvas_compression, canvas_documents, canvas_fonts,
    canvas_layer_psd, canvas_layers, canvas_long_slices, canvas_mcp, canvas_nodes,
    canvas_perspective, canvas_poisson, canvas_portrait, canvas_storyboard, canvas_vector,
    canvas_video_analysis, canvas_workflow_zip, canvases,
};
use chat::{chat_client, chat_sessions, chat_stream, video_breakdown};
use comfy::{comfy_editor, comfy_manager, comfy_workflows};
use commerce::{commerce_browser, ecommerce};
use generation::{image_client, tasks};
use library::{assets, media_storage, project_import, prompts, skills};
use platforms::{dreamina_approval, google_flow, local_cli, providers, secrets, web_provider, yanzu};
#[cfg(windows)]
use generation::image_notifications;

use std::sync::Arc;
use tauri::Manager;

fn preview_empty_response(status: tauri::http::StatusCode) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        .body(Vec::new())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

fn serve_canvas_preview(
    ctx: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    if ctx.webview_label() != "main" {
        responder.respond(preview_empty_response(tauri::http::StatusCode::FORBIDDEN));
        return;
    }
    let method = request.method().clone();
    if method == tauri::http::Method::OPTIONS {
        responder.respond(preview_empty_response(tauri::http::StatusCode::NO_CONTENT));
        return;
    }
    if method != tauri::http::Method::GET && method != tauri::http::Method::HEAD {
        responder.respond(preview_empty_response(tauri::http::StatusCode::METHOD_NOT_ALLOWED));
        return;
    }
    let token = request.uri().path().trim_start_matches('/').to_string();
    let Some(registry) = ctx.app_handle().try_state::<Arc<assets::PreviewRegistry>>() else {
        responder.respond(preview_empty_response(tauri::http::StatusCode::SERVICE_UNAVAILABLE));
        return;
    };
    let Some(entry) = registry.resolve(&token) else {
        responder.respond(preview_empty_response(tauri::http::StatusCode::NOT_FOUND));
        return;
    };
    if method == tauri::http::Method::HEAD {
        let response = tauri::http::Response::builder()
            .status(tauri::http::StatusCode::OK)
            .header("Content-Type", entry.mime)
            .header("Cache-Control", "public, max-age=31536000, immutable")
            .header("Access-Control-Allow-Origin", "*")
            .body(Vec::new())
            .unwrap_or_else(|_| preview_empty_response(tauri::http::StatusCode::INTERNAL_SERVER_ERROR));
        responder.respond(response);
        return;
    }
    tauri::async_runtime::spawn_blocking(move || match std::fs::read(&entry.path) {
        Ok(bytes) => {
            let response = tauri::http::Response::builder()
                .status(tauri::http::StatusCode::OK)
                .header("Content-Type", entry.mime)
                .header("Cache-Control", "public, max-age=31536000, immutable")
                .header("Access-Control-Allow-Origin", "*")
                .body(bytes)
                .unwrap_or_else(|_| preview_empty_response(tauri::http::StatusCode::INTERNAL_SERVER_ERROR));
            responder.respond(response);
        }
        Err(_) => responder.respond(preview_empty_response(tauri::http::StatusCode::NOT_FOUND)),
    });
}

fn main_webview_only(
    handler: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if invoke.message.webview().label() != "main" {
            invoke.resolver.reject("此网页无权调用应用命令");
            return true;
        }
        handler(invoke)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .manage(canvas_mcp::Bridge::default())
    .manage(Arc::new(assets::PreviewRegistry::default()))
    .manage(Arc::new(browser::MainDownloadRegistry::default()))
    .register_asynchronous_uri_scheme_protocol("xmpreview", serve_canvas_preview)
    .plugin(tauri::plugin::Builder::<tauri::Wry>::new("main-navigation")
      .on_navigation(|view, url| view.label() != "main" || browser::main_page(url, view.app_handle().config().build.dev_url.as_ref()))
      .build())
    .on_window_event(|window, event| {
      if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
        browser::clear_pending_main_downloads();
        for (label, child) in window.app_handle().webview_windows() {
          if label.starts_with("web-provider-") { let _ = child.destroy(); }
        }
      }
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      #[cfg(all(windows, target_arch = "x86_64"))]
      updates::cleanup_installed_package(app.handle());
      let data_dir = app.path().app_data_dir()?;
      video_tools::init(app.path().app_local_data_dir()?);
      google_flow::init(app.path().app_local_data_dir()?);
      let conn = db::open(&data_dir.join("xiaomei-canvas.sqlite"))?;
      let running = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(data_dir.join("canvas-runtime.lock"))?;
      // Recover after the last app instance exits, without changing jobs another instance owns.
      match running.try_lock() {
        Ok(()) => {
          canvas_layers::recover(&conn)?;
          tasks::recover_interrupted(&conn)?;
          video_workbench::recover_interrupted(&conn)?;
          running.unlock()?;
        }
        Err(std::fs::TryLockError::WouldBlock) => {}
        Err(std::fs::TryLockError::Error(error)) => return Err(error.into()),
      }
      running.lock_shared()?;
      app.manage(running);
      let state = commands::AppState::from_installation(conn, data_dir.clone())?;
      commands::spawn_worker(state.clone(), app.handle().clone());
      app.manage(state);
      app.manage(canvas_nodes::CanvasFusionJobs::default());
      if let Some(main_window) = app.get_webview_window("main") {
        browser::attach_main_downloads(&main_window);
      }
      Ok(())
    })
    .invoke_handler(main_webview_only(tauri::generate_handler![
      canvas_mcp::canvas_mcp_start,
      canvas_chats::canvas_codex_history,
      canvas_chats::canvas_codex_delete_chat,
      canvas_chats::canvas_codex_save,
      canvas_mcp::canvas_mcp_stop,
      canvas_mcp::canvas_mcp_reply,
      canvas_mcp::canvas_mcp_install,
      canvas_mcp::canvas_codex_send,
      canvas_mcp::canvas_codex_interrupt,
      updates::check_app_update,
      project_import::scan_classic_projects,
      project_import::read_classic_canvas,
      project_import::resolve_workflow_media,
      project_import::import_classic_projects,
      media_storage::get_media_storage,
      media_storage::gallery::list_media_storage_images,
      media_storage::gallery::upload_media_storage_image,
      media_storage::gallery::delete_media_storage_images,
      media_storage::gallery::download_media_storage_image,
      media_storage::save_media_storage,
      media_storage::test_media_storage,
      commands::list_providers,
      commands::create_provider,
      commands::update_provider,
      commands::delete_provider,
      commands::set_provider_key,
      commands::add_provider_key,
      commands::activate_provider_key,
      commands::delete_provider_key,
      commands::clear_provider_key,
      commands::list_tasks,
      commands::task_activity,
      commands::create_task,
      dreamina_approval::dreamina_pending_quote,
      dreamina_approval::answer_dreamina_quote,
      commands::cancel_task,
      commands::retry_task,
      commands::supplement_task,
      commands::delete_task,
      commands::remove_canvas_log,
      commands::discover_provider_models,
      commands::enable_cli_provider,
      web_provider::web_platforms,
      web_provider::doubao::doubao_controls,
      web_provider::open_web_platform,
      web_provider::resume_flow_login,
      web_provider::clear_web_session,
      web_provider::web_media,
      web_provider::open_web_extension,
      web_provider::receive_web_downloads,
      web_provider::import_web_media,
      web_provider::send_web_media,
      commands::get_task,
      commands::detect_cli,
      commands::doubao_dispatch_models,
      local_cli::updates::check_cli_update,
      local_cli::updates::install_cli_update,
      local_cli::installer::install_local_cli,
      commands::open_cli_login,
      commands::web_search_key_status,
      commands::save_web_search_key,
      commands::clear_web_search_key,
      commands::search_web,
      commands::read_image_data_url,
      commands::register_canvas_original,
      commands::read_canvas_image_preview,
      commands::read_canvas_video_poster,
      commands::canvas_clipboard_files,
      commands::save_canvas_clipboard_image,
      commands::protect_canvas_images,
      canvas_fonts::list_canvas_fonts,
      canvas_fonts::check_canvas_fonts,
      canvas_workflow_zip::read_canvas_workflow_zip,
      canvas_nodes::pick_canvas_files,
      canvas_nodes::copy_canvas_image,
      canvas_nodes::save_canvas_files,
      canvas_nodes::open_canvas_file,
      canvas_nodes::drag_history_image,
      canvas_nodes::read_canvas_media,
      browser::main_download::register_main_media_download,
      browser::main_download::unregister_main_media_download,
      canvas_nodes::read_canvas_table_file,
      canvas_documents::inspect_canvas_document,
      canvas_nodes::edit_canvas_image,
      canvas_compression::inspect_canvas_compression,
      canvas_compression::compress_canvas_image,
      canvas_nodes::erase_canvas_region,
      canvas_nodes::prepare_canvas_perspective,
      canvas_nodes::split_canvas_grid,
      canvas_long_slices::download_canvas_long_slices,
      canvas_long_slices::split_canvas_long_image,
      canvas_storyboard::compose_storyboard_grid,
      canvas_storyboard::export_storyboard,
      canvas_vector::vectorize_canvas_image,
      canvas_nodes::prepare_canvas_fusion,
      canvas_nodes::cancel_canvas_fusion,
      canvas_background::prepare_canvas_background,
      canvas_background::remove_canvas_background,
      canvas_portrait::read_canvas_portrait_model,
      canvas_portrait::save_canvas_portrait_image,
      canvas_layers::studio::canvas_layer_studio,
      canvas_layers::get_canvas_layer_jobs,
      canvas_layers::start_canvas_layer_job,
      canvas_layers::cancel_canvas_layer_job,
      canvas_layers::retry_canvas_layer,
      canvas_layers::export_canvas_layer_psd,
      canvas_layers::open_canvas_layer_photoshop,
      canvas_nodes::canvas_image_size,
      canvas_video_analysis::segments::canvas_video_cuts,
      canvas_video_analysis::processing::canvas_process_video,
      canvas_video_analysis::processing::depth::canvas_image_depth,
      canvas_video_analysis::processing::media_catalog::canvas_media_models,
      canvas_video_analysis::segments::canvas_dialogue_pauses,
      canvas_video_analysis::segments::canvas_video_segment,
      canvas_video_analysis::edits::canvas_edit_video,
      canvas_video_analysis::canvas_video_sheet,
      canvas_video_analysis::canvas_video_probe,
      video_tools::install_video_tools,
      canvas_nodes::export_canvas_timeline,
      canvas_nodes::start_canvas_video,
      canvas_nodes::cancel_canvas_video_submission,
      canvas_nodes::canvas_video_status,
      commands::list_prompt_templates,
      commands::create_prompt_template,
      commands::update_prompt_template,
      commands::delete_prompt_template,
      commands::list_assets,
      commands::list_asset_folders,
      commands::save_asset_folder,
      commands::trash_asset_folder,
      commands::save_canvas_asset,
      commands::move_collection_asset,
      commands::scan_asset_directory,
      commands::read_asset_preview,
      commands::import_asset,
      commands::update_asset,
      commands::trash_asset,
      commands::list_unreferenced_assets,
      commands::trash_unreferenced_assets,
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
      commands::trash_canvases,
      commands::manage_canvas_folder,
      commands::list_canvas_workflows,
      commands::save_canvas_workflow,
      commands::delete_canvas_workflow,
      commands::list_skills,
      commands::create_skill,
      commands::update_skill,
      commands::delete_skill,
      commands::run_multimodal_chat,
      commands::run_canvas_chat_stream,
      commands::run_canvas_video_breakdown_stream,
      commands::cancel_canvas_chat,
      commands::list_chat_sessions,
      commands::create_chat_session,
      commands::rename_chat_session,
      commands::delete_chat_session,
      commands::update_chat_session,
      commands::list_chat_messages,
      commands::chat_session_usage,
      commands::send_chat_message,
      commands::retry_chat_message,
      commands::cancel_chat_message,
      commands::get_app_preferences,
      commands::save_app_preferences,
      commands::pick_folder,
      commands::open_folder,
      commands::open_external_url,
      commands::hide_to_tray,
      commands::probe_comfy,
      commands::list_comfy_models,
      comfy_editor::display_comfy_editor,
      commands::detect_comfy_installs,
      commands::launch_comfy,
      commands::comfy_setup_info,
      commands::set_comfy_autostart,
      commands::start_comfy,
      commands::stop_comfy,
      commands::read_comfy_log,
      commands::open_comfy_folder,
      commands::start_comfy_desktop_install,
      commands::comfy_desktop_install_status,
      commands::cancel_comfy_desktop_install,
      commands::list_comfy_workflows,
      commands::import_comfy_workflow,
      commands::update_comfy_workflow_form,
      commands::rename_comfy_workflow,
      commands::delete_comfy_workflow,
      commands::queue_comfy_workflow,
      commands::comfy_workflow_status,
      commands::save_comfy_output,
      commands::save_retouch_to_canvas,
      commerce_browser::commerce_browser_open,
      commerce_browser::commerce_browser_bounds,
      commerce_browser::commerce_browser_close,
      commerce_browser::commerce_browser_navigate,
      commerce_browser::commerce_browser_zoom,
      commerce_browser::profile::commerce_browser_profile,
      commerce_browser::commerce_browser_snapshot,
      commerce_browser::commerce_collect_feedback,
      commerce_browser::commerce_cancel_collect,
      commerce_browser::commerce_collect_detail_images,
      commerce_browser::commerce_build_detail_long,
      commerce_browser::commerce_send_assets_to_canvas,
      commerce_browser::commerce_export_materials,
      commerce_browser::commerce_prepare_reference_images,
      commerce_browser::commerce_fetch_page_meta,
      commands::send_commerce_to_canvas,
      commands::list_ecommerce_presets,
      commands::save_ecommerce_preset,
      commands::delete_ecommerce_preset,
      commands::list_video_jobs,
      commands::submit_video_workbench_job,
      commands::retry_video_workbench_job,
      commands::video_download_progress,
      commands::poll_video_workbench_job,
      commands::cancel_video_workbench_job,
      commands::delete_video_workbench_job,
    ]))
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
