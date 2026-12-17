//! Downloads and caches Java runtimes (Eclipse Temurin JREs from Adoptium),
//! so users never have to install Java themselves.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::Deserialize;

use crate::download::{self, Checksum, http};

/// Map the Java version Mojang asks for onto one Adoptium actually ships.
///
/// Adoptium only keeps long-term-support versions (8, 11, 17, 21, 25, ...).
/// A newer Java can run a server that asks for an older non-LTS one
/// (e.g. 1.17 asks for Java 16; Java 17 runs it fine).
pub fn runtime_version_for(required_major: u32) -> u32 {
    match required_major {
        0..=8 => 8,
        9..=11 => 11,
        12..=17 => 17,
        18..=21 => 21,
        22..=25 => 25,
        other => other,
    }
}

// `cfg!(...)` is evaluated at compile time: each OS build gets its own answer.
fn adoptium_os() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    }
}

fn adoptium_arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x64"
    }
}

#[derive(Deserialize)]
struct Asset {
    binary: Binary,
}

#[derive(Deserialize)]
struct Binary {
    package: Package,
}

#[derive(Deserialize)]
struct Package {
    link: String,
    checksum: String,
    name: String,
}

/// Written after a successful extraction, so a half-extracted runtime
/// (e.g. the app was closed mid-way) is detected and redone.
const INSTALLED_MARKER: &str = ".installed";

/// Make sure a Java runtime suitable for `required_major` is installed,
/// and return the path to its `java` executable.
pub async fn ensure_java(
    runtimes_dir: &Path,
    cache_dir: &Path,
    required_major: u32,
    on_progress: impl FnMut(u64, Option<u64>),
) -> Result<PathBuf> {
    let version = runtime_version_for(required_major);
    let install_dir = runtimes_dir.join(format!("java-{version}"));
    if install_dir.join(INSTALLED_MARKER).exists() {
        return find_java_executable(&install_dir);
    }

    let (os, arch) = (adoptium_os(), adoptium_arch());
    let api = format!(
        "https://api.adoptium.net/v3/assets/latest/{version}/hotspot\
         ?architecture={arch}&image_type=jre&os={os}&vendor=eclipse"
    );
    let assets: Vec<Asset> = http()
        .get(&api)
        .send()
        .await
        .context("could not reach the Java download service (Adoptium)")?
        .error_for_status()?
        .json()
        .await?;
    let package = assets
        .into_iter()
        .next()
        .map(|a| a.binary.package)
        .with_context(|| format!("no Java {version} runtime is available for {os}-{arch}"))?;

    let archive = cache_dir.join(&package.name);
    download::download(
        &package.link,
        &archive,
        &Checksum::Sha256(package.checksum),
        on_progress,
    )
    .await?;

    // Start from a clean folder in case an earlier attempt was interrupted.
    let _ = tokio::fs::remove_dir_all(&install_dir).await;

    // Extracting is slow, blocking file I/O. `spawn_blocking` runs it on a
    // separate thread pool so it doesn't freeze the async runtime.
    // `move` gives the closure its own copies of the paths.
    let (archive_path, target) = (archive.clone(), install_dir.clone());
    tauri::async_runtime::spawn_blocking(move || extract(&archive_path, &target)).await??;

    tokio::fs::write(install_dir.join(INSTALLED_MARKER), b"").await?;
    find_java_executable(&install_dir)
}

fn extract(archive: &Path, dest: &Path) -> Result<()> {
    std::fs::create_dir_all(dest)?;
    let file = std::fs::File::open(archive)?;
    let name = archive.to_string_lossy();
    if name.ends_with(".zip") {
        zip::ZipArchive::new(file)?.extract(dest)?;
    } else if name.ends_with(".tar.gz") {
        tar::Archive::new(flate2::read::GzDecoder::new(file)).unpack(dest)?;
    } else {
        bail!("unknown archive format: {name}");
    }
    Ok(())
}

/// The archive contains one top-level folder (e.g. `jdk-21.0.5+11-jre`).
/// On macOS the runtime sits inside `Contents/Home`.
fn find_java_executable(install_dir: &Path) -> Result<PathBuf> {
    let exe = if cfg!(windows) { "java.exe" } else { "java" };
    for entry in std::fs::read_dir(install_dir)? {
        let dir = entry?.path();
        for candidate in [
            dir.join("bin").join(exe),
            dir.join("Contents").join("Home").join("bin").join(exe),
        ] {
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    bail!("Java executable not found in {}", install_dir.display())
}
