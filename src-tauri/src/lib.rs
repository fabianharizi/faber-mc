//! App entry point: registers state and commands with Tauri, and makes sure
//! running servers are stopped cleanly when the app closes.
//!
//! Each `#[tauri::command]` function can be called from React with
//! `invoke("name", { args })`. Long-running work reports back through events
//! (`server-runtime`, `server-log`, `install-progress`, `playit-update`).

mod commands;
mod download;
mod error;
mod fabric;
mod install;
mod java;
mod log_parser;
mod manager;
mod mojang;
mod paper;
mod playit;
mod port_forward;
mod process_guard;
mod properties;
mod settings;
mod sharing;
mod store;
mod system;
mod tray;
mod whitelist;

use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};

/// Should closing the app be paused to ask the user first? Yes if any server
/// is busy and the user hasn't already confirmed.
fn should_ask_before_closing(app: &AppHandle) -> bool {
    let confirmed = app.state::<commands::Quitting>().0.load(Ordering::SeqCst);
    !confirmed && app.state::<manager::ServerManager>().any_active_now()
}

/// "Quit" from the tray menu: ask first if servers run, otherwise quit now.
pub(crate) fn request_quit(app: &AppHandle) {
    if should_ask_before_closing(app) {
        tray::show_window(app);
        let _ = app.emit("close-requested", ());
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        playit::stop(&app).await;
        port_forward::close_all(&app).await;
        app.exit(0);
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(manager::ServerManager::default())
        .manage(commands::Quitting::default())
        .manage(playit::PlayitState::default())
        .manage(port_forward::PortForwardState::default())
        // `setup` runs once at startup, when the app's data folder is known.
        .setup(|app| {
            let servers_dir = app.path().app_data_dir()?.join("servers");
            app.manage(store::ServerStore::new(servers_dir));
            let settings_path = app.path().app_data_dir()?.join("settings.json");
            app.manage(settings::SettingsStore::load(settings_path));
            tray::create(app)?;
            Ok(())
        })
        // Closing the window either hides it to the tray (the default), or
        // quits. Quitting while servers run asks first: the UI shows the
        // "stop servers and quit?" dialog, which calls `quit_app`.
        .on_window_event(|window, event| {
            if let WindowEvent::ThemeChanged(_) = event {
                tray::update_icon(window.app_handle());
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let quitting = app.state::<commands::Quitting>().0.load(Ordering::SeqCst);
                if !quitting && app.state::<settings::SettingsStore>().get().close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    tray::notify_hidden_once(app);
                } else if should_ask_before_closing(app) {
                    api.prevent_close();
                    let _ = app.emit("close-requested", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // Servers
            commands::list_servers,
            commands::get_server,
            commands::create_server,
            commands::get_server_icon,
            commands::rename_server,
            commands::delete_server,
            commands::open_server_folder,
            commands::list_versions,
            commands::update_launch_settings,
            commands::change_version,
            commands::get_properties,
            commands::set_properties,
            // Running servers
            commands::get_runtime,
            commands::list_runtimes,
            commands::get_log,
            commands::install_server,
            commands::accept_eula,
            commands::start_server,
            commands::restart_server,
            commands::stop_server,
            commands::force_stop_server,
            commands::send_command,
            // App
            commands::app_info,
            commands::open_data_folder,
            commands::quit_app,
            commands::get_settings,
            commands::list_java_runtimes,
            commands::remove_java_runtime,
            commands::update_settings,
            // Sharing
            commands::set_sharing,
            commands::lan_address,
            commands::playit_status,
            commands::playit_connect,
            commands::playit_cancel_connect,
            commands::playit_disconnect,
            commands::port_forward_status,
            commands::port_forward_retry,
            commands::check_reachable,
            commands::firewall_status,
            commands::allow_firewall,
            commands::get_whitelist,
            commands::whitelist_add,
            commands::whitelist_remove,
            commands::set_whitelist_enabled,
            commands::dismiss_notice,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // Other ways to quit (e.g. Cmd+Q on macOS) end up here: same check.
    app.run(|app, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            // `code` is `Some` when we called `app.exit()` ourselves.
            if code.is_none() && should_ask_before_closing(app) {
                api.prevent_exit();
                let _ = app.emit("close-requested", ());
            }
        }
    });
}
