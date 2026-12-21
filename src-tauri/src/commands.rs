//! The commands the app's UI calls (`invoke("list_servers")` etc.).
//!
//! Each one is a thin wrapper: it pulls what it needs out of Tauri's managed
//! state and calls into the real logic (store.rs, mojang.rs, ...). Errors are
//! converted to `CommandError` by `?` (see error.rs).

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CommandError, CommandResult, UserError, describe};
use crate::manager::{Launch, RuntimeInfo, ServerManager};
use crate::properties::Property;
use crate::settings::{AppSettings, SettingsStore};
use crate::store::{NewServer, Platform, ServerConfig, ServerStore, Sharing};
use crate::{
    addons, backups, fabric, install, java, logs, mojang, paper, players, playit, port_forward,
    properties, server_import, system, worlds,
};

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

/// What the create wizard sets up besides `server.json`.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerSetup {
    /// Written to `server.properties` before the first start.
    #[serde(default)]
    properties: Vec<Property>,
    /// The player's Minecraft name: made an operator (and whitelisted, if the
    /// whitelist is on) once the server is up for the first time.
    #[serde(default)]
    owner: Option<String>,
    /// A 64×64 PNG, saved as `server-icon.png` (Minecraft's server list).
    #[serde(default)]
    icon_png: Option<Vec<u8>>,
}

const ICON_FILE: &str = "server-icon.png";

#[tauri::command]
pub async fn create_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    server: NewServer,
    setup: Option<ServerSetup>,
) -> CommandResult<ServerConfig> {
    let setup = setup.unwrap_or_default();
    // Check everything before anything is written.
    validate_properties(&setup.properties)?;
    let owner = match setup.owner.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(name) if is_player_name(name) => Some(name.to_string()),
        Some(name) => {
            return Err(invalid(format!(
                "“{name}” isn't a Minecraft username: 3 to 16 letters, numbers or _"
            )));
        }
    };
    if let Some(png) = &setup.icon_png {
        validate_icon(png)?;
    }

    let config = store.create(server).await?;
    crate::tray::refresh(&app);
    let dir = store.server_dir(&config.id)?;
    if !setup.properties.is_empty() {
        properties::set_many(&dir.join("server.properties"), &setup.properties).await?;
    }
    if let Some(png) = &setup.icon_png {
        tokio::fs::write(dir.join(ICON_FILE), png)
            .await
            .map_err(anyhow::Error::from)?;
    }
    let Some(owner) = owner else {
        return Ok(config);
    };
    let whitelist = setup
        .properties
        .iter()
        .any(|p| p.key == "white-list" && p.value == "true");
    let mut commands = vec![format!("op {owner}")];
    if whitelist {
        commands.push(format!("whitelist add {owner}"));
    }
    Ok(store
        .update(&config.id, |c| c.first_start_commands = commands)
        .await?)
}

// ---- Importing a server ---------------------------------------------------

/// Ask for an existing server's folder (or `.zip`, unpacked first) and say
/// what's in it. `None` if the user cancelled.
#[tauri::command]
pub async fn pick_server_to_import(
    app: AppHandle,
    zip: bool,
) -> CommandResult<Option<server_import::Inspection>> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file();
    if zip {
        dialog
            .set_title("Choose your server's .zip")
            .add_filter("Server", &["zip"])
            .pick_file(move |f| {
                let _ = tx.send(f);
            });
    } else {
        dialog
            .set_title("Choose your server's folder")
            .pick_folder(move |f| {
                let _ = tx.send(f);
            });
    }
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let mut path = picked.into_path().map_err(anyhow::Error::from)?;
    let data_dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    if path.starts_with(data_dir.join("servers")) {
        return Err(invalid("this server is already in Faber"));
    }
    if zip {
        path = server_import::unpack(&data_dir, &path)
            .await
            .map_err(|e| invalid(describe(&e)))?;
    }
    match server_import::inspect(&path).await {
        Ok(found) => Ok(Some(found)),
        Err(e) => {
            server_import::discard(&data_dir, &path).await;
            Err(invalid(describe(&e)))
        }
    }
}

