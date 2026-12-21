//! Who may join and who's in charge: the server's whitelist, operators and
//! bans (`whitelist.json`, `ops.json`, `banned-players.json`), plus everyone
//! who has joined before (`usercache.json`).
//!
//! While the server runs, changes go through console commands so they apply
//! right away; the server then rewrites the files itself. While it's stopped
//! we edit the files. Entries keep fields we don't know about.
//!
//! Entries need the player's UUID. With `online-mode=true` that's their Mojang
//! account's (looked up by name); with `online-mode=false` (cracked players)
//! Minecraft makes one from the name, and so do we.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use anyhow::{Context, Result, anyhow};
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::download::http;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Whitelist,
    Unwhitelist,
    Op,
    Deop,
    Ban,
    Pardon,
    Kick,
}

impl Action {
    /// The console command for a running server.
    pub fn command(self, name: &str) -> String {
        match self {
            Action::Whitelist => format!("whitelist add {name}"),
            Action::Unwhitelist => format!("whitelist remove {name}"),
            Action::Op => format!("op {name}"),
            Action::Deop => format!("deop {name}"),
            Action::Ban => format!("ban {name}"),
            Action::Pardon => format!("pardon {name}"),
            Action::Kick => format!("kick {name}"),
        }
    }

    /// The file the action changes (none for kick).
    pub fn file(self) -> Option<&'static str> {
        match self {
            Action::Whitelist | Action::Unwhitelist => Some(WHITELIST),
            Action::Op | Action::Deop => Some(OPS),
            Action::Ban | Action::Pardon => Some(BANS),
            Action::Kick => None,
        }
    }

    /// Adds someone (needs their UUID) rather than removing them.
    fn adds(self) -> bool {
        matches!(self, Action::Whitelist | Action::Op | Action::Ban)
    }
}

const WHITELIST: &str = "whitelist.json";
const OPS: &str = "ops.json";
const BANS: &str = "banned-players.json";
const USER_CACHE: &str = "usercache.json";

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Player {
    pub name: String,
    pub uuid: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Banned {
    pub name: String,
    pub uuid: String,
    pub reason: Option<String>,
}

/// Everything the Players tab shows (online players come from the runtime).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayersView {
    pub whitelist: Vec<Player>,
    pub ops: Vec<Player>,
    pub banned: Vec<Banned>,
    /// Everyone who has joined before, newest first.
    pub known: Vec<Player>,
}

pub async fn view(dir: &Path) -> Result<PlayersView> {
    let player = |v: &Value| {
        Some(Player {
            name: v["name"].as_str()?.to_string(),
            uuid: v["uuid"].as_str().unwrap_or_default().to_string(),
        })
    };
    let mut known: Vec<Player> = read(dir, USER_CACHE)
        .await?
        .iter()
        .filter_map(player)
        .collect();
    // The cache is oldest first.
    known.reverse();
    Ok(PlayersView {
        whitelist: read(dir, WHITELIST)
            .await?
            .iter()
            .filter_map(player)
            .collect(),
        ops: read(dir, OPS).await?.iter().filter_map(player).collect(),
        banned: read(dir, BANS)
            .await?
            .iter()
            .filter_map(|v| {
                let p = player(v)?;
                Some(Banned {
                    name: p.name,
                    uuid: p.uuid,
                    reason: v["reason"].as_str().map(str::to_string),
                })
            })
            .collect(),
        known,
    })
}

/// Apply `action` to the files of a stopped server.
pub async fn apply_to_files(
    dir: &Path,
    action: Action,
    name: &str,
    online_mode: bool,
) -> Result<()> {
    let file = action
        .file()
        .ok_or_else(|| anyhow!("the server isn't running"))?;
    let mut entries = read(dir, file).await?;
    let matches = |v: &Value| {
        v["name"]
            .as_str()
            .is_some_and(|n| n.eq_ignore_ascii_case(name))
    };
    if !action.adds() {
        entries.retain(|v| !matches(v));
        return write(dir, file, &entries).await;
    }
    if entries.iter().any(matches) {
        return Ok(());
    }
    let player = identify(dir, name, online_mode).await?;
    entries.push(match action {
        Action::Op => json!({
            "uuid": player.uuid,
            "name": player.name,
            "level": 4,
            "bypassesPlayerLimit": false,
        }),
        Action::Ban => json!({
            "uuid": player.uuid,
            "name": player.name,
            "created": ban_timestamp(SystemTime::now()),
            "source": "Server",
            "expires": "forever",
            "reason": "Banned by an operator.",
        }),
        _ => json!({ "uuid": player.uuid, "name": player.name }),
    });
    write(dir, file, &entries).await
}

