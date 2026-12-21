//! Bringing in a server the user already runs, from its folder or a `.zip`
//! (what hosting companies export). Faber looks at the files to guess the
//! server type and Minecraft version, the user confirms, and the files are
//! copied into a new server. Faber installs its own server jar on the first
//! start, so the old jars, libraries and caches are left behind.
//!
//! A `.zip` is unpacked into `<app-data>/imports/` first (same disk as the
//! servers, so importing it is a quick move), and removed when it's imported
//! or the user cancels.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::Serialize;

use crate::store::Platform;

/// Files and folders that aren't copied: Faber's own config name, and what
/// the server software downloads or generates by itself.
const SKIP: &[&str] = &["server.json", "cache", "libraries", "versions", ".fabric"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    /// The server's folder: what `import` copies from.
    pub source: String,
    /// The folder's name, as a starting point for the server's name.
    pub name: String,
    /// What it looks like; `None` if it can't be told.
    pub platform: Option<Platform>,
    pub mc_version: Option<String>,
    pub worlds: Vec<String>,
    /// Mods or plugins in it.
    pub addons: usize,
    pub size_bytes: u64,
    /// Why it can't be imported, if it can't.
    pub problem: Option<String>,
}

fn looks_like_server(dir: &Path) -> bool {
    dir.join("server.properties").is_file() || dir.join("eula.txt").is_file()
}

/// The server's folder: the chosen one, or the only folder in it that
/// looks like a server (zips often hold one top folder).
fn find_root(path: &Path) -> Result<PathBuf> {
    if looks_like_server(path) {
        return Ok(path.to_path_buf());
    }
    let inner: Vec<PathBuf> = std::fs::read_dir(path)
        .context("couldn't open the folder")?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && looks_like_server(p))
        .collect();
    match inner.as_slice() {
        [one] => Ok(one.clone()),
        [] => bail!(
            "this doesn't look like a Minecraft server: there's no server.properties or eula.txt in it"
        ),
        _ => bail!("there are several servers in here; choose one of their folders"),
    }
}

/// Which server software made this folder.
fn detect_platform(dir: &Path) -> Result<Platform, String> {
    let has = |p: &str| dir.join(p).exists();
    if has("libraries/net/minecraftforge") || has("libraries/net/neoforged") {
        return Err(
            "this is a Forge or NeoForge server. Faber runs Vanilla, Paper and Fabric servers for now"
                .into(),
        );
    }
    if has("bukkit.yml") || has("spigot.yml") || has("config/paper-global.yml") || has("plugins") {
        Ok(Platform::Paper)
    } else if has(".fabric") || has("fabric-server-launcher.properties") || has("mods") {
        Ok(Platform::Fabric)
    } else {
        Ok(Platform::Vanilla)
    }
}

/// The Minecraft version, from the last log ("Starting minecraft server
/// version 1.21.4"), Paper's version history, or a jar's name.
fn detect_version(dir: &Path) -> Option<String> {
    let from_log = std::fs::read_to_string(dir.join("logs/latest.log"))
        .ok()
        .and_then(|log| {
            log.lines().find_map(|l| {
                let (_, rest) = l.split_once("Starting minecraft server version ")?;
                Some(rest.trim().to_string())
            })
        });
    let from_paper = || {
        let text = std::fs::read_to_string(dir.join("version_history.json")).ok()?;
        let (_, rest) = text.rsplit_once("(MC: ")?;
        Some(rest.split(')').next()?.trim().to_string())
    };
    let from_jar = || {
        std::fs::read_dir(dir).ok()?.flatten().find_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.strip_suffix(".jar")?;
            version_in(&name)
        })
    };
    from_log
        .or_else(from_paper)
        .or_else(from_jar)
        .filter(|v| !v.is_empty() && v.len() <= 32)
}

/// The first `1.21.4`- or `26.3`-like run of digits and dots in a name.
fn version_in(name: &str) -> Option<String> {
    name.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|part| part.trim_matches('.'))
        .find(|part| part.contains('.') && part.split('.').all(|n| !n.is_empty()))
        .map(str::to_string)
}

pub async fn inspect(path: &Path) -> Result<Inspection> {
    let path = path.to_path_buf();
    let root = tokio::task::spawn_blocking(move || find_root(&path))
        .await
        .context("the check stopped")??;
    let worlds = crate::worlds::list(&root)
        .await?
        .into_iter()
        .filter(|w| w.exists)
        .map(|w| w.name)
        .collect();
    let dir = root.clone();
    let (platform, mc_version, addons, size_bytes) = tokio::task::spawn_blocking(move || {
        let platform = detect_platform(&dir);
        let folder = match platform {
            Ok(Platform::Paper) => "plugins",
            _ => "mods",
        };
        let addons = std::fs::read_dir(dir.join(folder))
            .map(|entries| {
                entries
                    .flatten()
                    .filter(|e| e.file_name().to_string_lossy().ends_with(".jar"))
                    .count()
            })
            .unwrap_or(0);
        (
            platform,
            detect_version(&dir),
            addons,
            crate::java::dir_size(&dir),
        )
    })
    .await
    .context("the check stopped")?;
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Inspection {
        source: root.display().to_string(),
        name,
        problem: platform.as_ref().err().cloned(),
        platform: platform.ok(),
        mc_version,
        worlds,
        addons,
        size_bytes,
    })
}

/// Where `.zip` imports are unpacked.
pub fn staging_root(data_dir: &Path) -> PathBuf {
    data_dir.join("imports")
}