/// Make a new server from an inspected folder. The original isn't changed
/// (an unpacked `.zip` is moved, then cleaned up).
#[tauri::command]
pub async fn import_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    source: String,
    server: NewServer,
) -> CommandResult<ServerConfig> {
    let source = std::path::PathBuf::from(source);
    let data_dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    if source.starts_with(data_dir.join("servers")) {
        return Err(invalid("this server is already in Faber"));
    }
    let moving = source.starts_with(server_import::staging_root(&data_dir));
    let config = store.create(server).await?;
    let dir = store.server_dir(&config.id)?;
    if let Err(e) = server_import::copy_server(&source, &dir, moving).await {
        let _ = store.delete(&config.id).await;
        return Err(invalid(format!(
            "couldn't copy the server: {}",
            describe(&e)
        )));
    }
    server_import::discard(&data_dir, &source).await;
    crate::tray::refresh(&app);
    Ok(config)
}

/// The user closed the import without importing: remove an unpacked `.zip`.
#[tauri::command]
pub async fn discard_import(app: AppHandle, source: String) -> CommandResult<()> {
    let data_dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    server_import::discard(&data_dir, std::path::Path::new(&source)).await;
    Ok(())
}

/// Minecraft (Java) usernames: 3–16 of `A-Z a-z 0-9 _`.
fn is_player_name(name: &str) -> bool {
    (3..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Minecraft only shows a `server-icon.png` that is a 64×64 PNG.
fn validate_icon(png: &[u8]) -> CommandResult<()> {
    const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
    // The first chunk (IHDR) holds width and height as big-endian u32s.
    let size = |at: usize| {
        png.get(at..at + 4)
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    };
    let ok = png.len() <= 512 * 1024
        && png.starts_with(SIGNATURE)
        && size(16) == Some(64)
        && size(20) == Some(64);
    if !ok {
        return Err(invalid("the server icon must be a 64×64 PNG"));
    }
    Ok(())
}

/// The server's own picture (`server-icon.png`), if it has one.
#[tauri::command]
pub async fn get_server_icon(
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<Option<Vec<u8>>> {
    let path = store.server_dir(&id)?.join(ICON_FILE);
    match tokio::fs::read(&path).await {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(anyhow::Error::from(e).into()),
    }
}

#[tauri::command]
pub async fn rename_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    id: String,
    name: String,
) -> CommandResult<ServerConfig> {
    let config = store.rename(&id, &name).await?;
    crate::tray::refresh(&app);
    Ok(config)
}

#[tauri::command]
pub async fn delete_server(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "deleting it").await?;
    let config = store.get(&id).await?;
    store.delete(&id).await?;
    crate::tray::refresh(&app);
    if let Err(e) = backups::delete_all(&app, &id).await {
        log::warn!("could not delete the backups of {id}: {e:#}");
    }
    // Free its playit.gg tunnel, so it doesn't use up one of the account's
    // tunnels. Best effort: the server is gone either way.
    if let Err(e) = playit::remove_tunnel(&app, &config).await {
        log::warn!("could not remove the tunnel of {id}: {e:#}");
    }
    Ok(())
}

// ---- Sharing -------------------------------------------------------------

/// How friends connect to this server. Takes effect right away, even while
/// it runs (the playit.gg agent starts or stops as needed).
#[tauri::command]
pub async fn set_sharing(
    app: AppHandle,
    store: State<'_, ServerStore>,
    id: String,
    sharing: Sharing,
) -> CommandResult<ServerConfig> {
    let config = store.update(&id, |c| c.sharing = Some(sharing)).await?;
    playit::reconcile(&app);
    port_forward::reconcile(&app);
    Ok(config)
}

// ---- Whitelist and security notices ----------------------------------------

#[tauri::command]
pub async fn get_players(
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<players::PlayersView> {
    Ok(players::view(&store.server_dir(&id)?).await?)
}

/// Whitelist, op, ban, kick... a player; returns the updated lists. A running
/// server is told through its console so it applies right away.
#[tauri::command]
pub async fn player_action(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    name: String,
    action: players::Action,
) -> CommandResult<players::PlayersView> {
    let name = name.trim();
    if !is_player_name(name) {
        return Err(invalid(
            "Minecraft names are 3 to 16 letters, numbers or underscores",
        ));
    }
    let dir = store.server_dir(&id)?;
    let online_mode = property(&dir, "online-mode").await?.as_deref() != Some("false");

    if manager.is_running(&id).await {
        if matches!(
            action,
            players::Action::Whitelist | players::Action::Op | players::Action::Ban
        ) {
            players::check_exists(&dir, name, online_mode).await?;
        }
        let file = action.file();
        let before = match file {
            Some(file) => players::modified(&dir, file).await,
            None => None,
        };
        manager
            .send_command(&app, &id, &action.command(name))
            .await?;
        if let Some(file) = file {
            players::wait_for_change(&dir, file, before).await;
        }
    } else {
        if action == players::Action::Kick {
            return Err(invalid("the server isn't running"));
        }
        players::apply_to_files(&dir, action, name, online_mode).await?;
    }
    Ok(players::view(&dir).await?)
}

/// Turn the whitelist on or off. Applies right away on a running server.
#[tauri::command]
pub async fn set_whitelist_enabled(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    enabled: bool,
) -> CommandResult<()> {
    let value = enabled.to_string();
    let changes = ["white-list", "enforce-whitelist"].map(|key| Property {
        key: key.into(),
        value: value.clone(),
    });
    properties::set_many(&store.server_dir(&id)?.join("server.properties"), &changes).await?;
    // Saved either way; a server that's still installing reads it on start.
    let command = if enabled {
        "whitelist on"
    } else {
        "whitelist off"
    };
    if manager.is_active(&id).await
        && let Err(e) = manager.send_command(&app, &id, command).await
    {
        log::warn!("could not switch the whitelist of {id} live: {e:#}");
    }
    Ok(())
}

#[tauri::command]
pub async fn dismiss_notice(
    store: State<'_, ServerStore>,
    id: String,
    notice: String,
) -> CommandResult<ServerConfig> {
    Ok(store
        .update(&id, |c| {
            if !c.dismissed_notices.contains(&notice) {
                c.dismissed_notices.push(notice);
            }
        })
        .await?)
}

async fn property(server_dir: &std::path::Path, key: &str) -> anyhow::Result<Option<String>> {
    let all = properties::read(&server_dir.join("server.properties")).await?;
    Ok(all
        .unwrap_or_default()
        .into_iter()
        .find(|p| p.key == key)
        .map(|p| p.value))
}

// ---- Logs -----------------------------------------------------------------

#[tauri::command]
pub async fn list_log_files(
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<Vec<logs::LogFile>> {
    Ok(logs::list(&store.server_dir(&id)?).await?)
}

/// A past session or crash report, with a plain-language diagnosis if we
/// recognize what went wrong.
#[tauri::command]
pub async fn read_log_file(
    store: State<'_, ServerStore>,
    id: String,
    path: String,
) -> CommandResult<logs::LogContent> {
    logs::read(&store.server_dir(&id)?, &path)
        .await
        .map_err(|e| invalid(describe(&e)))
}

// ---- Backups --------------------------------------------------------------

#[tauri::command]
pub async fn list_backups(app: AppHandle, id: String) -> CommandResult<Vec<backups::BackupInfo>> {
    Ok(backups::list(&app, &id).await?)
}

/// Works while the server runs (it saves first).
#[tauri::command]
pub async fn create_backup(app: AppHandle, id: String) -> CommandResult<backups::BackupInfo> {
    backups::create(&app, &id, backups::Kind::Manual)
        .await
        .map_err(|e| invalid(describe(&e)))
}

#[tauri::command]
pub async fn delete_backup(app: AppHandle, id: String, file: String) -> CommandResult<()> {
    Ok(backups::delete(&app, &id, &file).await?)
}

#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    manager: State<'_, ServerManager>,
    id: String,
    file: String,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "restoring a backup").await?;
    backups::restore(&app, &id, &file)
        .await
        .map_err(|e| invalid(describe(&e)))
}

// ---- Worlds ------------------------------------------------------------------

#[tauri::command]
pub async fn list_worlds(
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<Vec<worlds::World>> {
    Ok(worlds::list(&store.server_dir(&id)?).await?)
}

#[tauri::command]
pub async fn set_active_world(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    name: String,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "switching worlds").await?;
    worlds::set_active(&store.server_dir(&id)?, &name)
        .await
        .map_err(|e| invalid(describe(&e)))
}

#[tauri::command]
pub async fn create_world(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    world: worlds::NewWorld,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "making a new world").await?;
    worlds::create(&store.server_dir(&id)?, &world)
        .await
        .map_err(|e| invalid(describe(&e)))
}

