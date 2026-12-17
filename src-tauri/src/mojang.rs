//! Mojang's official version data: which versions exist, where each server
//! jar lives, its SHA-1, and which Java version it needs.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::download::http;

const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

// `#[derive(Deserialize)]` generates the JSON-parsing code for these structs.
// Fields we don't list are simply ignored.

#[derive(Deserialize)]
struct Manifest {
    versions: Vec<ManifestEntry>,
}

#[derive(Deserialize)]
struct ManifestEntry {
    id: String,
    // `type` is a reserved word in Rust, so we rename the field.
    #[serde(rename = "type")]
    kind: String,
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionDetails {
    downloads: Downloads,
    // Very old versions don't have this field, so it's an `Option`.
    java_version: Option<JavaVersion>,
}

#[derive(Deserialize)]
struct Downloads {
    server: Option<Artifact>,
}

#[derive(Deserialize)]
struct Artifact {
    sha1: String,
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JavaVersion {
    major_version: u32,
}

/// A version as shown in the UI.
#[derive(Serialize, Clone)]
pub struct McVersion {
    pub id: String,
    /// "release", "snapshot", "old_beta", ...
    pub kind: String,
}

async fn fetch_manifest() -> Result<Manifest> {
    let manifest = http()
        .get(MANIFEST_URL)
        .send()
        .await
        .context("could not reach Mojang's version list")?
        .error_for_status()?
        .json()
        .await?;
    Ok(manifest)
}

/// All versions, newest first (that's the order Mojang uses).
pub async fn list_versions(include_snapshots: bool) -> Result<Vec<McVersion>> {
    let manifest = fetch_manifest().await?;
    Ok(manifest
        .versions
        .into_iter()
        .filter(|v| v.kind == "release" || (include_snapshots && v.kind == "snapshot"))
        .map(|v| McVersion {
            id: v.id,
            kind: v.kind,
        })
        .collect())
}

/// Everything needed to install a vanilla server.
pub struct ServerDownload {
    pub url: String,
    pub sha1: String,
    pub java_major: u32,
}

pub async fn resolve_server(version: &str) -> Result<ServerDownload> {
    let manifest = fetch_manifest().await?;
    let entry = manifest
        .versions
        .into_iter()
        .find(|v| v.id == version)
        .with_context(|| format!("unknown Minecraft version {version}"))?;

    let details: VersionDetails = http()
        .get(&entry.url)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let server = details
        .downloads
        .server
        .with_context(|| format!("Minecraft {version} has no official server download"))?;

    Ok(ServerDownload {
        url: server.url,
        sha1: server.sha1,
        // Versions without the field are old enough to run on Java 8.
        java_major: details.java_version.map_or(8, |j| j.major_version),
    })
}
