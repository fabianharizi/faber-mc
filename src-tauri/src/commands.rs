//! The commands the app's UI calls (`invoke("list_servers")` etc.).
//!
//! Each one is a thin wrapper: it pulls what it needs out of Tauri's managed
//! state and calls into the real logic (store.rs, mojang.rs, ...). Errors are
//! converted to `CommandError` by `?` (see error.rs).

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CommandError, CommandResult, UserError};
use crate::manager::{Launch, RuntimeInfo, ServerManager};
use crate::properties::Property;
use crate::settings::{AppSettings, SettingsStore};
use crate::store::{NewServer, Platform, ServerConfig, ServerStore};
use crate::{fabric, install, mojang, paper, playit, properties, system};

/// An error the user can fix, shown as is.
fn invalid(message: impl Into<String>) -> CommandError {
    anyhow::Error::from(UserError::Invalid(message.into())).into()
}

/// Settings that need the server stopped refuse while it's busy.
async fn ensure_stopped(manager: &ServerManager, id: &str, action: &str) -> CommandResult<()> {
    if manager.is_active(id).await {
        return Err(invalid(format!("stop the server before {action}")));
    }
    Ok(())
}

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
    ensure_stopped(&manager, &id, "deleting it").await?;
    Ok(store.delete(&id).await?)
}

/// Memory and custom JVM arguments (`None` or empty = the defaults).
/// Applies from the next start.
#[tauri::command]
pub async fn update_launch_settings(
    store: State<'_, ServerStore>,
    id: String,
    memory_mb: u32,
    jvm_args: Option<String>,
) -> CommandResult<ServerConfig> {
    Ok(store.set_launch_settings(&id, memory_mb, jvm_args).await?)
}

/// Switch the server to another Minecraft version; the next start installs it.
#[tauri::command]
pub async fn change_version(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    version: String,
) -> CommandResult<ServerConfig> {
    ensure_stopped(&manager, &id, "changing its version").await?;
    let config = store.get(&id).await?;
    let known = versions_for(config.platform, true).await?;
    if !known.iter().any(|v| v.id == version) {
        return Err(invalid(format!(
            "{version} isn't available for this server type"
        )));
    }
    Ok(store.set_version(&id, &version).await?)
}

// ---- server.properties ---------------------------------------------------

/// The app sets these itself; editing them by hand would be overwritten.
const MANAGED_PROPERTIES: &[&str] = &["server-port"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PropertiesView {
    /// False until the server's first start creates the file.
    exists: bool,
    values: Vec<Property>,
    managed: Vec<&'static str>,
}

#[tauri::command]
pub async fn get_properties(
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<PropertiesView> {
    let path = store.server_dir(&id)?.join("server.properties");
    let values = properties::read(&path).await?;
    Ok(PropertiesView {
        exists: values.is_some(),
        values: values.unwrap_or_default(),
        managed: MANAGED_PROPERTIES.to_vec(),
    })
}

/// Change some properties. A running server picks them up on its next start.
#[tauri::command]
pub async fn set_properties(
    store: State<'_, ServerStore>,
    id: String,
    changes: Vec<Property>,
) -> CommandResult<()> {
    for p in &changes {
        let valid_key = !p.key.is_empty()
            && p.key.len() <= 100
            && p.key
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'));
        if !valid_key {
            return Err(invalid(format!("“{}” isn't a valid setting name", p.key)));
        }
        if MANAGED_PROPERTIES.contains(&p.key.as_str()) {
            return Err(invalid(format!("{} is managed by the app", p.key)));
        }
        if p.value.chars().any(char::is_control) || p.value.len() > 10_000 {
            return Err(invalid(format!("the value for {} isn't valid", p.key)));
        }
    }
    let path = store.server_dir(&id)?.join("server.properties");
    properties::set_many(&path, &changes).await?;
    Ok(())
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
    start(&app, &store, &manager, &id).await
}

/// Stop the server cleanly, wait until it has exited, then start it again.
#[tauri::command]
pub async fn restart_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<()> {
    if manager.is_active(&id).await {
        manager.stop(&app, &id).await?;
        // `stop` kills the server after 30 seconds, so this always ends.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(40);
        while manager.is_active(&id).await {
            if std::time::Instant::now() > deadline {
                return Err(invalid("the server didn't stop, so it wasn't restarted"));
            }
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
    }
    start(&app, &store, &manager, &id).await
}

async fn start(
    app: &AppHandle,
    store: &ServerStore,
    manager: &ServerManager,
    id: &str,
) -> CommandResult<()> {
    let id = id.to_string();
    let config = store.get(&id).await?;
    let Some(installed) = config.installed() else {
        return Err(invalid("install the server first"));
    };
    if !config.eula_accepted {
        return Err(invalid("you need to accept the Minecraft EULA first"));
    }
    let java = install::java_for(app, installed).await?;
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
        return Err(invalid(format!(
            "port {} is already in use by another program (or another server)",
            config.port
        )));
    }

    // The user's own JVM arguments win. Otherwise the platform's recommended
    // flags (Paper), which also want the full heap reserved at start.
    let memory_mb = config.memory_mb;
    let (jvm_args, initial_memory_mb) = match &config.jvm_args {
        Some(args) => (
            args.split_whitespace().map(String::from).collect(),
            memory_mb.min(1024),
        ),
        None if !installed.recommended_jvm_args.is_empty() => {
            (installed.recommended_jvm_args.clone(), memory_mb)
        }
        None => (Vec::new(), memory_mb.min(1024)),
    };
    let launch = Launch {
        java,
        dir,
        jar: installed.jar.clone(),
        memory_mb,
        initial_memory_mb,
        jvm_args,
    };
    manager.start(app, &id, &launch).await?;
    store
        .update(&id, |c| {
            c.last_started_at = Some(crate::store::now_millis())
        })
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

async fn versions_for(
    platform: Platform,
    include_snapshots: bool,
) -> anyhow::Result<Vec<mojang::McVersion>> {
    match platform {
        Platform::Vanilla => mojang::list_versions(include_snapshots).await,
        Platform::Paper => paper::list_versions(include_snapshots).await,
        Platform::Fabric => fabric::list_versions(include_snapshots).await,
    }
}

/// The Minecraft versions a platform supports, newest first.
#[tauri::command]
pub async fn list_versions(
    platform: Option<Platform>,
    include_snapshots: Option<bool>,
) -> CommandResult<Vec<mojang::McVersion>> {
    let platform = platform.unwrap_or(Platform::Vanilla);
    Ok(versions_for(platform, include_snapshots.unwrap_or(false)).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    data_dir: String,
    /// The computer's memory, to limit the memory slider.
    total_memory_mb: Option<u64>,
}

/// Shown on the Settings page.
#[tauri::command]
pub fn app_info(app: AppHandle) -> CommandResult<AppInfo> {
    let data_dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: data_dir.display().to_string(),
        total_memory_mb: system::total_memory_mb(),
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
    // The UI doesn't manage this flag; keep it once it's set.
    let mut settings = settings;
    settings.tray_notice_shown |= store.get().tray_notice_shown;
    store.set(settings.clone()).await?;
    Ok(settings)
}
