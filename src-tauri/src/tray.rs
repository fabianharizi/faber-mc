//! The icon in the system tray (the notification area on Windows, next to the
//! clock). Left-click shows the window; right-click opens a menu with each
//! server (start, stop, open), "Stop all", the servers folder, settings and quit.
//!
//! Menus can't be edited in place easily, so `refresh` builds a new one each
//! time something changes (a server starts or stops, is created or renamed).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU8, Ordering};

use tauri::image::Image;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

use crate::manager::{ServerManager, Status};
use crate::settings::SettingsStore;
use crate::store::{ServerConfig, ServerStore};

const TRAY_ID: &str = "main";

/// A white "F" on transparent, for dark taskbars and the macOS menu bar.
const WHITE_ICON: &[u8] = include_bytes!("../icons/tray.png");
/// The full-color logo, for light Windows taskbars where white would vanish.
#[cfg(windows)]
const COLOR_ICON: &[u8] = include_bytes!("../icons/32x32.png");

/// Which icon the tray shows now: 0 = not set yet, 1 = white, 2 = color.
static SHOWN_ICON: AtomicU8 = AtomicU8::new(0);

/// The icon that contrasts with the taskbar: (id for `SHOWN_ICON`, PNG bytes).
fn wanted_icon() -> (u8, &'static [u8]) {
    #[cfg(windows)]
    if crate::system::taskbar_is_light() {
        return (2, COLOR_ICON);
    }
    (1, WHITE_ICON)
}

/// Switch the tray icon if the taskbar's light/dark setting changed. Windows
/// has no event for that, so this runs on theme changes and on hover.
pub fn update_icon(app: &AppHandle) {
    let (id, bytes) = wanted_icon();
    if SHOWN_ICON.load(Ordering::Relaxed) == id {
        return;
    }
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    // A template icon on macOS: the system recolors it for light and dark
    // menu bars. Elsewhere it's a normal icon.
    match Image::from_bytes(bytes) {
        Ok(icon) => {
            if tray.set_icon_templated(Some(icon)).is_ok() {
                SHOWN_ICON.store(id, Ordering::Relaxed);
            }
        }
        Err(e) => log::warn!("tray: could not load the icon: {e}"),
    }
}

/// Bring the main window back from the tray (or from behind other windows).
pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Show the window on a page (a path of the UI's router, like "/settings").
fn open_page(app: &AppHandle, path: &str) {
    show_window(app);
    let _ = app.emit("navigate", path);
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

/// The first time the window hides to the tray, tell the user where the app
/// went (a system notification), so it doesn't look like it quit.
pub fn notify_hidden_once(app: &AppHandle) {
    let Some(settings) = app.state::<SettingsStore>().first_tray_notice() else {
        return;
    };
    notify(
        app,
        "Faber is still running",
        "Your servers keep running in the background. Click the tray icon to open the app.",
    );
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = app.state::<SettingsStore>().set(settings).await {
            log::warn!("could not save settings: {e:#}");
        }
    });
}

pub fn create(app: &App) -> tauri::Result<()> {
    // Starts with the basic menu; `refresh` fills in the servers right after.
    let menu = build_menu(app.handle(), &[], &HashMap::new())?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Faber")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu_click(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => show_window(tray.app_handle()),
            TrayIconEvent::Enter { .. } => update_icon(tray.app_handle()),
            _ => {}
        });
    let (id, bytes) = wanted_icon();
    tray = tray.icon_templated(Image::from_bytes(bytes)?);
    tray.build(app)?;
    SHOWN_ICON.store(id, Ordering::Relaxed);
    refresh(app.handle());
    Ok(())
}

/// Rebuild the menu from the current servers and their status. Runs in the
/// background, so it's safe to call from anywhere.
pub fn refresh(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let servers = match app.state::<ServerStore>().list().await {
            Ok(servers) => servers,
            Err(e) => {
                log::warn!("tray: could not list servers: {e:#}");
                return;
            }
        };
        let statuses: HashMap<String, Status> = app
            .state::<ServerManager>()
            .all()
            .await
            .into_iter()
            .map(|r| (r.id, r.status))
            .collect();
        let Some(tray) = app.tray_by_id(TRAY_ID) else {
            return;
        };
        match build_menu(&app, &servers, &statuses) {
            Ok(menu) => {
                let _ = tray.set_menu(Some(menu));
            }
            Err(e) => log::warn!("tray: could not build the menu: {e}"),
        }
    });
}

/// Windows menus treat `&` as a keyboard-shortcut marker; `&&` shows one `&`.
fn menu_text(text: &str) -> String {
    if cfg!(windows) {
        text.replace('&', "&&")
    } else {
        text.to_string()
    }
}

