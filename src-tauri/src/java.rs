//! Downloads and caches Java runtimes (Eclipse Temurin JREs from Adoptium),
//! so users never have to install Java themselves.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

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

/// A runtime in the runtimes folder.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstalledRuntime {
    pub major: u32,
    /// Full version from the folder name, like "21.0.5+11".
    pub version: Option<String>,
    pub size_bytes: u64,
}

/// The installed runtimes, newest first. Half-extracted ones are skipped.
pub async fn installed_runtimes(runtimes_dir: &Path) -> Result<Vec<InstalledRuntime>> {
    let dir = runtimes_dir.to_path_buf();
    // Adding up file sizes walks thousands of files: blocking work.
    tauri::async_runtime::spawn_blocking(move || list_runtimes(&dir)).await?
}

fn list_runtimes(runtimes_dir: &Path) -> Result<Vec<InstalledRuntime>> {
    let entries = match std::fs::read_dir(runtimes_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).context("could not read the Java folder"),
    };
    let mut runtimes = Vec::new();
    for entry in entries {
        let path = entry?.path();
        let major = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix("java-"))
            .and_then(|version| version.parse().ok());
        let Some(major) = major else { continue };
        if !path.join(INSTALLED_MARKER).exists() {
            continue;
        }
        runtimes.push(InstalledRuntime {
            major,
            version: full_version(&path),
            size_bytes: dir_size(&path),
        });
    }
    runtimes.sort_by_key(|r| std::cmp::Reverse(r.major));
    Ok(runtimes)
}

/// "jdk-21.0.5+11-jre" → "21.0.5+11" ("jdk8u432-b06-jre" → "8u432-b06").
fn full_version(install_dir: &Path) -> Option<String> {
    std::fs::read_dir(install_dir)
        .ok()?
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.path().is_dir())
        .find_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let version = name.strip_prefix("jdk")?.trim_start_matches('-');
            Some(version.trim_end_matches("-jre").to_string())
        })
}

/// Total size of the files in a folder. Links are not followed.
pub(crate) fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .filter_map(|entry| entry.ok())
        .map(|entry| match entry.file_type() {
            Ok(t) if t.is_dir() => dir_size(&entry.path()),
            Ok(t) if t.is_file() => entry.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// Delete a downloaded runtime. It's downloaded again if a server needs it.
pub async fn remove_runtime(runtimes_dir: &Path, major: u32) -> Result<()> {
    let dir = runtimes_dir.join(format!("java-{major}"));
    match tokio::fs::remove_dir_all(&dir).await {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e).with_context(|| format!("could not delete {}", dir.display())),
    }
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