/// Paper can have other worlds open too (with plugins), so this waits for a stop.
#[tauri::command]
pub async fn delete_world(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    name: String,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "deleting a world").await?;
    worlds::delete(&store.server_dir(&id)?, &name)
        .await
        .map_err(|e| invalid(describe(&e)))
}

/// The player's own worlds from the Minecraft launcher.
#[tauri::command]
pub async fn singleplayer_worlds() -> CommandResult<Vec<worlds::Save>> {
    Ok(worlds::saves().await)
}

#[tauri::command]
pub async fn import_singleplayer_world(
    store: State<'_, ServerStore>,
    id: String,
    folder: String,
) -> CommandResult<String> {
    worlds::import_save(&store.server_dir(&id)?, &folder)
        .await
        .map_err(|e| invalid(describe(&e)))
}

/// Asks for a .zip, then unpacks it. `None` if the user cancelled.
#[tauri::command]
pub async fn import_world_zip(
    app: AppHandle,
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Choose a world (.zip)")
        .add_filter("Minecraft world", &["zip"])
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(file) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = file.into_path().map_err(anyhow::Error::from)?;
    worlds::import_zip(&store.server_dir(&id)?, &path)
        .await
        .map(Some)
        .map_err(|e| invalid(describe(&e)))
}

/// Zips a world into the Downloads folder and shows it. Works while the
/// server plays it: saving pauses meanwhile, as for a backup.
#[tauri::command]
pub async fn export_world(
    app: AppHandle,
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    name: String,
) -> CommandResult<String> {
    let dir = store.server_dir(&id)?;
    let downloads = app.path().download_dir().map_err(anyhow::Error::from)?;
    let playing = manager.is_running(&id).await && properties::level_name(&dir).await == name;
    if playing {
        if backups::is_busy(&app, &id) {
            return Err(invalid("wait for the backup to finish"));
        }
        backups::pause_saving(&app, &manager, &id)
            .await
            .map_err(|e| invalid(describe(&e)))?;
    }
    let result = worlds::export(&dir, &name, &downloads).await;
    if playing {
        let _ = manager.send_command(&app, &id, "save-on").await;
    }
    let zip = result.map_err(|e| invalid(describe(&e)))?;
    // Windows waits for Explorer to answer before this returns, which can
    // take a while: don't keep the result (and the "Zipping…" toast) waiting.
    let reveal = zip.clone();
    std::thread::spawn(move || {
        let _ = tauri_plugin_opener::reveal_item_in_dir(reveal);
    });
    Ok(zip.display().to_string())
}

