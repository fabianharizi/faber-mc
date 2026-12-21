//! Backups: a zip of a server's world folders, its settings files and its
//! mods or plugins (with their configs), kept in
//! `<app-data>/backups/<server id>/<created ms>-<kind>.zip`. Each zip also
//! holds `faber-backup.json`: the server type, Minecraft version and the
//! mods or plugins it had, so a restore can bring the version back too.
//!
//! A running server keeps writing its world, so before zipping we turn its
//! autosave off and make it save everything (`save-off`, `save-all flush`),
//! wait for "Saved the game", and turn saving back on afterwards.
//!
//! Restoring needs the server stopped. It first backs up the current state
//! ("before restore"), so a restore can always be undone. The server jar
//! isn't in the backup: if the version differs, the next start installs it.

use std::collections::HashSet;
use std::fs::File;
use std::io::{BufReader, BufWriter};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;

use crate::manager::ServerManager;
use crate::store::{Platform, ServerStore, now_millis};

/// Settings files next to the world that are worth keeping.
const FILES: &[&str] = &[
    "server.properties",
    "whitelist.json",
    "ops.json",
    "banned-players.json",
    "banned-ips.json",
    "server-icon.png",
    // Paper and Spigot settings.
    "bukkit.yml",
    "spigot.yml",
    "commands.yml",
    "permissions.yml",
    "help.yml",
];
/// Mods (Fabric), plugins (Paper) and their configs. A restore of a backup
/// with a manifest makes these match the backup exactly.
const ADDON_DIRS: &[&str] = &["mods", "plugins", "config"];
const MANIFEST: &str = "faber-backup.json";
/// How long a running server may take to save before we give up.
const SAVE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Manual,
    BeforeUpdate,
    BeforeRestore,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Manual => "manual",
            Kind::BeforeUpdate => "before-update",
            Kind::BeforeRestore => "before-restore",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    /// The zip's file name; identifies the backup.
    pub file: String,
    pub created_at: u64,
    pub size_bytes: u64,
    /// "manual", "before-update" or "before-restore".
    pub kind: String,
    /// `None` for backups made before Faber saved this.
    pub manifest: Option<Manifest>,
}

/// What the server ran when it was backed up.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub platform: Platform,
    pub mc_version: String,
    /// Like "Paper build 232" or "Fabric Loader 0.20.1".
    pub details: Option<String>,
    /// The mod or plugin files (`.jar`) in `mods/` and `plugins/`.
    pub addons: Vec<String>,
}

/// Servers with a backup or restore in progress: one at a time each.
#[derive(Default)]
pub struct BackupState {
    busy: Mutex<HashSet<String>>,
}

/// Marks a server busy until dropped.
struct Busy<'a> {
    state: &'a BackupState,
    id: String,
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.state.busy.lock().unwrap().remove(&self.id);
    }
}

fn busy<'a>(state: &'a BackupState, id: &str) -> Result<Busy<'a>> {
    if !state.busy.lock().unwrap().insert(id.to_string()) {
        bail!("a backup or restore of this server is already running");
    }
    Ok(Busy {
        state,
        id: id.to_string(),
    })
}

/// A backup or restore of this server is running (it mustn't start then).
pub fn is_busy(app: &AppHandle, id: &str) -> bool {
    app.state::<BackupState>().busy.lock().unwrap().contains(id)
}

pub fn folder(app: &AppHandle, id: &str) -> Result<PathBuf> {
    // Server ids are UUIDs; `server_dir` checks that.
    app.state::<ServerStore>().server_dir(id)?;
    Ok(app.path().app_data_dir()?.join("backups").join(id))
}