/// Unpack a server `.zip` into the staging folder; returns that folder.
/// Earlier unpacked imports are cleared first (one import at a time).
pub async fn unpack(data_dir: &Path, zip_path: &Path) -> Result<PathBuf> {
    let staging = staging_root(data_dir);
    let _ = tokio::fs::remove_dir_all(&staging).await;
    let target = staging.join(
        zip_path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .filter(|s| crate::properties::is_plain_name(s))
            .unwrap_or_else(|| "server".into()),
    );
    let (zip_path, out) = (zip_path.to_path_buf(), target.clone());
    let result = tokio::task::spawn_blocking(move || -> Result<()> {
        let file = std::fs::File::open(&zip_path).context("couldn't open the file")?;
        let mut zip = zip::ZipArchive::new(file).context("this isn't a .zip file")?;
        // `extract` refuses entries that would land outside `out`.
        zip.extract(&out).context("couldn't unpack it")
    })
    .await
    .context("unpacking stopped")?;
    if result.is_err() {
        let _ = tokio::fs::remove_dir_all(&staging).await;
    }
    result.map(|()| target)
}

/// Remove an unpacked `.zip` that wasn't imported.
pub async fn discard(data_dir: &Path, source: &Path) {
    if source.starts_with(staging_root(data_dir)) {
        let _ = tokio::fs::remove_dir_all(staging_root(data_dir)).await;
    }
}

/// Copy (or, from the staging folder, move) a server's files into `to`.
pub async fn copy_server(from: &Path, to: &Path, moving: bool) -> Result<()> {
    if !looks_like_server(from) {
        bail!("this doesn't look like a Minecraft server anymore");
    }
    let (from, to) = (from.to_path_buf(), to.to_path_buf());
    tokio::task::spawn_blocking(move || copy_top(&from, &to, moving))
        .await
        .context("copying stopped")?
}

fn copy_top(from: &Path, to: &Path, moving: bool) -> Result<()> {
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = entry.file_type()?;
        // The old server jars: Faber installs its own.
        let jar = kind.is_file() && name.to_lowercase().ends_with(".jar");
        if SKIP.contains(&name.as_str()) || jar {
            continue;
        }
        let target = to.join(&name);
        if moving && std::fs::rename(entry.path(), &target).is_ok() {
            continue;
        }
        if kind.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), &target)
                .with_context(|| format!("couldn't copy {name}"))?;
        }
    }
    Ok(())
}

fn copy_dir(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        // Held by a running server; the new one makes its own.
        if entry.file_name() == "session.lock" {
            continue;
        }
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), &target)
                .with_context(|| format!("couldn't copy {}", entry.path().display()))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_versions_in_names() {
        assert_eq!(
            version_in("paper-1.21.4-232.jar").as_deref(),
            Some("1.21.4")
        );
        assert_eq!(
            version_in("minecraft_server.1.20.1.jar").as_deref(),
            Some("1.20.1")
        );
        assert_eq!(version_in("server-26.3.jar").as_deref(), Some("26.3"));
        assert_eq!(version_in("server.jar"), None);
    }

    #[tokio::test]
    async fn inspects_and_copies_a_paper_server() {
        let base = std::env::temp_dir().join(format!("faber-import-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        // A zip-like layout: the server sits in one folder inside the chosen one.
        let server = base.join("picked/My Server");
        std::fs::create_dir_all(server.join("world/region")).unwrap();
        std::fs::create_dir_all(server.join("plugins")).unwrap();
        std::fs::create_dir_all(server.join("logs")).unwrap();
        std::fs::create_dir_all(server.join("libraries/x")).unwrap();
        std::fs::write(server.join("server.properties"), "level-name=world\n").unwrap();
        std::fs::write(server.join("bukkit.yml"), "").unwrap();
        std::fs::write(server.join("world/level.dat"), "x").unwrap();
        std::fs::write(server.join("world/session.lock"), "x").unwrap();
        std::fs::write(server.join("plugins/Essentials.jar"), "x").unwrap();
        std::fs::write(server.join("paper-1.21.4-232.jar"), "x").unwrap();
        std::fs::write(
            server.join("logs/latest.log"),
            "[12:00:00] [Server thread/INFO]: Starting minecraft server version 1.21.4\n",
        )
        .unwrap();

        let found = inspect(&base.join("picked")).await.unwrap();
        assert_eq!(found.name, "My Server");
        assert!(matches!(found.platform, Some(Platform::Paper)));
        assert_eq!(found.mc_version.as_deref(), Some("1.21.4"));
        assert_eq!(found.worlds, ["world"]);
        assert_eq!(found.addons, 1);
        assert!(found.problem.is_none());

        let to = base.join("copy");
        std::fs::create_dir_all(&to).unwrap();
        copy_server(Path::new(&found.source), &to, false)
            .await
            .unwrap();
        assert!(to.join("world/level.dat").is_file());
        assert!(to.join("plugins/Essentials.jar").is_file());
        assert!(!to.join("world/session.lock").exists());
        assert!(!to.join("libraries").exists());
        assert!(!to.join("paper-1.21.4-232.jar").exists());
        // The original is left as it was.
        assert!(server.join("paper-1.21.4-232.jar").is_file());
        std::fs::remove_dir_all(base).ok();
    }

    #[test]
    fn refuses_forge() {
        let dir = std::env::temp_dir().join(format!("faber-forge-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("libraries/net/minecraftforge")).unwrap();
        assert!(detect_platform(&dir).unwrap_err().contains("Forge"));
        std::fs::remove_dir_all(dir).ok();
    }
}