fn status_text(status: Status) -> &'static str {
    match status {
        Status::Stopped => "Stopped",
        Status::Installing => "Installing…",
        Status::Starting => "Starting…",
        Status::Running => "Running",
        Status::Stopping => "Stopping…",
        Status::Crashed => "Crashed",
    }
}

fn build_menu<R: Runtime, M: Manager<R>>(
    app: &M,
    servers: &[ServerConfig],
    statuses: &HashMap<String, Status>,
) -> tauri::Result<Menu<R>> {
    let status_of = |id: &str| statuses.get(id).copied().unwrap_or(Status::Stopped);
    let running = servers
        .iter()
        .filter(|s| matches!(status_of(&s.id), Status::Starting | Status::Running))
        .count();

    let open = MenuItem::with_id(app, "show", "Open Faber", true, None::<&str>)?;
    let summary_text = match (servers.len(), running) {
        (0, _) => "No servers yet".to_string(),
        (_, 0) => "No servers running".to_string(),
        (_, 1) => "1 server running".to_string(),
        (_, n) => format!("{n} servers running"),
    };
    let summary = MenuItem::with_id(app, "summary", summary_text, false, None::<&str>)?;

    // One submenu per server: "Survival · Running" → Open / Start or Stop.
    let mut server_menus = Vec::new();
    for server in servers {
        let status = status_of(&server.id);
        let (action_id, action_text, enabled) = match status {
            Status::Stopped | Status::Crashed => ("start", "Start", true),
            Status::Starting | Status::Running => ("stop", "Stop", true),
            Status::Installing => ("start", "Installing…", false),
            Status::Stopping => ("stop", "Stopping…", false),
        };
        let action = MenuItem::with_id(
            app,
            format!("server:{action_id}:{}", server.id),
            action_text,
            enabled,
            None::<&str>,
        )?;
        let page = MenuItem::with_id(
            app,
            format!("server:open:{}", server.id),
            "Open in Faber",
            true,
            None::<&str>,
        )?;
        let label = format!("{} · {}", menu_text(&server.name), status_text(status));
        server_menus.push(Submenu::with_items(app, label, true, &[&action, &page])?);
    }

    let stop_all = MenuItem::with_id(
        app,
        "stop-all",
        "Stop all servers",
        running > 0,
        None::<&str>,
    )?;
    let folder = MenuItem::with_id(app, "folder", "Open servers folder", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Faber", true, None::<&str>)?;
    let separator = || PredefinedMenuItem::separator(app);

    let (sep1, sep2, sep3) = (separator()?, separator()?, separator()?);
    let mut items: Vec<&dyn IsMenuItem<R>> = vec![&open, &sep1, &summary];
    for menu in &server_menus {
        items.push(menu);
    }
    items.extend([
        &sep2 as &dyn IsMenuItem<R>,
        &stop_all,
        &folder,
        &settings,
        &sep3,
        &quit,
    ]);
    Menu::with_items(app, &items)
}

fn on_menu_click(app: &AppHandle, id: &str) {
    match id {
        "show" => show_window(app),
        "settings" => open_page(app, "/settings"),
        "folder" => open_servers_folder(app),
        "quit" => crate::request_quit(app),
        "stop-all" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                app.state::<ServerManager>().stop_all(&app).await;
            });
        }
        _ => {
            if let Some(rest) = id.strip_prefix("server:")
                && let Some((action, server_id)) = rest.split_once(':')
            {
                server_action(app, action, server_id.to_string());
            }
        }
    }
}

fn open_servers_folder(app: &AppHandle) {
    let Ok(dir) = app.path().app_data_dir().map(|d| d.join("servers")) else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    if let Err(e) = app.opener().open_path(dir.to_string_lossy(), None::<&str>) {
        notify(app, "Couldn't open the servers folder", &e.to_string());
    }
}

fn server_action(app: &AppHandle, action: &str, id: String) {
    let page = format!("/servers/{id}");
    match action {
        "open" => open_page(app, &page),
        "stop" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = app.state::<ServerManager>().stop(&app, &id).await {
                    notify(&app, "Couldn't stop the server", &format!("{e:#}"));
                }
            });
        }
        "start" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let store = app.state::<ServerStore>();
                let Ok(config) = store.get(&id).await else {
                    return;
                };
                // Installing and the EULA need the window (progress, a dialog).
                if config.installed().is_none() || !config.eula_accepted {
                    open_page(&app, &page);
                    return;
                }
                let manager = app.state::<ServerManager>();
                if let Err(e) = crate::commands::start(&app, &store, &manager, &id).await {
                    notify(&app, &format!("Couldn't start {}", config.name), &e.message);
                }
            });
        }
        _ => {}
    }
}