pub async fn list(app: &AppHandle, id: &str) -> Result<Vec<BackupInfo>> {
    let dir = folder(app, id)?;
    let mut entries = match tokio::fs::read_dir(&dir).await {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).context("could not read the backups folder"),
    };
    let mut backups = Vec::new();
    while let Some(entry) = entries.next_entry().await? {
        let file = entry.file_name().to_string_lossy().into_owned();
        let Some((created_at, kind)) = parse_name(&file) else {
            continue; // not ours, or still being written (`.partial`)
        };
        backups.push(BackupInfo {
            size_bytes: entry.metadata().await?.len(),
            file,
            created_at,
            kind,
            manifest: None,
        });
    }
    backups.sort_by_key(|b| std::cmp::Reverse(b.created_at));
    // Reading a zip's file list is quick: it's at the end of the file.
    let paths: Vec<PathBuf> = backups.iter().map(|b| dir.join(&b.file)).collect();
    let manifests = tauri::async_runtime::spawn_blocking(move || {
        paths
            .iter()
            .map(|p| read_manifest(p).ok().flatten())
            .collect::<Vec<_>>()
    })
    .await?;
    for (backup, manifest) in backups.iter_mut().zip(manifests) {
        backup.manifest = manifest;
    }
    Ok(backups)
}

/// `1798036205000-manual.zip` → (1798036205000, "manual").
fn parse_name(file: &str) -> Option<(u64, String)> {
    let stem = file.strip_suffix(".zip")?;
    let (ms, kind) = stem.split_once('-')?;
    Some((ms.parse().ok()?, kind.to_string()))
}

/// The path of an existing backup, refusing names that aren't ours.
fn backup_path(app: &AppHandle, id: &str, file: &str) -> Result<PathBuf> {
    if parse_name(file).is_none() || file.contains(['/', '\\']) {
        bail!("that isn't a backup");
    }
    let path = folder(app, id)?.join(file);
    if !path.is_file() {
        bail!("that backup doesn't exist anymore");
    }
    Ok(path)
}

pub async fn create(app: &AppHandle, id: &str, kind: Kind) -> Result<BackupInfo> {
    let state = app.state::<BackupState>();
    let _busy = busy(&state, id)?;
    create_unlocked(app, id, kind).await
}

async fn create_unlocked(app: &AppHandle, id: &str, kind: Kind) -> Result<BackupInfo> {
    let server_dir = app.state::<ServerStore>().server_dir(id)?;
    let backup_dir = folder(app, id)?;
    tokio::fs::create_dir_all(&backup_dir)
        .await
        .context("could not create the backups folder")?;

    let created_at = now_millis();
    let file = format!("{created_at}-{}.zip", kind.as_str());
    let partial = backup_dir.join(format!("{file}.partial"));
    let roots = backup_roots(&server_dir).await;
    let config = app.state::<ServerStore>().get(id).await?;
    let manifest = Manifest {
        platform: config.platform,
        mc_version: config.mc_version.clone(),
        details: config.installed().and_then(|i| i.details.clone()),
        addons: addons(&server_dir).await,
    };

    let manager = app.state::<ServerManager>();
    let running = manager.is_running(id).await;
    if running {
        pause_saving(app, &manager, id).await?;
    }
    let zipped = {
        let (server_dir, partial, roots) = (server_dir.clone(), partial.clone(), roots.clone());
        let manifest = serde_json::to_string_pretty(&manifest)?;
        tauri::async_runtime::spawn_blocking(move || {
            zip_server(&server_dir, &roots, &manifest, &partial)
        })
        .await
        .map_err(|e| anyhow!("the backup stopped: {e}"))
        .and_then(|r| r)
    };
    if running && let Err(e) = manager.send_command(app, id, "save-on").await {
        eprintln!("could not turn saving back on for {id}: {e:#}");
    }
    if let Err(e) = zipped {
        let _ = tokio::fs::remove_file(&partial).await;
        return Err(e);
    }
    let path = backup_dir.join(&file);
    tokio::fs::rename(&partial, &path).await?;
    Ok(BackupInfo {
        size_bytes: tokio::fs::metadata(&path).await?.len(),
        file,
        created_at,
        kind: kind.as_str().into(),
        manifest: Some(manifest),
    })
}

/// The `.jar` files in `mods/` and `plugins/`, sorted.
async fn addons(server_dir: &Path) -> Vec<String> {
    let mut names = Vec::new();
    for dir in ["mods", "plugins"] {
        let Ok(mut entries) = tokio::fs::read_dir(server_dir.join(dir)).await else {
            continue;
        };
        while let Ok(Some(entry)) = entries.next_entry().await {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".jar") {
                names.push(name);
            }
        }
    }
    names.sort_by_key(|n| n.to_lowercase());
    names
}

