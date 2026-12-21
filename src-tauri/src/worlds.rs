//! The worlds in a server's folder: a world is a folder with a `level.dat`.
//! The server plays the one named by `level-name` in `server.properties`;
//! switching worlds changes that. Paper keeps the nether and the end in
//! separate `<world>_nether` / `<world>_the_end` folders; they're treated as
//! part of their world.
//!
//! Worlds can also come from the player's own singleplayer saves, from a
//! `.zip` (with `level.dat` at its root or in one of its folders), and go out
//! as a `.zip` in the Downloads folder.

use std::fs::File;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

use crate::properties::{self, Property, is_plain_name};

const SIBLINGS: [&str; 2] = ["_nether", "_the_end"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct World {
    /// The folder name; what `level-name` is set to.
    pub name: String,
    pub active: bool,
    /// False for a new world that's made on the next start.
    pub exists: bool,
    pub size_bytes: u64,
    pub modified_at: Option<u64>,
}

fn is_world(dir: &Path) -> bool {
    dir.join("level.dat").is_file()
}

fn modified_ms(path: &Path) -> Option<u64> {
    let time = path.metadata().ok()?.modified().ok()?;
    Some(time.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// The world's folders: itself, plus Paper's nether and end folders.
fn folders(server_dir: &Path, name: &str) -> Vec<PathBuf> {
    std::iter::once(server_dir.join(name))
        .chain(
            SIBLINGS
                .iter()
                .map(|s| server_dir.join(format!("{name}{s}"))),
        )
        .filter(|p| p.is_dir())
        .collect()
}

pub async fn list(server_dir: &Path) -> Result<Vec<World>> {
    let active = properties::level_name(server_dir).await;
    let server_dir = server_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let mut names = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&server_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                // Dot folders are imports in progress.
                if !name.starts_with('.') && entry.path().is_dir() && is_world(&entry.path()) {
                    names.push(name);
                }
            }
        }
        // Paper's `world_nether` has a level.dat too, but belongs to `world`.
        let all = names.clone();
        names.retain(|n| {
            !SIBLINGS.iter().any(|s| {
                n.strip_suffix(s)
                    .is_some_and(|base| all.iter().any(|a| a == base))
            })
        });
        let mut worlds: Vec<World> = names
            .into_iter()
            .map(|name| World {
                active: name == active,
                exists: true,
                size_bytes: folders(&server_dir, &name)
                    .iter()
                    .map(|f| crate::java::dir_size(f))
                    .sum(),
                modified_at: modified_ms(&server_dir.join(&name).join("level.dat")),
                name,
            })
            .collect();
        if !worlds.iter().any(|w| w.active) {
            worlds.push(World {
                name: active,
                active: true,
                exists: false,
                size_bytes: 0,
                modified_at: None,
            });
        }
        // The active one first, then the most recently played.
        worlds.sort_by_key(|w| (!w.active, std::cmp::Reverse(w.modified_at)));
        worlds
    })
    .await
    .context("couldn't list the worlds")
}

fn check_name(name: &str) -> Result<()> {
    if !is_plain_name(name) {
        bail!("that isn't a world name");
    }
    Ok(())
}

/// Play another world from the next start.
pub async fn set_active(server_dir: &Path, name: &str) -> Result<()> {
    check_name(name)?;
    if !is_world(&server_dir.join(name)) {
        bail!("there's no world called {name}");
    }
    properties::set(&server_dir.join("server.properties"), "level-name", name).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWorld {
    pub name: String,
    #[serde(default)]
    pub seed: String,
    /// default, flat, largeBiomes or amplified. Old and new Minecraft
    /// versions both understand these.
    pub level_type: String,
}

/// Make a new world the active one. Minecraft generates it on the next start.
pub async fn create(server_dir: &Path, world: &NewWorld) -> Result<()> {
    let name = clean_name(&world.name);
    check_name(&name)?;
    if server_dir.join(&name).exists() {
        bail!("there's already a world called {name}");
    }
    if !["default", "flat", "largeBiomes", "amplified"].contains(&world.level_type.as_str()) {
        bail!("unknown world type {}", world.level_type);
    }
    let set = |key: &str, value: &str| Property {
        key: key.into(),
        value: value.into(),
    };
    properties::set_many(
        &server_dir.join("server.properties"),
        &[
            set("level-name", &name),
            set("level-seed", world.seed.trim()),
            set("level-type", &world.level_type),
        ],
    )
    .await
}

/// Delete a world that isn't the active one, with its nether and end.
pub async fn delete(server_dir: &Path, name: &str) -> Result<()> {
    check_name(name)?;
    if properties::level_name(server_dir).await == name {
        bail!("switch to another world before deleting this one");
    }
    if !is_world(&server_dir.join(name)) {
        bail!("there's no world called {name}");
    }
    for folder in folders(server_dir, name) {
        tokio::fs::remove_dir_all(&folder)
            .await
            .with_context(|| format!("couldn't delete {}", folder.display()))?;
    }
    Ok(())
}

/// A name that works as a folder on every system: no `<>:"/\|?*`.
fn clean_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control())
        .collect();
    cleaned.trim().trim_end_matches('.').trim().to_string()
}

