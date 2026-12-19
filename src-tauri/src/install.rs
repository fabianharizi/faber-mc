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
use crate::store::{InstallInfo, Platform, ServerConfig};
use crate::{fabric, java, mojang, paper};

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
    let paths = paths(app)?;
    let jars = paths.cache.join("jars");
    let id = &config.id;
    let version = &config.mc_version;

    let mut info = match config.platform {
        Platform::Vanilla => {
            let java_major = install_vanilla_jar(app, id, version, &jars, dir).await?;
            InstallInfo::new(version, java_major, "server.jar")
        }
        Platform::Paper => {
            let paper = paper::resolve(version).await?;
            let cached = jars.join(&paper.file_name);
            download::download(
                &paper.url,
                &cached,
                &Checksum::Sha256(paper.sha256),
                progress_events(app, id, format!("Paper {version}")),
            )
            .await?;
            tokio::fs::copy(&cached, dir.join("server.jar")).await?;
            let mut info = InstallInfo::new(version, paper.java_major, "server.jar");
            info.details = Some(format!("Paper build {}", paper.build));
            info.experimental = paper.experimental;
            info.recommended_jvm_args = paper.recommended_flags;
            info
        }
        Platform::Fabric => {
            let launcher = fabric::resolve(version).await?;
            // The launcher runs the vanilla jar, so it needs to be there too.
            let java_major = install_vanilla_jar(app, id, version, &jars, dir).await?;
            let cached = jars.join(format!(
                "fabric-{version}-{}-{}.jar",
                launcher.loader, launcher.installer
            ));
            download::download(
                &launcher.url,
                &cached,
                &Checksum::None,
                progress_events(app, id, format!("Fabric Loader {}", launcher.loader)),
            )
            .await?;
            tokio::fs::copy(&cached, dir.join(fabric::LAUNCHER_JAR)).await?;
            let mut info = InstallInfo::new(version, java_major, fabric::LAUNCHER_JAR);
            info.details = Some(format!("Fabric Loader {}", launcher.loader));
            info
        }
    };

    let runtime = java::runtime_version_for(info.java_major);
    java::ensure_java(
        &paths.runtimes,
        &paths.cache,
        info.java_major,
        progress_events(app, id, format!("Java {runtime}")),
    )
    .await?;
    // Record the Java version actually used (e.g. 25 when 22 was required).
    info.java_major = runtime;
    Ok(info)
}

/// Put Mojang's server jar for `version` into `dir` as `server.jar`.
/// Returns the Java version Mojang says it needs.
async fn install_vanilla_jar(
    app: &AppHandle,
    id: &str,
    version: &str,
    jars: &Path,
    dir: &Path,
) -> Result<u32> {
    let info = mojang::resolve_server(version).await?;
    let cached = jars.join(format!("vanilla-{version}-{}.jar", info.sha1));
    download::download(
        &info.url,
        &cached,
        &Checksum::Sha1(info.sha1),
        progress_events(app, id, format!("Minecraft {version}")),
    )
    .await?;
    tokio::fs::copy(&cached, dir.join("server.jar")).await?;
    Ok(info.java_major)
}

/// The `java` executable for an installed server (already downloaded, so
/// this is just a lookup).
pub async fn java_for(app: &AppHandle, install: &InstallInfo) -> Result<PathBuf> {
    let paths = paths(app)?;
    java::ensure_java(&paths.runtimes, &paths.cache, install.java_major, |_, _| {}).await
}