fn read_manifest(zip_path: &Path) -> Result<Option<Manifest>> {
    let mut archive = zip::ZipArchive::new(BufReader::new(File::open(zip_path)?))?;
    let Ok(entry) = archive.by_name(MANIFEST) else {
        return Ok(None);
    };
    Ok(Some(serde_json::from_reader(entry)?))
}

/// Make a running server write everything to disk, then stop it writing.
async fn pause_saving(app: &AppHandle, manager: &ServerManager, id: &str) -> Result<()> {
    let mut lines = manager.watch_lines();
    manager.send_command(app, id, "save-off").await?;
    manager.send_command(app, id, "save-all flush").await?;
    let saved = tokio::time::timeout(SAVE_TIMEOUT, async {
        loop {
            match lines.recv().await {
                Ok((from, line)) if from == id && line.contains("Saved the game") => return true,
                Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return false,
            }
        }
    })
    .await;
    if saved != Ok(true) {
        let _ = manager.send_command(app, id, "save-on").await;
        bail!("the server didn't finish saving, so no backup was made");
    }
    Ok(())
}

/// What goes in a backup: the world folders (from `level-name`, plus the
/// separate nether and end folders Paper uses) and the settings files.
async fn backup_roots(server_dir: &Path) -> Vec<String> {
    let props = crate::properties::read(&server_dir.join("server.properties"))
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    let level = props
        .iter()
        .find(|p| p.key == "level-name")
        .map(|p| p.value.trim().to_string())
        .filter(|v| !v.is_empty() && !v.contains(['/', '\\']) && v != "..")
        .unwrap_or_else(|| "world".into());
    let mut roots: Vec<String> = [
        level.clone(),
        format!("{level}_nether"),
        format!("{level}_the_end"),
    ]
    .into_iter()
    .chain(ADDON_DIRS.iter().map(|d| d.to_string()))
    .chain(FILES.iter().map(|f| f.to_string()))
    .collect();
    roots.retain(|r| server_dir.join(r).exists());
    roots
}

fn zip_server(server_dir: &Path, roots: &[String], manifest: &str, target: &Path) -> Result<()> {
    if !roots.iter().any(|r| server_dir.join(r).is_dir()) {
        bail!("there's no world to back up yet. Start the server once first");
    }
    let file = File::create(target).context("could not create the backup file")?;
    let mut zip = zip::ZipWriter::new(BufWriter::new(file));
    zip.start_file(MANIFEST, SimpleFileOptions::default())?;
    std::io::Write::write_all(&mut zip, manifest.as_bytes())?;
    for root in roots {
        add(&mut zip, server_dir, Path::new(root))?;
    }
    zip.finish()?;
    Ok(())
}

fn add(zip: &mut zip::ZipWriter<BufWriter<File>>, base: &Path, rel: &Path) -> Result<()> {
    let path = base.join(rel);
    // Zip paths always use `/`.
    let name = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/");
    if path.is_dir() {
        zip.add_directory(format!("{name}/"), SimpleFileOptions::default())?;
        for entry in std::fs::read_dir(&path)? {
            let entry = entry?;
            // Locked by the running server, and useless in a backup.
            if entry.file_name() == "session.lock" {
                continue;
            }
            add(zip, base, &rel.join(entry.file_name()))?;
        }
    } else {
        let size = path.metadata()?.len();
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(size >= u32::MAX as u64);
        zip.start_file(name, options)?;
        let mut source = BufReader::new(
            File::open(&path).with_context(|| format!("could not read {}", path.display()))?,
        );
        std::io::copy(&mut source, zip)?;
    }
    Ok(())
}

pub async fn delete(app: &AppHandle, id: &str, file: &str) -> Result<()> {
    let path = backup_path(app, id, file)?;
    tokio::fs::remove_file(path)
        .await
        .context("could not delete the backup")
}

