//! Installing a server: put the right `server.jar` in its folder and make
//! sure the Java version it needs is available.
//!
//! Jars are downloaded into a shared cache (`<app-data>/cache/jars/`) first
//! and copied from there, so ten servers on the same version download it once.

use std::path::{Path, PathBuf};

use anyhow::Result;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::download::{self, Checksum};
use crate::error::UserError;
use crate::store::{InstallInfo, Platform, ServerConfig};
use crate::{java, mojang};

/// Sent as `install-progress` events while downloading.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallProgress {
    id: String,
    label: String,
    downloaded: u64,
    total: Option<u64>,
}

/// Returns a callback that reports download progress for server `id`.
fn progress_events(app: &AppHandle, id: &str, label: String) -> impl FnMut(u64, Option<u64>) {
    let (app, id) = (app.clone(), id.to_string());
    move |downloaded, total| {
        let _ = app.emit(
            "install-progress",
            InstallProgress {
                id: id.clone(),
                label: label.clone(),
                downloaded,
                total,
            },
        );
    }
}

pub struct Paths {
    pub runtimes: PathBuf,
    pub cache: PathBuf,
}

pub fn paths(app: &AppHandle) -> Result<Paths> {
    let data = app.path().app_data_dir()?;
    Ok(Paths {
        runtimes: data.join("runtimes"),
        cache: data.join("cache"),
    })
}

/// Install `config`'s platform and version into `dir`.
pub async fn install(app: &AppHandle, config: &ServerConfig, dir: &Path) -> Result<InstallInfo> {
    if config.platform != Platform::Vanilla {
        return Err(UserError::Invalid("Paper and Fabric servers arrive in Step 3".into()).into());
    }
    let paths = paths(app)?;
    let version = &config.mc_version;
    let info = mojang::resolve_server(version).await?;

    let cached_jar = paths
        .cache
        .join("jars")
        .join(format!("vanilla-{version}-{}.jar", info.sha1));
    download::download(
        &info.url,
        &cached_jar,
        &Checksum::Sha1(info.sha1),
        progress_events(app, &config.id, format!("Minecraft {version}")),
    )
    .await?;
    tokio::fs::copy(&cached_jar, dir.join("server.jar")).await?;

    let runtime = java::runtime_version_for(info.java_major);
    java::ensure_java(
        &paths.runtimes,
        &paths.cache,
        info.java_major,
        progress_events(app, &config.id, format!("Java {runtime}")),
    )
    .await?;

    Ok(InstallInfo {
        mc_version: version.clone(),
        java_major: info.java_major,
    })
}

/// The `java` executable for an installed server (already downloaded, so
/// this is just a lookup).
pub async fn java_for(app: &AppHandle, install: &InstallInfo) -> Result<PathBuf> {
    let paths = paths(app)?;
    java::ensure_java(&paths.runtimes, &paths.cache, install.java_major, |_, _| {}).await
}