/// Check a name before a running server is asked to add the player: the
/// server would only say "That player does not exist" in its console.
pub async fn check_exists(dir: &Path, name: &str, online_mode: bool) -> Result<()> {
    identify(dir, name, online_mode).await.map(|_| ())
}

/// When a file last changed, to notice the server rewriting it.
pub async fn modified(dir: &Path, file: &str) -> Option<SystemTime> {
    tokio::fs::metadata(dir.join(file))
        .await
        .ok()?
        .modified()
        .ok()
}

/// Wait (briefly) until the server has rewritten `file` after a command.
pub async fn wait_for_change(dir: &Path, file: &str, before: Option<SystemTime>) {
    for _ in 0..30 {
        if modified(dir, file).await != before {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

fn path(dir: &Path, file: &str) -> PathBuf {
    dir.join(file)
}

async fn read(dir: &Path, file: &str) -> Result<Vec<Value>> {
    match tokio::fs::read_to_string(path(dir, file)).await {
        // Minecraft writes "[]" or nothing at all for an empty list.
        Ok(text) if text.trim().is_empty() => Ok(Vec::new()),
        Ok(text) => serde_json::from_str(&text).with_context(|| format!("{file} isn't valid")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e).with_context(|| format!("could not read {file}")),
    }
}

async fn write(dir: &Path, file: &str, entries: &[Value]) -> Result<()> {
    let text = serde_json::to_string_pretty(entries)?;
    tokio::fs::write(path(dir, file), text)
        .await
        .with_context(|| format!("could not save {file}"))
}

/// A player's UUID and name: from the server's own files if they've been
/// seen before, otherwise from Mojang (or made up, for cracked servers).
async fn identify(dir: &Path, name: &str, online_mode: bool) -> Result<Player> {
    if !online_mode {
        return Ok(Player {
            uuid: offline_uuid(name),
            name: name.to_string(),
        });
    }
    for file in [USER_CACHE, WHITELIST, OPS, BANS] {
        let known = read(dir, file).await.unwrap_or_default();
        if let Some(v) = known.iter().find(|v| {
            v["name"]
                .as_str()
                .is_some_and(|n| n.eq_ignore_ascii_case(name))
        }) && let (Some(uuid), Some(name)) = (v["uuid"].as_str(), v["name"].as_str())
        {
            return Ok(Player {
                uuid: uuid.to_string(),
                name: name.to_string(),
            });
        }
    }
    mojang_profile(name).await
}

/// The account's UUID and properly-cased name.
async fn mojang_profile(name: &str) -> Result<Player> {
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
    Ok(Player {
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

/// `2026-12-21 14:30:05 +0000`, the format of `created` in the bans file.
fn ban_timestamp(at: SystemTime) -> String {
    let secs = at
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (days, rest) = ((secs / 86_400) as i64, secs % 86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} +0000",
        rest / 3600,
        rest / 60 % 60,
        rest % 60
    )
}

/// Days since 1970-01-01 to (year, month, day), from Howard Hinnant's
/// `civil_from_days` (public domain).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_offline_uuids_like_minecraft() {
        assert_eq!(
            offline_uuid("Notch"),
            "b50ad385-829d-3141-a216-7e7d7539ba7f"
        );
    }

    #[test]
    fn formats_ban_dates() {
        let at = SystemTime::UNIX_EPOCH + Duration::from_secs(1_798_036_205);
        assert_eq!(ban_timestamp(at), "2026-12-23 14:30:05 +0000");
        assert_eq!(
            ban_timestamp(SystemTime::UNIX_EPOCH),
            "1970-01-01 00:00:00 +0000"
        );
    }
}
