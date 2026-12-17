//! App entry point: registers state and commands with Tauri.
//!
//! Each `#[tauri::command]` function can be called from React with
//! `invoke("name", { args })`. Long-running work reports back through events
//! (`download-progress`, `server-log`, `server-status`, `playit-update`).

mod commands;
mod dev;
mod download;
mod error;
mod java;
mod mojang;
mod playit;
mod server;
mod store;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(dev::DevState::default())
        .manage(server::ServerState::default())
        .manage(playit::PlayitState::default())
        // `setup` runs once at startup, when the app's data folder is known.
        .setup(|app| {
            let servers_dir = app.path().app_data_dir()?.join("servers");
            app.manage(store::ServerStore::new(servers_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Servers
            commands::list_servers,
            commands::get_server,
            commands::create_server,
            commands::rename_server,
            commands::delete_server,
            commands::open_server_folder,
            commands::list_versions,
            // App
            commands::app_info,
            commands::open_data_folder,
            // Dev page (Step 0 experiments)
            dev::prepare_server,
            dev::accept_eula,
            dev::start_server,
            dev::send_command,
            dev::stop_server,
            dev::playit_start,
            dev::playit_stop,
            dev::playit_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