/// `name`, or `name (2)`, `name (3)`... whichever is free in `dir`. Paper's
/// sibling folders must be free too.
fn free_name(dir: &Path, name: &str, extension: &str) -> String {
    let taken = |n: &str| {
        dir.join(format!("{n}{extension}")).exists()
            || SIBLINGS
                .iter()
                .any(|s| dir.join(format!("{n}{s}{extension}")).exists())
    };
    let base = match clean_name(name) {
        n if is_plain_name(&n) => n,
        _ => "world".to_string(),
    };
    (1..)
        .map(|i| {
            if i == 1 {
                base.clone()
            } else {
                format!("{base} ({i})")
            }
        })
        .find(|n| !taken(n))
        .expect("some name is free")
}

// ---- Singleplayer saves -------------------------------------------------------

/// Where the Minecraft launcher keeps singleplayer worlds.
fn saves_dir() -> Option<PathBuf> {
    let home = || std::env::var_os("HOME").map(PathBuf::from);
    let dir = if cfg!(windows) {
        PathBuf::from(std::env::var_os("APPDATA")?).join(".minecraft")
    } else if cfg!(target_os = "macos") {
        home()?.join("Library/Application Support/minecraft")
    } else {
        home()?.join(".minecraft")
    };
    Some(dir.join("saves"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Save {
    pub folder: String,
    pub modified_at: Option<u64>,
    pub size_bytes: u64,
}

pub async fn saves() -> Vec<Save> {
    tokio::task::spawn_blocking(|| {
        let Some(dir) = saves_dir() else {
            return Vec::new();
        };
        let Ok(entries) = std::fs::read_dir(dir) else {
            return Vec::new();
        };
        let mut saves: Vec<Save> = entries
            .flatten()
            .filter(|e| is_world(&e.path()))
            .map(|e| Save {
                folder: e.file_name().to_string_lossy().into_owned(),
                modified_at: modified_ms(&e.path().join("level.dat")),
                size_bytes: crate::java::dir_size(&e.path()),
            })
            .collect();
        saves.sort_by_key(|s| std::cmp::Reverse(s.modified_at));
        saves
    })
    .await
    .unwrap_or_default()
}

fn copy_dir(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        // Held by Minecraft while the world is open; the server makes its own.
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

/// Fill a folder next to the final one, then rename it, so a failure never
/// leaves half a world behind.
async fn build_world<F>(server_dir: &Path, name: &str, fill: F) -> Result<()>
where
    F: FnOnce(&Path) -> Result<()> + Send + 'static,
{
    let partial = server_dir.join(format!(".{name}.importing"));
    let target = server_dir.join(name);
    let work = partial.clone();
    let result = tokio::task::spawn_blocking(move || {
        let _ = std::fs::remove_dir_all(&work);
        fill(&work)?;
        if !is_world(&work) {
            bail!("this doesn't look like a Minecraft world (it has no level.dat)");
        }
        std::fs::rename(&work, &target).context("couldn't move the world into place")
    })
    .await
    .context("the import stopped")?;
    if result.is_err() {
        let _ = tokio::fs::remove_dir_all(&partial).await;
    }
    result
}

/// Copy a singleplayer world in; returns its name on the server.
pub async fn import_save(server_dir: &Path, folder: &str) -> Result<String> {
    check_name(folder)?;
    let source = saves_dir()
        .context("couldn't find Minecraft's saves folder")?
        .join(folder);
    if !is_world(&source) {
        bail!("there's no singleplayer world called {folder}");
    }
    let name = free_name(server_dir, folder, "");
    build_world(server_dir, &name, move |to| copy_dir(&source, to)).await?;
    Ok(name)
}

/// Unpack a world from a `.zip`; returns its name on the server.
pub async fn import_zip(server_dir: &Path, zip_path: &Path) -> Result<String> {
    let stem = zip_path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let name = free_name(server_dir, &stem, "");
    let zip_path = zip_path.to_path_buf();
    build_world(server_dir, &name, move |to| unzip_world(&zip_path, to)).await?;
    Ok(name)
}

fn unzip_world(zip_path: &Path, to: &Path) -> Result<()> {
    let file = File::open(zip_path).context("couldn't open the file")?;
    let mut zip = zip::ZipArchive::new(file).context("this isn't a .zip file")?;
    // The world is the folder holding the shallowest level.dat.
    let root = (0..zip.len())
        .filter_map(|i| zip.by_index(i).ok()?.enclosed_name())
        .filter(|p| p.file_name().is_some_and(|n| n == "level.dat"))
        .min_by_key(|p| p.components().count())
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .context("this .zip has no Minecraft world in it (no level.dat)")?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        // `enclosed_name` refuses paths that would land outside the folder.
        let Some(path) = entry.enclosed_name() else {
            continue;
        };
        let Ok(rel) = path.strip_prefix(&root) else {
            continue;
        };
        if rel.as_os_str().is_empty() || rel.file_name().is_some_and(|n| n == "session.lock") {
            continue;
        }
        let target = to.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&target)?;
        } else {
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = File::create(&target)?;
            std::io::copy(&mut entry, &mut out)?;
        }
    }
    Ok(())
}

// ---- Export --------------------------------------------------------------------

/// Zip a world (with Paper's nether and end folders) into `target_dir`;
/// returns the zip's path. The caller pauses saving if it's being played.
pub async fn export(server_dir: &Path, name: &str, target_dir: &Path) -> Result<PathBuf> {
    check_name(name)?;
    if !is_world(&server_dir.join(name)) {
        bail!("there's no world called {name}");
    }
    let zip_name = free_name(target_dir, name, ".zip");
    let target = target_dir.join(format!("{zip_name}.zip"));
    let server_dir = server_dir.to_path_buf();
    let name = name.to_string();
    let out = target.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<()> {
        std::fs::create_dir_all(out.parent().context("no folder")?)?;
        let file = File::create(&out).context("couldn't create the file")?;
        let mut zip = zip::ZipWriter::new(BufWriter::new(file));
        for folder in folders(&server_dir, &name) {
            let rel = folder.strip_prefix(&server_dir)?;
            crate::backups::add(&mut zip, &server_dir, rel)?;
        }
        zip.finish()?;
        Ok(())
    })
    .await
    .context("the export stopped")?;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&target).await;
    }
    result.map(|()| target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("faber-worlds-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_world(dir: &Path) {
        std::fs::create_dir_all(dir.join("region")).unwrap();
        std::fs::write(dir.join("level.dat"), b"x").unwrap();
        std::fs::write(dir.join("region/r.0.0.mca"), b"chunk").unwrap();
    }

    #[test]
    fn cleans_names() {
        assert_eq!(clean_name("My: World?"), "My World");
        assert_eq!(clean_name("  trailing. "), "trailing");
    }

    #[tokio::test]
    async fn lists_switches_exports_and_imports() {
        let server = temp("server");
        make_world(&server.join("world"));
        make_world(&server.join("world_nether")); // Paper's, part of "world"
        make_world(&server.join("creative"));
        std::fs::write(server.join("server.properties"), "level-name=world\n").unwrap();

        let worlds = list(&server).await.unwrap();
        let names: Vec<&str> = worlds.iter().map(|w| w.name.as_str()).collect();
        assert_eq!(names[0], "world");
        assert!(names.contains(&"creative") && !names.contains(&"world_nether"));

        set_active(&server, "creative").await.unwrap();
        assert_eq!(properties::level_name(&server).await, "creative");

        let out = temp("out");
        let zip = export(&server, "world", &out).await.unwrap();
        assert_eq!(zip.file_name().unwrap(), "world.zip");

        // The zip holds world/ and world_nether/; importing takes world/.
        let imported = import_zip(&server, &zip).await.unwrap();
        assert_eq!(imported, "world (2)");
        assert!(is_world(&server.join("world (2)")));
        assert!(server.join("world (2)/region/r.0.0.mca").is_file());

        delete(&server, "world").await.unwrap();
        assert!(!server.join("world").exists() && !server.join("world_nether").exists());
        assert!(delete(&server, "creative").await.is_err(), "active world");

        std::fs::remove_dir_all(server).ok();
        std::fs::remove_dir_all(out).ok();
    }
}
