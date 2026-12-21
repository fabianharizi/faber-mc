//! App updates, through Tauri's updater: it reads `latest.json` from the
//! newest GitHub release, and only installs files signed with Faber's
//! updater key (the public half is in tauri.conf.json).
//!
//! - **On launch**, Faber checks once. With "Install updates automatically"
//!   on (the default), it installs right away, before any server starts,
//!   and restarts. Otherwise the UI shows an Update button.
//! - **While open**, it checks again every 12 hours and tells the UI.
//! - **Installing** stops every server cleanly first (like quitting), since
//!   the installer replaces the running app.

use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

const EVENT: &str = "update-available";
const CHECK_EVERY: Duration = Duration::from_secs(12 * 60 * 60);
/// Launch waits for the check this long at most (servers start after it).
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    /// The release notes, as written on GitHub.
    pub notes: Option<String>,
}

/// The newest update found, for the UI to ask about when it opens.
#[derive(Default)]
pub struct UpdateState(Mutex<Option<UpdateInfo>>);

impl UpdateState {
    pub fn get(&self) -> Option<UpdateInfo> {
        self.0.lock().expect("update state").clone()
    }
}

/// Ask GitHub whether there's a newer version; remembers and announces it.
pub async fn check(app: &AppHandle) -> Result<Option<UpdateInfo>> {
    let update = app
        .updater()?
        .check()
        .await
        .context("couldn't check for updates")?;
    let info = update.map(|u| UpdateInfo {
        version: u.version,
        notes: u.body,
    });
    *app.state::<UpdateState>().0.lock().expect("update state") = info.clone();
    if let Some(info) = &info {
        let _ = app.emit(EVENT, info);
    }
    Ok(info)
}

/// Stop everything, install the update and restart Faber.
pub async fn install(app: &AppHandle) -> Result<()> {
    let update = app
        .updater()?
        .check()
        .await
        .context("couldn't check for updates")?
        .context("Faber is already up to date")?;
    // Like quitting: servers save and stop, tunnels and ports close.
    app.state::<crate::commands::Quitting>()
        .0
        .store(true, std::sync::atomic::Ordering::SeqCst);
    app.state::<crate::manager::ServerManager>()
        .stop_all(app)
        .await;
    crate::playit::stop(app).await;
    crate::port_forward::close_all(app).await;
    log::info!("installing Faber {}", update.version);
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .context("couldn't install the update")?;
    app.restart();
}

/// At launch: check, install if that's what the user wants, then run
/// `then` (starting servers) unless Faber is restarting into the update.
pub fn on_launch(app: AppHandle, then: impl FnOnce(AppHandle) + Send + 'static) {
    tauri::async_runtime::spawn(async move {
        // Development builds have no releases to compare with.
        if !cfg!(debug_assertions) {
            let auto = app
                .state::<crate::settings::SettingsStore>()
                .get()
                .auto_update;
            match tokio::time::timeout(LAUNCH_TIMEOUT, check(&app)).await {
                Ok(Ok(Some(_))) if auto => {
                    if let Err(e) = install(&app).await {
                        log::warn!("automatic update: {e:#}");
                        // Not restarting after all: carry on as usual.
                        app.state::<crate::commands::Quitting>()
                            .0
                            .store(false, std::sync::atomic::Ordering::SeqCst);
                    }
                }
                Ok(Err(e)) => log::info!("update check: {e:#}"),
                _ => {}
            }
        }
        then(app.clone());
        loop {
            tokio::time::sleep(CHECK_EVERY).await;
            if !cfg!(debug_assertions)
                && let Err(e) = check(&app).await
            {
                log::info!("update check: {e:#}");
            }
        }
    });
}