/// Put a backup's worlds and settings back. The server must be stopped.
/// The current state is backed up first.
/// When the backup had another Minecraft version, the server switches back
/// to it.
pub async fn restore(app: &AppHandle, id: &str, file: &str) -> Result<()> {
    let state = app.state::<BackupState>();
    let _busy = busy(&state, id)?;
    let path = backup_path(app, id, file)?;
    let server_dir = app.state::<ServerStore>().server_dir(id)?;

    // Undo button: only when there's something to keep.
    if backup_roots(&server_dir)
        .await
        .iter()
        .any(|r| server_dir.join(r).is_dir())
    {
        create_unlocked(app, id, Kind::BeforeRestore).await?;
    }

    let manifest = read_manifest(&path).context("the backup file is damaged")?;
    let dir = server_dir.clone();
    let has_manifest = manifest.is_some();
    tauri::async_runtime::spawn_blocking(move || {
        let server_dir = dir;
        let mut archive = zip::ZipArchive::new(BufReader::new(File::open(&path)?))
            .context("the backup file is damaged")?;
        // Replace each world folder in the backup completely, so chunks
        // generated after the backup don't stay behind.
        let top: HashSet<String> = archive
            .file_names()
            .filter_map(|n| n.split('/').next())
            .map(str::to_string)
            .collect();
        // Mods and plugins added since the backup go too (only for backups
        // that list what they had; older ones didn't include these folders).
        let mut replace: Vec<&str> = top.iter().map(String::as_str).collect();
        if has_manifest {
            replace.extend(ADDON_DIRS);
        }
        for name in replace {
            let target = server_dir.join(name);
            if target.is_dir() {
                std::fs::remove_dir_all(&target)
                    .with_context(|| format!("could not remove the current {name}"))?;
            }
        }
        archive
            .extract(&server_dir)
            .context("could not unpack the backup")?;
        let _ = std::fs::remove_file(server_dir.join(MANIFEST));
        anyhow::Ok(())
    })
    .await
    .map_err(|e| anyhow!("the restore stopped: {e}"))??;

    // Back to the version the backup was made with: the next start installs
    // it (the world may not load in an older version otherwise).
    if let Some(manifest) = manifest {
        let store = app.state::<ServerStore>();
        if store.get(id).await?.mc_version != manifest.mc_version {
            store.set_version(id, &manifest.mc_version).await?;
        }
    }
    Ok(())
}

/// Remove all of a server's backups (when the server is deleted).
pub async fn delete_all(app: &AppHandle, id: &str) -> Result<()> {
    match tokio::fs::remove_dir_all(folder(app, id)?).await {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e).context("could not delete the backups"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_backup_names() {
        assert_eq!(
            parse_name("1798036205000-manual.zip"),
            Some((1_798_036_205_000, "manual".into()))
        );
        assert_eq!(
            parse_name("1798036205000-before-update.zip"),
            Some((1_798_036_205_000, "before-update".into()))
        );
        assert_eq!(parse_name("1798036205000-manual.zip.partial"), None);
        assert_eq!(parse_name("notes.txt"), None);
    }

    #[test]
    fn zips_worlds_and_settings() {
        let dir = std::env::temp_dir().join(format!("faber-backup-test-{}", now_millis()));
        std::fs::create_dir_all(dir.join("world/region")).unwrap();
        std::fs::write(dir.join("world/level.dat"), b"level").unwrap();
        std::fs::write(dir.join("world/session.lock"), b"lock").unwrap();
        std::fs::write(dir.join("world/region/r.0.0.mca"), b"chunks").unwrap();
        std::fs::write(dir.join("server.properties"), b"motd=hi").unwrap();
        let target = dir.join("backup.zip");
        let roots = vec!["world".to_string(), "server.properties".to_string()];
        zip_server(&dir, &roots, "{}", &target).unwrap();

        let archive = zip::ZipArchive::new(File::open(&target).unwrap()).unwrap();
        let mut names: Vec<&str> = archive.file_names().collect();
        names.sort();
        assert_eq!(
            names,
            [
                "faber-backup.json",
                "server.properties",
                "world/",
                "world/level.dat",
                "world/region/",
                "world/region/r.0.0.mca"
            ]
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
