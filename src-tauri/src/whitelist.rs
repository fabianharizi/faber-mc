//! The server's whitelist (`whitelist.json`): who may join when the whitelist
//! is on. We edit the file ourselves, so it works while the server is stopped
//! too; a running server is told to reload it.
//!
//! Entries need the player's UUID. With `online-mode=true` that's their Mojang
//! account's (looked up by name); with `online-mode=false` (cracked players)
//! Minecraft makes one from the name, and so do we.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow};
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};

use crate::download::http;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Entry {
    pub uuid: String,
    pub name: String,
}

pub fn path(server_dir: &Path) -> PathBuf {
    server_dir.join("whitelist.json")
}

pub async fn read(server_dir: &Path) -> Result<Vec<Entry>> {
    match tokio::fs::read_to_string(path(server_dir)).await {
        // Minecraft writes "[]" or nothing at all for an empty list.
        Ok(text) if text.trim().is_empty() => Ok(Vec::new()),
        Ok(text) => serde_json::from_str(&text).context("whitelist.json isn't valid"),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e).context("could not read whitelist.json"),
    }
}

async fn write(server_dir: &Path, entries: &[Entry]) -> Result<()> {
    let text = serde_json::to_string_pretty(entries)?;
    tokio::fs::write(path(server_dir), text)
        .await
        .context("could not save whitelist.json")
}

/// Add a player; returns the list. Their name is spelled as Mojang has it.
pub async fn add(server_dir: &Path, name: &str, online_mode: bool) -> Result<Vec<Entry>> {
    let mut entries = read(server_dir).await?;
    if entries.iter().any(|e| e.name.eq_ignore_ascii_case(name)) {
        return Ok(entries);
    }
    let entry = if online_mode {
        mojang_profile(name).await?
    } else {
        Entry {
            uuid: offline_uuid(name),
            name: name.to_string(),
        }
    };
    entries.push(entry);
    write(server_dir, &entries).await?;
    Ok(entries)
}

pub async fn remove(server_dir: &Path, name: &str) -> Result<Vec<Entry>> {
    let mut entries = read(server_dir).await?;
    entries.retain(|e| !e.name.eq_ignore_ascii_case(name));
    write(server_dir, &entries).await?;
    Ok(entries)
}

/// The account's UUID and properly-cased name.
async fn mojang_profile(name: &str) -> Result<Entry> {
    #[derive(Deserialize)]
    struct Profile {
        id: String,
        name: String,
    }
    let url = format!("https://api.mojang.com/users/profiles/minecraft/{name}");
    let response = http()
        .get(url)
        .send()
        .await
        .context("couldn't reach Mojang to look up the player")?;
    let status = response.status();
    // Unknown names: 404 now, 204 (empty) in the past.
    if status == reqwest::StatusCode::NOT_FOUND || status == reqwest::StatusCode::NO_CONTENT {
        return Err(anyhow!("there's no Minecraft account called “{name}”"));
    }
    let profile: Profile = response
        .error_for_status()
        .context("Mojang couldn't look up the player")?
        .json()
        .await?;
    let uuid = uuid::Uuid::parse_str(&profile.id).context("Mojang sent an invalid UUID")?;
    Ok(Entry {
        uuid: uuid.hyphenated().to_string(),
        name: profile.name,
    })
}

/// What Minecraft uses without account checks: Java's
/// `UUID.nameUUIDFromBytes("OfflinePlayer:" + name)`, an MD5-based v3 UUID.
fn offline_uuid(name: &str) -> String {
    let hash: [u8; 16] = Md5::digest(format!("OfflinePlayer:{name}")).into();
    uuid::Builder::from_md5_bytes(hash)
        .into_uuid()
        .hyphenated()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_offline_uuids_like_minecraft() {
        // Known value for "Notch" (e.g. from any offline-mode server).
        assert_eq!(
            offline_uuid("Notch"),
            "b50ad385-829d-3141-a216-7e7d7539ba7f"
        );
    }
}
