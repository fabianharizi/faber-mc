//! The icon in the system tray (the notification area on Windows, next to the
//! clock). Left-click shows the window; right-click opens a small menu.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::settings::SettingsStore;

/// Bring the main window back from the tray (or from behind other windows).
pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The first time the window hides to the tray, tell the user where the app
/// went (a system notification), so it doesn't look like it quit.
pub fn notify_hidden_once(app: &AppHandle) {
    let Some(settings) = app.state::<SettingsStore>().first_tray_notice() else {
        return;
    };
    let _ = app
        .notification()
        .builder()
        .title("MC Server GUI is still running")
        .body(
            "Your servers keep running in the background. Click the icon in the tray \
             (next to the clock, maybe under ^) to open the app, or right-click it to quit.",
        )
        .show();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = app.state::<SettingsStore>().set(settings).await {
            eprintln!("could not save settings: {e:#}");
        }
    });
}

pub fn create(app: &App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Open MC Server GUI", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &separator, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("MC Server GUI")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_window(app),
            "quit" => crate::request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
