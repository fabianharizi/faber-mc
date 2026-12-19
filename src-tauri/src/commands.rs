//! The commands the app's UI calls (`invoke("list_servers")` etc.).
//!
//! Each one is a thin wrapper: it pulls what it needs out of Tauri's managed
//! state and calls into the real logic (store.rs, mojang.rs, ...). Errors are
//! converted to `CommandError` by `?` (see error.rs).

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CommandResult, UserError};
use crate::manager::{RuntimeInfo, ServerManager};
use crate::settings::{AppSettings, SettingsStore};
use crate::store::{NewServer, ServerConfig, ServerStore};
use crate::{install, mojang, playit, properties};

#[tauri::command]
pub async fn list_servers(store: State<'_, ServerStore>) -> CommandResult<Vec<ServerConfig>> {
    Ok(store.list().await?)
}

#[tauri::command]
pub async fn get_server(store: State<'_, ServerStore>, id: String) -> CommandResult<ServerConfig> {
    Ok(store.get(&id).await?)
}

#[tauri::command]
pub async fn create_server(
    store: State<'_, ServerStore>,
    server: NewServer,
) -> CommandResult<ServerConfig> {
    Ok(store.create(server).await?)
}

#[tauri::command]
pub async fn rename_server(
    store: State<'_, ServerStore>,
    id: String,
    name: String,
) -> CommandResult<ServerConfig> {
    Ok(store.rename(&id, &name).await?)
}

#[tauri::command]
pub async fn delete_server(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<()> {
    if manager.is_active(&id).await {
        return Err(anyhow::Error::from(UserError::Invalid(
            "stop the server before deleting it".into(),
        ))
        .into());
    }
    Ok(store.delete(&id).await?)
}

// ---- Running servers ---------------------------------------------------

#[tauri::command]
pub async fn get_runtime(
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<RuntimeInfo> {
    Ok(manager.runtime(&id).await)
}

/// Every server the manager knows about (servers never started this session
/// aren't listed; the UI treats them as stopped).
#[tauri::command]
pub async fn list_runtimes(manager: State<'_, ServerManager>) -> CommandResult<Vec<RuntimeInfo>> {
    Ok(manager.all().await)
}

/// The recent console lines, for when the console view opens.
#[tauri::command]
pub async fn get_log(manager: State<'_, ServerManager>, id: String) -> CommandResult<Vec<String>> {
    Ok(manager.log(&id).await)
}

/// Download the server jar and Java for this server. Progress arrives as
/// `install-progress` events.
#[tauri::command]
pub async fn install_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<ServerConfig> {
    let config = store.get(&id).await?;
    let dir = store.server_dir(&id)?;
    manager.begin_install(&app, &id).await?;

    let result = install::install(&app, &config, &dir).await;
    // Whatever happened, the server isn't "installing" anymore.
    let error = result.as_ref().err().map(|e| format!("{e:#}"));
    manager.end_install(&app, &id, error).await;

    let installed = result?;
    Ok(store.update(&id, |c| c.install = Some(installed)).await?)
}

/// Only called after the user explicitly agreed to the EULA in the UI.
#[tauri::command]
pub async fn accept_eula(store: State<'_, ServerStore>, id: String) -> CommandResult<ServerConfig> {
    Ok(store.update(&id, |c| c.eula_accepted = true).await?)
}

#[tauri::command]
pub async fn start_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<()> {
    let config = store.get(&id).await?;
    let invalid = |msg: &str| -> CommandResult<()> {
        Err(anyhow::Error::from(UserError::Invalid(msg.into())).into())
    };
    let Some(installed) = config.installed() else {
        return invalid("install the server first");
    };
    if !config.eula_accepted {
        return invalid("you need to accept the Minecraft EULA first");
    }
    let java = install::java_for(&app, installed).await?;
    let dir = store.server_dir(&id)?;

    // Minecraft reads these on start. Written every time, so changes in the
    // app (like the port) always apply.
    tokio::fs::write(
        dir.join("eula.txt"),
        "# Accepted by the user in MC Server GUI (https://aka.ms/MinecraftEULA)\neula=true\n",
    )
    .await
    .map_err(anyhow::Error::from)?;
    properties::set(
        &dir.join("server.properties"),
        "server-port",
        &config.port.to_string(),
    )
    .await?;

    // Check the port is free right before starting. Minecraft would also
    // notice, but only deep inside its log.
    if std::net::TcpListener::bind(("0.0.0.0", config.port)).is_err() {
        return invalid(&format!(
            "port {} is already in use by another program (or another server)",
            config.port
        ));
    }

    manager
        .start(&app, &id, &java, &dir, config.memory_mb)
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn stop_server(
    app: AppHandle,
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<()> {
    Ok(manager.stop(&app, &id).await?)
}

/// Kill the process without saving. Only for a server that hangs while stopping.
#[tauri::command]
pub async fn force_stop_server(manager: State<'_, ServerManager>, id: String) -> CommandResult<()> {
    manager.kill(&id, None).await;
    Ok(())
}

#[tauri::command]
pub async fn send_command(
    app: AppHandle,
    manager: State<'_, ServerManager>,
    id: String,
    command: String,
) -> CommandResult<()> {
    Ok(manager.send_command(&app, &id, &command).await?)
}

// ---- Quitting ------------------------------------------------------------

/// Set once the user confirmed quitting, so the close handler lets it through.
#[derive(Default)]
pub struct Quitting(pub AtomicBool);

/// Stop all servers cleanly, then exit. Called from the "servers are
/// running" dialog when the user closes the window.
#[tauri::command]
pub async fn quit_app(
    app: AppHandle,
    manager: State<'_, ServerManager>,
    quitting: State<'_, Quitting>,
) -> CommandResult<()> {
    quitting.0.store(true, Ordering::SeqCst);
    manager.stop_all(&app).await;
    playit::stop(&app).await;
    app.exit(0);
    Ok(())
}

/// Open the server's folder in Explorer / Finder / the file manager.
#[tauri::command]
pub async fn open_server_folder(
    app: AppHandle,
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<()> {
    let dir = store.server_dir(&id)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(anyhow::Error::from)?;
    Ok(())
}

#[tauri::command]
pub async fn list_versions(
    include_snapshots: Option<bool>,
) -> CommandResult<Vec<mojang::McVersion>> {
    Ok(mojang::list_versions(include_snapshots.unwrap_or(false)).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    data_dir: String,
}

/// Shown on the Settings page.
#[tauri::command]
pub fn app_info(app: AppHandle) -> CommandResult<AppInfo> {
    let data_dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: data_dir.display().to_string(),
    })
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle) -> CommandResult<()> {
    let dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    std::fs::create_dir_all(&dir).map_err(anyhow::Error::from)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(anyhow::Error::from)?;
    Ok(())
}

// ---- App settings ----------------------------------------------------------

#[tauri::command]
pub fn get_settings(settings: State<'_, SettingsStore>) -> AppSettings {
    settings.get()
}

#[tauri::command]
pub async fn update_settings(
    store: State<'_, SettingsStore>,
    settings: AppSettings,
) -> CommandResult<AppSettings> {
    store.set(settings.clone()).await?;
    Ok(settings)
}