// ---- Add-ons (mods, plugins, data packs) ------------------------------------

async fn addon_kind(store: &ServerStore, id: &str) -> anyhow::Result<addons::Kind> {
    let config = store.get(id).await?;
    Ok(addons::kind(&store.server_dir(id)?, &config).await)
}

/// Errors from Modrinth are worth showing as they are.
fn addon_error(e: anyhow::Error) -> CommandError {
    invalid(describe(&e))
}

#[tauri::command]
pub async fn search_addons(
    store: State<'_, ServerStore>,
    id: String,
    query: String,
    sort: addons::Sort,
    offset: Option<u32>,
) -> CommandResult<addons::SearchPage> {
    let kind = addon_kind(&store, &id).await?;
    addons::search(&kind, &query, sort, offset.unwrap_or(0))
        .await
        .map_err(addon_error)
}

#[tauri::command]
pub async fn installed_addons(
    store: State<'_, ServerStore>,
    id: String,
) -> CommandResult<addons::InstalledView> {
    let kind = addon_kind(&store, &id).await?;
    Ok(addons::installed(&kind).await?)
}

/// Fine while the server runs: it picks the add-on up on the next start.
#[tauri::command]
pub async fn install_addon(
    store: State<'_, ServerStore>,
    id: String,
    project_id: String,
) -> CommandResult<Vec<String>> {
    let kind = addon_kind(&store, &id).await?;
    addons::install(&kind, &project_id)
        .await
        .map_err(addon_error)
}

// A running server keeps its add-on files open (Windows won't let them be
// renamed or deleted), so changing installed ones waits for it to stop.

