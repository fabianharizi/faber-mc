//! Paper: a faster server that runs Bukkit/Spigot plugins.
//!
//! Uses PaperMC's "Fill" download API (v3). For each Minecraft version it
//! also tells us the minimum Java version and the JVM flags Paper recommends.

use std::collections::HashMap;

use anyhow::{Context, Result};
use serde::Deserialize;

use crate::download::http;
use crate::mojang::McVersion;

const API: &str = "https://fill.papermc.io/v3/projects/paper";

#[derive(Deserialize)]
struct VersionList {
    versions: Vec<VersionEntry>,
}

#[derive(Deserialize)]
struct VersionEntry {
    version: VersionInfo,
}

#[derive(Deserialize)]
struct VersionInfo {
    id: String,
    java: Option<JavaInfo>,
}

#[derive(Deserialize)]
struct JavaInfo {
    version: Option<JavaVersion>,
    flags: Option<JavaFlags>,
}

#[derive(Deserialize)]
struct JavaVersion {
    minimum: u32,
}

#[derive(Deserialize)]
struct JavaFlags {
    #[serde(default)]
    recommended: Vec<String>,
}

#[derive(Deserialize)]
struct Build {
    id: u32,
    channel: String,
    downloads: HashMap<String, BuildDownload>,
}

#[derive(Deserialize)]
struct BuildDownload {
    name: String,
    checksums: Checksums,
    url: String,
}

#[derive(Deserialize)]
struct Checksums {
    sha256: String,
}

async fn get_json<T: serde::de::DeserializeOwned>(url: &str) -> Result<T> {
    let value = http()
        .get(url)
        .send()
        .await
        .context("could not reach PaperMC's download server")?
        .error_for_status()?
        .json()
        .await?;
    Ok(value)
}

/// Release candidates and pre-releases have a `-` in their id (`26.4-rc-2`).
fn is_prerelease(id: &str) -> bool {
    id.contains('-')
}

/// Versions Paper supports, newest first.
pub async fn list_versions(include_snapshots: bool) -> Result<Vec<McVersion>> {
    let list: VersionList = get_json(&format!("{API}/versions")).await?;
    Ok(list
        .versions
        .into_iter()
        .map(|v| v.version.id)
        .filter(|id| include_snapshots || !is_prerelease(id))
        .map(|id| McVersion {
            kind: if is_prerelease(&id) {
                "snapshot"
            } else {
                "release"
            }
            .into(),
            id,
        })
        .collect())
}

/// Everything needed to install one Paper build.
pub struct PaperDownload {
    pub url: String,
    pub sha256: String,
    pub file_name: String,
    pub build: u32,
    /// No stable build exists yet for this version (common right after a
    /// Minecraft release), so this is an experimental one.
    pub experimental: bool,
    pub java_major: u32,
    pub recommended_flags: Vec<String>,
}

pub async fn resolve(version: &str) -> Result<PaperDownload> {
    #[derive(Deserialize)]
    struct VersionResponse {
        version: VersionInfo,
    }
    let info: VersionResponse = get_json(&format!("{API}/versions/{version}"))
        .await
        .with_context(|| format!("Paper doesn't support Minecraft {version}"))?;
    let java = info.version.java;

    // Prefer the newest stable build; fall back to the newest of any kind.
    let stable: Vec<Build> =
        get_json(&format!("{API}/versions/{version}/builds?channel=STABLE")).await?;
    let build = match stable.into_iter().next() {
        Some(build) => build,
        None => get_json(&format!("{API}/versions/{version}/builds/latest")).await?,
    };
    let experimental = build.channel != "STABLE";
    let download = build
        .downloads
        .get("server:default")
        .with_context(|| format!("Paper build {} has no server download", build.id))?;

    Ok(PaperDownload {
        url: download.url.clone(),
        sha256: download.checksums.sha256.clone(),
        file_name: download.name.clone(),
        build: build.id,
        experimental,
        java_major: java
            .as_ref()
            .and_then(|j| j.version.as_ref())
            .map_or(8, |v| v.minimum),
        recommended_flags: java
            .and_then(|j| j.flags)
            .map(|f| f.recommended)
            .unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Talks to the real API: `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_api() {
        let versions = list_versions(false).await.unwrap();
        assert!(versions.iter().any(|v| v.id == "1.21.4"));
        assert!(versions.iter().all(|v| !v.id.contains('-')));
        let old = resolve("1.16.5").await.unwrap();
        assert!(!old.experimental && old.java_major == 8 && old.sha256.len() == 64);
        let new = resolve(&versions[0].id).await.unwrap();
        assert!(new.java_major >= 21 && !new.recommended_flags.is_empty());
    }
}
