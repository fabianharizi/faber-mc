//! App entry point: registers state and commands with Tauri, and makes sure
//! running servers are stopped cleanly when the app closes.
//!
//! Each `#[tauri::command]` function can be called from React with
//! `invoke("name", { args })`. Long-running work reports back through events
//! (`server-runtime`, `server-log`, `install-progress`, `playit-update`).

mod addons;
mod backups;
mod commands;
mod download;
mod error;
mod fabric;
mod install;
mod java;
mod log_parser;
mod logs;
mod manager;
mod mojang;
mod paper;
mod players;
mod playit;
mod port_forward;
mod process_guard;
mod properties;
mod server_import;
mod settings;
mod sharing;
mod store;
mod system;
mod tray;
mod updater;
mod worlds;

use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Listener, Manager, RunEvent, WindowEvent};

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

/// Passed when the OS starts Faber at login: open in the tray, not a window.
const BACKGROUND_ARG: &str = "--background";

/// Start the servers set to "Start when Faber opens" (installed ones whose
/// EULA was accepted; the others need the user first).
fn start_servers_on_launch(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let store = app.state::<store::ServerStore>();
        let manager = app.state::<manager::ServerManager>();
        for server in store.list().await.unwrap_or_default() {
            if !(server.start_with_app && server.eula_accepted && server.installed().is_some()) {
                continue;
            }
            if let Err(e) = commands::start(&app, &store, &manager, &server.id).await {
                log::warn!("could not start {} on launch: {}", server.id, e.message);
            }
        }
    });
}

/// Warnings and errors (and panics) go to `faber.log` in the app's log
/// folder, which "Export logs" in Settings collects; in development they're
/// printed too. Two older files are kept, 2 MB each.
fn logging() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
    std::panic::set_hook({
        let default = std::panic::take_hook();
        Box::new(move |info| {
            log::error!("panic: {info}");
            default(info);
        })
    });
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::LogDir {
            file_name: Some("faber".into()),
        }))
        .target(Target::new(TargetKind::Stdout))
        .level(log::LevelFilter::Info)
        // Libraries only say something when it matters.
        .level_for("reqwest", log::LevelFilter::Warn)
        .level_for("hyper_util", log::LevelFilter::Warn)
        .max_file_size(2_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(2))
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // First: a second launch (say, from the Start menu while Faber is
        // already in the tray) shows the running app instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_window(app);
        }))
        .plugin(logging())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![BACKGROUND_ARG]),
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(manager::ServerManager::default())
        .manage(commands::Quitting::default())
        .manage(playit::PlayitState::default())
        .manage(port_forward::PortForwardState::default())
        .manage(backups::BackupState::default())
        .manage(updater::UpdateState::default())
        // `setup` runs once at startup, when the app's data folder is known.
        .setup(|app| {
            let servers_dir = app.path().app_data_dir()?.join("servers");
            app.manage(store::ServerStore::new(servers_dir));
            let settings_path = app.path().app_data_dir()?.join("settings.json");
            app.manage(settings::SettingsStore::load(settings_path));
            tray::create(app)?;
            // The window starts hidden (tauri.conf.json): shown now, unless
            // the OS started Faber at login, where it stays in the tray.
            if !std::env::args().any(|a| a == BACKGROUND_ARG) {
                tray::show_window(app.handle());
            }
            // A pending update installs first (if the user lets it).
            updater::on_launch(app.handle().clone(), start_servers_on_launch);
            // Automatic restarts after a crash (see `manager::RESTART_EVENT`).
            let handle = app.handle().clone();
            app.listen_any(manager::RESTART_EVENT, move |event| {
                let Ok(id) = serde_json::from_str::<String>(event.payload()) else {
                    return;
                };
                let app = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let store = app.state::<store::ServerStore>();
                    let manager = app.state::<manager::ServerManager>();
                    if let Err(e) = commands::start(&app, &store, &manager, &id).await {
                        log::warn!("could not restart {id}: {}", e.message);
                    }
                });
            });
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
            commands::get_players,
            commands::set_auto_restart,
            commands::set_start_with_app,
            commands::autostart_enabled,
            commands::set_autostart,
            commands::list_log_files,
            commands::read_log_file,
            commands::list_backups,
            commands::create_backup,
            commands::delete_backup,
            commands::restore_backup,
            commands::open_backups_folder,
            commands::search_addons,
            commands::installed_addons,
            commands::install_addon,
            commands::set_addon_enabled,
            commands::remove_addon,
            commands::update_addon,
            commands::add_addon_files,
            commands::pick_server_to_import,
            commands::import_server,
            commands::discard_import,
            commands::export_logs,
            commands::update_status,
            commands::check_for_update,
            commands::install_update,
            commands::list_worlds,
            commands::set_active_world,
            commands::create_world,
            commands::delete_world,
            commands::singleplayer_worlds,
            commands::import_singleplayer_world,
            commands::import_world_zip,
            commands::export_world,
            commands::player_action,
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
