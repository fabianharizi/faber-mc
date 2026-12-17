//! The commands the app's UI calls (`invoke("list_servers")` etc.).
//!
//! Each one is a thin wrapper: it pulls what it needs out of Tauri's managed
//! state and calls into the real logic (store.rs, mojang.rs, ...). Errors are
//! converted to `CommandError` by `?` (see error.rs).

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::CommandResult;
use crate::mojang;
use crate::store::{NewServer, ServerConfig, ServerStore};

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
pub async fn delete_server(store: State<'_, ServerStore>, id: String) -> CommandResult<()> {
    Ok(store.delete(&id).await?)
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