#[tauri::command]
pub async fn set_addon_enabled(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    file: String,
    enabled: bool,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "turning add-ons on or off").await?;
    let kind = addon_kind(&store, &id).await?;
    addons::set_enabled(&kind, &file, enabled)
        .await
        .map_err(addon_error)
}

#[tauri::command]
pub async fn remove_addon(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    file: String,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "removing add-ons").await?;
    let kind = addon_kind(&store, &id).await?;
    addons::remove(&kind, &file).await.map_err(addon_error)
}

#[tauri::command]
pub async fn update_addon(
    store: State<'_, ServerStore>,
    manager: State<'_, ServerManager>,
    id: String,
    file: String,
) -> CommandResult<()> {
    ensure_stopped(&manager, &id, "updating add-ons").await?;
    let kind = addon_kind(&store, &id).await?;
    addons::update(&kind, &file).await.map_err(addon_error)
}

/// Add mod / plugin / data pack files from the computer: the ones dropped on
/// the window, or, without `paths`, ones picked in a file dialog. Works while
/// the server runs; they load on the next start.
#[tauri::command]
pub async fn add_addon_files(
    app: AppHandle,
    store: State<'_, ServerStore>,
    id: String,
    paths: Option<Vec<String>>,
) -> CommandResult<addons::Added> {
    let kind = addon_kind(&store, &id).await?;
    let paths: Vec<std::path::PathBuf> = match paths {
        Some(paths) => paths.into_iter().map(Into::into).collect(),
        None => {
            use tauri_plugin_dialog::DialogExt;
            let (tx, rx) = tokio::sync::oneshot::channel();
            let extension = kind.extension();
            app.dialog()
                .file()
                .set_title("Choose files to add")
                .add_filter("Add-on", &[extension])
                .pick_files(move |files| {
                    let _ = tx.send(files);
                });
            let picked = rx.await.ok().flatten().unwrap_or_default();
            picked
                .into_iter()
                .filter_map(|f| f.into_path().ok())
                .collect()
        }
    };
    Ok(addons::add_files(&kind, paths).await?)
}

#[tauri::command]
pub async fn open_backups_folder(app: AppHandle, id: String) -> CommandResult<()> {
    let dir = backups::folder(&app, &id)?;
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(anyhow::Error::from)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(anyhow::Error::from)?;
    Ok(())
}

/// Port forwarding for the running servers that use it, by server id.
#[tauri::command]
pub fn port_forward_status(app: AppHandle) -> port_forward::PortForwardView {
    port_forward::current_view(&app)
}

/// Ask the router again ("Check again").
#[tauri::command]
pub fn port_forward_retry(app: AppHandle, id: String) {
    port_forward::retry(&app, &id);
}

/// Can players on the internet reach `address`? Asks mcsrvstat.us; the UI
/// only calls this when the user clicks the button.
#[tauri::command]
pub async fn check_reachable(address: String) -> CommandResult<bool> {
    Ok(port_forward::reachable(&address).await?)
}

/// Whether Faber added a Windows Firewall rule for the port (null elsewhere).
#[tauri::command]
pub async fn firewall_status(port: u16) -> Option<bool> {
    port_forward::firewall_allowed(port).await
}

#[tauri::command]
pub async fn allow_firewall(port: u16) -> CommandResult<()> {
    Ok(port_forward::allow_through_firewall(port).await?)
}

/// This computer's address on the local network, like `192.168.1.23`.
#[tauri::command]
pub fn lan_address() -> Option<String> {
    crate::sharing::lan_ip().map(|ip| ip.to_string())
}

#[tauri::command]
pub fn playit_status(app: AppHandle) -> playit::PlayitView {
    playit::current_view(&app)
}

/// Start linking a playit.gg account. Opens the browser; returns the page's
/// address in case it didn't open.
#[tauri::command]
pub fn playit_connect(app: AppHandle) -> String {
    playit::claim_start(&app)
}

#[tauri::command]
pub fn playit_cancel_connect(app: AppHandle) {
    playit::claim_cancel(&app);
}

