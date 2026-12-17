//! Commands behind the temporary "Dev" page: the Step 0 experiments
//! (install and run one vanilla server, show the playit.gg tunnel).
//! Steps 2 and 4 replace these with per-server versions; then this file goes.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::download::{self, Checksum};
use crate::{java, mojang, playit, server};

/// What `prepare_server` set up, so `start_server` knows what to run.
struct Prepared {
    dir: PathBuf,
    java: PathBuf,
}

#[derive(Default)]
pub struct DevState(Mutex<Option<Prepared>>);

#[derive(Clone, Serialize)]
struct Progress {
    label: String,
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareResult {
    java_version: u32,
    eula_accepted: bool,
    server_dir: String,
}

/// These older commands return plain strings as errors; the real commands
/// use `CommandError` (see error.rs).
type CmdResult<T> = Result<T, String>;

fn to_message(error: anyhow::Error) -> String {
    format!("{error:#}")
}

/// Returns a callback that turns download progress into UI events.
fn progress_events(app: &AppHandle, label: String) -> impl FnMut(u64, Option<u64>) {
    let app = app.clone();
    move |downloaded, total| {
        let _ = app.emit(
            "download-progress",
            Progress {
                label: label.clone(),
                downloaded,
                total,
            },
        );
    }
}

#[tauri::command]
pub async fn prepare_server(
    app: AppHandle,
    dev: State<'_, DevState>,
    version: String,
) -> CmdResult<PrepareResult> {
    prepare(&app, &dev, &version).await.map_err(to_message)
}

async fn prepare(app: &AppHandle, dev: &DevState, version: &str) -> anyhow::Result<PrepareResult> {
    let data = app.path().app_data_dir()?;
    let info = mojang::resolve_server(version).await?;
    let dir = data.join("spike").join(format!("vanilla-{version}"));

    download::download(
        &info.url,
        &dir.join("server.jar"),
        &Checksum::Sha1(info.sha1),
        progress_events(app, "Server jar".into()),
    )
    .await?;

    let java_version = java::runtime_version_for(info.java_major);
    let java = java::ensure_java(
        &data.join("runtimes"),
        &data.join("cache"),
        info.java_major,
        progress_events(app, format!("Java {java_version}")),
    )
    .await?;

    let eula_accepted = tokio::fs::read_to_string(dir.join("eula.txt"))
        .await
        .map(|text| text.contains("eula=true"))
        .unwrap_or(false);

    let server_dir = dir.display().to_string();
    // `.lock().unwrap()`: a std Mutex only errors if another thread panicked
    // while holding it, which would be a bug anyway.
    *dev.0.lock().unwrap() = Some(Prepared { dir, java });

    Ok(PrepareResult {
        java_version,
        eula_accepted,
        server_dir,
    })
}

/// Copy the prepared paths out of the lock. A std `MutexGuard` must not be
/// held across an `.await`, so we take what we need and release it at once.
fn prepared_paths(dev: &DevState) -> CmdResult<(PathBuf, PathBuf)> {
    let guard = dev.0.lock().unwrap();
    let prepared = guard.as_ref().ok_or("prepare the server first")?;
    Ok((prepared.dir.clone(), prepared.java.clone()))
}

/// Only called after the user explicitly agrees in the UI.
#[tauri::command]
pub async fn accept_eula(dev: State<'_, DevState>) -> CmdResult<()> {
    let (dir, _) = prepared_paths(&dev)?;
    let text =
        "# Accepted by the user in MC Server GUI (https://aka.ms/MinecraftEULA)\neula=true\n";
    tokio::fs::write(dir.join("eula.txt"), text)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn start_server(
    app: AppHandle,
    dev: State<'_, DevState>,
    memory_mb: u32,
) -> CmdResult<()> {
    let (dir, java) = prepared_paths(&dev)?;
    server::start(&app, &java, &dir, memory_mb)
        .await
        .map_err(to_message)
}

#[tauri::command]
pub async fn send_command(app: AppHandle, command: String) -> CmdResult<()> {
    server::send_command(&app, &command)
        .await
        .map_err(to_message)
}

#[tauri::command]
pub async fn stop_server(app: AppHandle) -> CmdResult<()> {
    server::stop(&app).await.map_err(to_message)
}

#[tauri::command]
pub async fn playit_start(app: AppHandle) -> CmdResult<()> {
    playit::start(&app).await.map_err(to_message)
}

#[tauri::command]
pub async fn playit_stop(app: AppHandle) -> CmdResult<()> {
    playit::stop(&app).await;
    Ok(())
}

/// The latest known tunnel state, for when the page (re)loads.
#[tauri::command]
pub fn playit_status(state: State<'_, playit::PlayitState>) -> playit::PlayitView {
    state.current_view()
}