#[tauri::command]
pub async fn playit_disconnect(app: AppHandle) -> CommandResult<()> {
    Ok(playit::disconnect(&app).await?)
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

/// Start the server again by itself after a crash (with a limit).
#[tauri::command]
pub async fn set_auto_restart(
    store: State<'_, ServerStore>,
    id: String,
    enabled: bool,
) -> CommandResult<ServerConfig> {
    Ok(store.update(&id, |c| c.auto_restart = enabled).await?)
}

#[tauri::command]
pub async fn set_start_with_app(
    store: State<'_, ServerStore>,
    id: String,
    enabled: bool,
) -> CommandResult<ServerConfig> {
    Ok(store.update(&id, |c| c.start_with_app = enabled).await?)
}

/// Whether the OS opens Faber at login. The OS keeps this setting (a
/// registry entry, a launch agent, an autostart file), not settings.json.
#[tauri::command]
pub fn autostart_enabled(app: AppHandle) -> CommandResult<bool> {
    use tauri_plugin_autostart::ManagerExt;
    Ok(app.autolaunch().is_enabled().map_err(anyhow::Error::from)?)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> CommandResult<()> {
    use tauri_plugin_autostart::ManagerExt;
    let launch = app.autolaunch();
    let result = if enabled {
        launch.enable()
    } else {
        launch.disable()
    };
    Ok(result.map_err(anyhow::Error::from)?)
}

/// Switch the server to another Minecraft version; the next start installs it.
#[tauri::command]
pub async fn change_version(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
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
    // A new version can't always open an older world the same way: keep a
    // copy (if there is a world yet).
    let has_world = store.get(&id).await?.last_started_at.is_some();
    if has_world && settings.get().backup_before_update {
        backups::create(&app, &id, backups::Kind::BeforeUpdate)
            .await
            .map_err(|e| {
                invalid(format!(
                    "the backup before updating failed: {}",
                    describe(&e)
                ))
            })?;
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
    validate_properties(&changes)?;
    let path = store.server_dir(&id)?.join("server.properties");
    properties::set_many(&path, &changes).await?;
    Ok(())
}

/// Setting names and values the UI may write.
fn validate_properties(changes: &[Property]) -> CommandResult<()> {
    for p in changes {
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

pub(crate) async fn start(
    app: &AppHandle,
    store: &ServerStore,
    manager: &ServerManager,
    id: &str,
) -> CommandResult<()> {
    let id = id.to_string();
    if backups::is_busy(app, &id) {
        return Err(invalid("wait for the backup or restore to finish"));
    }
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
        "# Accepted by the user in Faber (https://aka.ms/MinecraftEULA)\neula=true\n",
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
        ready_commands: config.first_start_commands.clone(),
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
    crate::port_forward::close_all(&app).await;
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

// ---- Updates ------------------------------------------------------------

/// The update found by the last check, if any.
#[tauri::command]
pub fn update_status(
    state: State<'_, crate::updater::UpdateState>,
) -> Option<crate::updater::UpdateInfo> {
    state.get()
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> CommandResult<Option<crate::updater::UpdateInfo>> {
    crate::updater::check(&app)
        .await
        .map_err(|e| invalid(describe(&e)))
}

/// Stops every server, installs the update and restarts Faber.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> CommandResult<()> {
    let result = crate::updater::install(&app).await;
    // Still here: it failed, so Faber keeps running as before.
    quitting_reset(&app);
    result.map_err(|e| invalid(describe(&e)))
}

fn quitting_reset(app: &AppHandle) {
    app.state::<Quitting>().0.store(false, Ordering::SeqCst);
}

/// Zip the app's log files and a short summary of the computer and the
/// servers (types and versions, no names) into the Downloads folder, and
/// show it, for attaching to a bug report. Returns the zip's path.
#[tauri::command]
pub async fn export_logs(app: AppHandle, store: State<'_, ServerStore>) -> CommandResult<String> {
    let log_dir = app.path().app_log_dir().map_err(anyhow::Error::from)?;
    let downloads = app.path().download_dir().map_err(anyhow::Error::from)?;
    let mut summary = format!(
        "Faber {}\nOS: {} ({})\nMemory: {}\n\nServers:\n",
        app.package_info().version,
        std::env::consts::OS,
        std::env::consts::ARCH,
        system::total_memory_mb().map_or("unknown".into(), |mb| format!("{mb} MB")),
    );
    for server in store.list().await.unwrap_or_default() {
        summary.push_str(&format!(
            "- {:?} {}, {} MB, sharing {:?}, installed: {}\n",
            server.platform,
            server.mc_version,
            server.memory_mb,
            server.sharing,
            server.install.as_ref().map_or("no".into(), |i| format!(
                "Java {}{}",
                i.java_major,
                i.details
                    .as_ref()
                    .map_or(String::new(), |d| format!(", {d}"))
            )),
        ));
    }
    let zip_path = tokio::task::spawn_blocking(move || -> anyhow::Result<std::path::PathBuf> {
        use std::io::Write;
        std::fs::create_dir_all(&downloads)?;
        let path = (1..)
            .map(|i| {
                downloads.join(if i == 1 {
                    "faber-logs.zip".to_string()
                } else {
                    format!("faber-logs ({i}).zip")
                })
            })
            .find(|p| !p.exists())
            .expect("some name is free");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path)?);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("summary.txt", options)?;
        zip.write_all(summary.as_bytes())?;
        for entry in std::fs::read_dir(&log_dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.path().is_file() && name.ends_with(".log") {
                zip.start_file(&name, options)?;
                zip.write_all(&std::fs::read(entry.path())?)?;
            }
        }
        zip.finish()?;
        Ok(path)
    })
    .await
    .map_err(anyhow::Error::from)??;
    let reveal = zip_path.clone();
    std::thread::spawn(move || {
        let _ = tauri_plugin_opener::reveal_item_in_dir(reveal);
    });
    Ok(zip_path.display().to_string())
}

/// Open the app's data folder, or its `servers` subfolder.
#[tauri::command]
pub fn open_data_folder(app: AppHandle, servers: Option<bool>) -> CommandResult<()> {
    let mut dir = app.path().app_data_dir().map_err(anyhow::Error::from)?;
    if servers.unwrap_or(false) {
        dir.push("servers");
    }
    std::fs::create_dir_all(&dir).map_err(anyhow::Error::from)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(anyhow::Error::from)?;
    Ok(())
}

// ---- Java runtimes -----------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaRuntimeView {
    #[serde(flatten)]
    runtime: java::InstalledRuntime,
    /// Names of the servers installed with it.
    used_by: Vec<String>,
}

#[tauri::command]
pub async fn list_java_runtimes(
    app: AppHandle,
    store: State<'_, ServerStore>,
) -> CommandResult<Vec<JavaRuntimeView>> {
    let runtimes = java::installed_runtimes(&install::paths(&app)?.runtimes).await?;
    let servers = store.list().await?;
    Ok(runtimes
        .into_iter()
        .map(|runtime| JavaRuntimeView {
            used_by: servers
                .iter()
                .filter(|s| {
                    s.install
                        .as_ref()
                        .is_some_and(|i| i.java_major == runtime.major)
                })
                .map(|s| s.name.clone())
                .collect(),
            runtime,
        })
        .collect())
}

/// Delete a runtime no server uses.
#[tauri::command]
pub async fn remove_java_runtime(
    app: AppHandle,
    store: State<'_, ServerStore>,
    major: u32,
) -> CommandResult<()> {
    let servers = store.list().await?;
    if let Some(user) = servers
        .iter()
        .find(|s| s.install.as_ref().is_some_and(|i| i.java_major == major))
    {
        return Err(invalid(format!("Java {major} is used by “{}”", user.name)));
    }
    java::remove_runtime(&install::paths(&app)?.runtimes, major).await?;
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
    if !(512..=1024 * 1024).contains(&settings.default_memory_mb) {
        return Err(invalid(
            "the default memory must be between 512 MB and 1 TB",
        ));
    }
    // The UI doesn't manage this flag; keep it once it's set.
    let mut settings = settings;
    settings.tray_notice_shown |= store.get().tray_notice_shown;
    store.set(settings.clone()).await?;
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_player_names() {
        assert!(is_player_name("Steve"));
        assert!(is_player_name("a_b_c_123"));
        assert!(!is_player_name("ab"));
        assert!(!is_player_name("seventeen_chars_x"));
        assert!(!is_player_name("op Steve"));
        assert!(!is_player_name("Stève"));
    }

    #[test]
    fn checks_icons() {
        let png = |w: u32, h: u32| {
            let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
            bytes.extend(w.to_be_bytes());
            bytes.extend(h.to_be_bytes());
            bytes
        };
        assert!(validate_icon(&png(64, 64)).is_ok());
        assert!(validate_icon(&png(128, 128)).is_err());
        assert!(validate_icon(b"GIF89a").is_err());
    }
}
