//! Mods (Fabric), plugins (Paper) and data packs (Vanilla), found and
//! downloaded through Modrinth (<https://docs.modrinth.com/api/>), the open
//! platform most Minecraft mods and plugins are published on.
//!
//! - **Search** is filtered to what this server can run: its loader, its
//!   Minecraft version and, for mods, ones that work on a server. Plugins
//!   rarely break between nearby versions and their authors often lag
//!   behind, so for them any version of the same line counts (26.1 to 26.3
//!   for a 26.3 server; 1.21 to 1.21.4 for 1.21.4), and results say what they
//!   were made for.
//! - **Installing** picks the newest version of the project for the server
//!   (one made for its exact version first),
//!   checks the download's SHA-1, and installs required dependencies too
//!   (most Fabric mods need Fabric API).
//! - **Installed** add-ons are the files in the server's folder. Modrinth
//!   recognizes them by their SHA-1, which gives their name, icon and whether
//!   there's an update. Disabling renames `x.jar` to `x.jar.disabled`, which
//!   Fabric and Paper both skip.
//! - **Own files** can be added too; they're checked to be the right kind
//!   (a Fabric mod, not a Forge one; a plugin; a data pack, not a resource
//!   pack) before they're copied in.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};

use crate::download::{Checksum, download, http};
use crate::store::{Platform, ServerConfig};
use tokio::sync::OnceCell;

const API: &str = "https://api.modrinth.com/v2";
const DISABLED: &str = ".disabled";
/// Dependencies of dependencies... stop somewhere.
const MAX_DEPENDENCIES: usize = 20;

/// Where a server's add-ons live and which Modrinth projects fit it.
pub struct Kind {
    pub folder: PathBuf,
    /// Modrinth's project type to search, if it has to be narrowed down.
    project_type: Option<&'static str>,
    loaders: &'static [&'static str],
    extension: &'static str,
    /// The server's Minecraft version.
    mc_version: String,
    /// The Minecraft versions an add-on may be made for, newest first.
    game_versions: Vec<String>,
    /// "Fabric mod", "plugin" or "data pack", for messages.
    what: &'static str,
}

pub async fn kind(server_dir: &Path, config: &ServerConfig) -> Kind {
    let mc_version = config.mc_version.clone();
    let exact = vec![mc_version.clone()];
    match config.platform {
        Platform::Fabric => Kind {
            folder: server_dir.join("mods"),
            // Without it, modpacks show up too.
            project_type: Some("mod"),
            loaders: &["fabric"],
            extension: ".jar",
            game_versions: exact,
            mc_version,
            what: "Fabric mod",
        },
        Platform::Paper => Kind {
            folder: server_dir.join("plugins"),
            // Many plugins are filed as "mod" on Modrinth (EssentialsX is):
            // the loaders are what tells them apart.
            project_type: None,
            // Paper runs Spigot and Bukkit plugins too.
            loaders: &["paper", "spigot", "bukkit"],
            extension: ".jar",
            game_versions: release_line(&mc_version).await,
            mc_version,
            what: "plugin",
        },
        Platform::Vanilla => Kind {
            folder: server_dir
                .join(crate::properties::level_name(server_dir).await)
                .join("datapacks"),
            project_type: Some("datapack"),
            loaders: &["datapack"],
            extension: ".zip",
            game_versions: exact,
            mc_version,
            what: "data pack",
        },
    }
}

impl Kind {
    /// The file type add-ons have: "jar" or "zip".
    pub fn extension(&self) -> &'static str {
        self.extension.trim_start_matches('.')
    }
}

/// Every Minecraft release Modrinth knows, newest first. Fetched once.
static RELEASES: OnceCell<Vec<String>> = OnceCell::const_new();

/// `mc_version` and the older releases of the same line, newest first.
/// Just `mc_version` if Modrinth can't be reached.
async fn release_line(mc_version: &str) -> Vec<String> {
    let releases = RELEASES
        .get_or_try_init(|| async {
            #[derive(Deserialize)]
            struct Tag {
                version: String,
                version_type: String,
            }
            let tags: Vec<Tag> = http()
                .get(format!("{API}/tag/game_version"))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            anyhow::Ok(
                tags.into_iter()
                    .filter(|t| t.version_type == "release")
                    .map(|t| t.version)
                    .collect(),
            )
        })
        .await;
    match releases {
        Ok(releases) => same_line(releases, mc_version),
        Err(_) => vec![mc_version.to_string()],
    }
}

/// "1.21" for 1.21.4, "26" for 26.3: versions that plugins carry over between.
fn line_of(version: &str) -> String {
    let parts: Vec<&str> = version.split('.').collect();
    let take = if parts.first() == Some(&"1") { 2 } else { 1 };
    parts[..take.min(parts.len())].join(".")
}

fn same_line(releases: &[String], mc_version: &str) -> Vec<String> {
    let Some(at) = releases.iter().position(|v| v == mc_version) else {
        return vec![mc_version.to_string()]; // a snapshot, say
    };
    let line = line_of(mc_version);
    releases[at..]
        .iter()
        .filter(|v| line_of(v) == line)
        .cloned()
        .collect()
}

// ---- Search ---------------------------------------------------------------

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    #[serde(alias = "project_id")]
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    #[serde(alias = "icon_url")]
    pub icon_url: Option<String>,
    pub author: String,
    pub downloads: u64,
    /// The Minecraft versions it supports (from Modrinth; not sent on).
    #[serde(default, skip_serializing)]
    versions: Vec<String>,
    /// When it isn't made for the server's exact version: the newest one of
    /// the same line it is made for.
    #[serde(default)]
    pub made_for: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub hits: Vec<SearchHit>,
    pub total: u64,
}

/// How results are ordered; Modrinth's `index`.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Sort {
    Downloads,
    Relevance,
    Newest,
    Updated,
}

pub async fn search(kind: &Kind, query: &str, sort: Sort, offset: u32) -> Result<SearchPage> {
    let mut facets: Vec<Vec<String>> = Vec::new();
    if let Some(project_type) = kind.project_type {
        facets.push(vec![format!("project_type:{project_type}")]);
    }
    facets.push(
        kind.loaders
            .iter()
            .map(|l| format!("categories:{l}"))
            .collect(),
    );
    facets.push(
        kind.game_versions
            .iter()
            .map(|v| format!("versions:{v}"))
            .collect(),
    );
    if kind.loaders == ["fabric"] {
        // Client-only mods (minimaps, shaders...) do nothing on a server.
        facets.push(vec![
            "server_side:required".into(),
            "server_side:optional".into(),
        ]);
    }
    let index = match sort {
        Sort::Downloads => "downloads",
        Sort::Relevance => "relevance",
        Sort::Newest => "newest",
        Sort::Updated => "updated",
    };
    #[derive(Deserialize)]
    struct Reply {
        hits: Vec<SearchHit>,
        total_hits: u64,
    }
    let mut reply: Reply = http()
        .get(format!("{API}/search"))
        .query(&[
            ("query", query),
            ("facets", &serde_json::to_string(&facets)?),
            ("index", index),
            ("limit", "20"),
            ("offset", &offset.to_string()),
        ])
        .send()
        .await
        .context("couldn't reach Modrinth")?
        .error_for_status()
        .context("Modrinth couldn't search")?
        .json()
        .await?;
    for hit in &mut reply.hits {
        if !hit.versions.contains(&kind.mc_version) {
            hit.made_for = kind
                .game_versions
                .iter()
                .find(|v| hit.versions.contains(v))
                .cloned();
        }
    }
    Ok(SearchPage {
        hits: reply.hits,
        total: reply.total_hits,
    })
}

// ---- Versions and installing ------------------------------------------------

#[derive(Deserialize, Clone)]
struct Version {
    id: String,
    project_id: String,
    version_number: String,
    #[serde(default)]
    game_versions: Vec<String>,
    files: Vec<VersionFile>,
    #[serde(default)]
    dependencies: Vec<Dependency>,
}

#[derive(Deserialize, Clone)]
struct VersionFile {
    url: String,
    filename: String,
    primary: bool,
    hashes: HashMap<String, String>,
}

#[derive(Deserialize, Clone)]
struct Dependency {
    project_id: Option<String>,
    version_id: Option<String>,
    dependency_type: String,
}

impl Version {
    fn file(&self) -> Option<&VersionFile> {
        self.files
            .iter()
            .find(|f| f.primary)
            .or_else(|| self.files.first())
    }
}

/// The newest version of a project that runs on this server: one made for
/// its exact Minecraft version if there is one, else for the same line.
async fn best_version(kind: &Kind, project: &str) -> Result<Version> {
    let versions: Vec<Version> = http()
        .get(format!("{API}/project/{project}/version"))
        .query(&[
            ("loaders", serde_json::to_string(kind.loaders)?),
            ("game_versions", serde_json::to_string(&kind.game_versions)?),
        ])
        .send()
        .await
        .context("couldn't reach Modrinth")?
        .error_for_status()
        .context("Modrinth doesn't know this project")?
        .json()
        .await?;
    // Modrinth lists the newest first.
    let exact = versions
        .iter()
        .position(|v| v.game_versions.contains(&kind.mc_version))
        .unwrap_or(0);
    versions
        .into_iter()
        .nth(exact)
        .ok_or_else(|| anyhow!("there's no version of it for Minecraft {}", kind.mc_version))
}

async fn version_by_id(id: &str) -> Result<Version> {
    Ok(http()
        .get(format!("{API}/version/{id}"))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?)
}

/// Download one version's file into the add-on folder; returns its name.
async fn install_version(kind: &Kind, version: &Version) -> Result<String> {
    let file = version.file().context("this version has no file")?;
    let name = safe_file_name(&file.filename)?;
    let sha1 = file
        .hashes
        .get("sha1")
        .context("Modrinth sent no checksum")?;
    download(
        &file.url,
        &kind.folder.join(&name),
        &Checksum::Sha1(sha1.clone()),
        |_, _| {},
    )
    .await
    .with_context(|| format!("couldn't download {name}"))?;
    Ok(name)
}

/// Install a project and the dependencies it requires that aren't there
/// yet. Returns the file names that were added.
pub async fn install(kind: &Kind, project: &str) -> Result<Vec<String>> {
    tokio::fs::create_dir_all(&kind.folder)
        .await
        .context("couldn't create the folder")?;
    let installed = identify(&kind.folder).await.unwrap_or_default();
    let mut have: HashSet<String> = installed.values().map(|v| v.project_id.clone()).collect();

    let mut added = Vec::new();
    let mut queue = vec![(project.to_string(), None::<String>)];
    while let Some((project_id, version_id)) = queue.pop() {
        if added.len() > MAX_DEPENDENCIES {
            break;
        }
        let version = match &version_id {
            Some(id) => version_by_id(id).await?,
            None => best_version(kind, &project_id).await?,
        };
        // The first one is what the user asked for; the rest are dependencies,
        // skipped when they're already there.
        if !have.insert(version.project_id.clone()) && !added.is_empty() {
            continue;
        }
        added.push(install_version(kind, &version).await?);
        for dep in version
            .dependencies
            .iter()
            .filter(|d| d.dependency_type == "required")
        {
            if let Some(dep_project) = &dep.project_id
                && !have.contains(dep_project)
            {
                // A pinned version may be for another Minecraft version;
                // prefer the newest one that fits this server.
                queue.push((dep_project.clone(), None));
            } else if dep.project_id.is_none()
                && let Some(id) = &dep.version_id
            {
                queue.push((String::new(), Some(id.clone())));
            }
        }
    }
    Ok(added)
}

/// Modrinth names files; make sure one can't point outside the folder.
fn safe_file_name(name: &str) -> Result<String> {
    let valid = !name.is_empty()
        && !name.contains(['/', '\\', ':'])
        && name != "."
        && name != ".."
        && !name.starts_with('.');
    if !valid {
        bail!("Modrinth sent an unusual file name ({name})");
    }
    Ok(name.to_string())
}

// ---- Installed add-ons ------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    /// The file name without `.disabled`; identifies it.
    pub file: String,
    pub enabled: bool,
    pub size_bytes: u64,
    /// From Modrinth, when it recognizes the file.
    pub project: Option<ProjectInfo>,
    /// A newer version for this server, if there is one.
    pub update: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub icon_url: Option<String>,
    pub version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledView {
    pub items: Vec<Installed>,
    /// Modrinth couldn't be reached: names and updates are missing.
    pub offline: bool,
}

/// The add-on files with their SHA-1, enabled ones and disabled ones.
async fn files(kind: &Kind) -> Result<Vec<(String, bool, u64, String)>> {
    let mut out = Vec::new();
    let Ok(mut entries) = tokio::fs::read_dir(&kind.folder).await else {
        return Ok(out); // no folder yet: nothing installed
    };
    while let Some(entry) = entries.next_entry().await? {
        let name = entry.file_name().to_string_lossy().into_owned();
        let (file, enabled) = match name.strip_suffix(DISABLED) {
            Some(file) => (file.to_string(), false),
            None => (name.clone(), true),
        };
        let meta = entry.metadata().await?;
        if !file.ends_with(kind.extension) || !meta.is_file() {
            continue;
        }
        let bytes = tokio::fs::read(entry.path()).await?;
        out.push((file, enabled, meta.len(), hex::encode(Sha1::digest(&bytes))));
    }
    out.sort_by_key(|(file, ..)| file.to_lowercase());
    Ok(out)
}

/// Which Modrinth version each file is, by SHA-1.
async fn identify(folder: &Path) -> Result<HashMap<String, Version>> {
    let mut hashes = Vec::new();
    let Ok(mut entries) = tokio::fs::read_dir(folder).await else {
        return Ok(HashMap::new());
    };
    while let Some(entry) = entries.next_entry().await? {
        if entry.metadata().await?.is_file() {
            let bytes = tokio::fs::read(entry.path()).await?;
            hashes.push(hex::encode(Sha1::digest(&bytes)));
        }
    }
    lookup(&hashes).await
}

async fn lookup(hashes: &[String]) -> Result<HashMap<String, Version>> {
    if hashes.is_empty() {
        return Ok(HashMap::new());
    }
    Ok(http()
        .post(format!("{API}/version_files"))
        .json(&json!({ "hashes": hashes, "algorithm": "sha1" }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?)
}

pub async fn installed(kind: &Kind) -> Result<InstalledView> {
    let files = files(kind).await?;
    let hashes: Vec<String> = files.iter().map(|(.., h)| h.clone()).collect();

    // Everything from Modrinth is optional: offline, the files still show.
    let online = async {
        let versions = lookup(&hashes).await?;
        let ids: Vec<&str> = versions.values().map(|v| v.project_id.as_str()).collect();
        let projects: Vec<Value> = if ids.is_empty() {
            Vec::new()
        } else {
            http()
                .get(format!("{API}/projects"))
                .query(&[("ids", serde_json::to_string(&ids)?)])
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?
        };
        let updates: HashMap<String, Version> = http()
            .post(format!("{API}/version_files/update"))
            .json(&json!({
                "hashes": hashes,
                "algorithm": "sha1",
                "loaders": kind.loaders,
                "game_versions": kind.game_versions,
            }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        anyhow::Ok((versions, projects, updates))
    }
    .await;
    let offline = online.is_err();
    let (versions, projects, updates) = online.unwrap_or_default();

    let items = files
        .into_iter()
        .map(|(file, enabled, size_bytes, hash)| {
            let version = versions.get(&hash);
            let project = version.and_then(|v| {
                let p = projects.iter().find(|p| p["id"] == v.project_id.as_str())?;
                Some(ProjectInfo {
                    id: v.project_id.clone(),
                    slug: p["slug"].as_str()?.to_string(),
                    title: p["title"].as_str()?.to_string(),
                    icon_url: p["icon_url"].as_str().map(str::to_string),
                    version: v.version_number.clone(),
                })
            });
            let update = match (version, updates.get(&hash)) {
                (Some(now), Some(newest)) if newest.id != now.id => {
                    Some(newest.version_number.clone())
                }
                _ => None,
            };
            Installed {
                file,
                enabled,
                size_bytes,
                project,
                update,
            }
        })
        .collect();
    Ok(InstalledView { items, offline })
}

/// The path of an installed add-on (enabled or not), refusing other files.
fn installed_path(kind: &Kind, file: &str, enabled: bool) -> Result<PathBuf> {
    let file = safe_file_name(file)?;
    if !file.ends_with(kind.extension) {
        bail!("that isn't an add-on file");
    }
    Ok(kind.folder.join(if enabled {
        file
    } else {
        format!("{file}{DISABLED}")
    }))
}

fn current_path(kind: &Kind, file: &str) -> Result<PathBuf> {
    let on = installed_path(kind, file, true)?;
    if on.is_file() {
        return Ok(on);
    }
    let off = installed_path(kind, file, false)?;
    if off.is_file() {
        return Ok(off);
    }
    bail!("{file} isn't installed anymore")
}

pub async fn set_enabled(kind: &Kind, file: &str, enabled: bool) -> Result<()> {
    let from = current_path(kind, file)?;
    let to = installed_path(kind, file, enabled)?;
    if from != to {
        tokio::fs::rename(from, to)
            .await
            .context("couldn't rename the file")?;
    }
    Ok(())
}

pub async fn remove(kind: &Kind, file: &str) -> Result<()> {
    tokio::fs::remove_file(current_path(kind, file)?)
        .await
        .context("couldn't delete the file")
}

/// Replace an add-on with its newest version for this server.
pub async fn update(kind: &Kind, file: &str) -> Result<()> {
    let path = current_path(kind, file)?;
    let enabled = !path.to_string_lossy().ends_with(DISABLED);
    let hash = hex::encode(Sha1::digest(&tokio::fs::read(&path).await?));
    let version = lookup(std::slice::from_ref(&hash))
        .await?
        .remove(&hash)
        .context("Modrinth doesn't recognize this file")?;
    let newest = best_version(kind, &version.project_id).await?;
    if newest.id == version.id {
        return Ok(());
    }
    let name = install_version(kind, &newest).await?;
    if name != file {
        tokio::fs::remove_file(&path).await?;
    }
    if !enabled {
        set_enabled(kind, &name, false).await?;
    }
    Ok(())
}

// ---- Own files -----------------------------------------------------------------

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub added: Vec<String>,
    /// One sentence per file that wasn't added.
    pub problems: Vec<String>,
}

/// Copy add-on files from the computer in, after checking each is the
/// right kind for this server.
pub async fn add_files(kind: &Kind, paths: Vec<PathBuf>) -> Result<Added> {
    tokio::fs::create_dir_all(&kind.folder)
        .await
        .context("couldn't create the folder")?;
    let mut result = Added::default();
    for path in paths {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let checked = add_file(kind, &path, &name).await;
        match checked {
            Ok(()) => result.added.push(name),
            Err(e) => result
                .problems
                .push(format!("{name}: {}", crate::error::describe(&e))),
        }
    }
    Ok(result)
}

async fn add_file(kind: &Kind, path: &Path, name: &str) -> Result<()> {
    let name = safe_file_name(name).map_err(|_| anyhow!("that file name can't be used"))?;
    if !name.to_lowercase().ends_with(kind.extension) {
        bail!("only {} files can be added here", kind.extension);
    }
    if installed_path(kind, &name, true)?.exists() || installed_path(kind, &name, false)?.exists() {
        bail!("a file with this name is already installed");
    }
    let (source, what) = (path.to_path_buf(), kind.what);
    tokio::task::spawn_blocking(move || check_contents(&source, what))
        .await
        .context("the check stopped")??;
    tokio::fs::copy(path, kind.folder.join(&name))
        .await
        .context("couldn't copy it")?;
    Ok(())
}

/// What's inside decides what it is: mods, plugins and packs each carry
/// their own description file.
fn check_contents(path: &Path, what: &str) -> Result<()> {
    let file = std::fs::File::open(path).context("couldn't open it")?;
    let mut zip = zip::ZipArchive::new(file).with_context(|| format!("it isn't a {what}"))?;
    let has = |zip: &mut zip::ZipArchive<std::fs::File>, name: &str| zip.by_name(name).is_ok();
    let fabric = has(&mut zip, "fabric.mod.json");
    let plugin = has(&mut zip, "plugin.yml") || has(&mut zip, "paper-plugin.yml");
    let forge = has(&mut zip, "META-INF/mods.toml") || has(&mut zip, "META-INF/neoforge.mods.toml");
    let quilt = has(&mut zip, "quilt.mod.json");
    let pack = has(&mut zip, "pack.mcmeta");
    let data = zip.file_names().any(|n| n.starts_with("data/"));
    match what {
        "Fabric mod" if fabric => Ok(()),
        "plugin" if plugin => Ok(()),
        "data pack" if pack && data => Ok(()),
        _ => {
            let actually = if forge {
                "a Forge or NeoForge mod"
            } else if quilt {
                "a Quilt mod"
            } else if fabric {
                "a Fabric mod"
            } else if plugin {
                "a plugin (for Paper servers)"
            } else if pack && !data {
                "a resource pack (players install those themselves)"
            } else if pack {
                "a data pack"
            } else {
                "not something Minecraft recognizes"
            };
            bail!("this is {actually}, not a {what}")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_odd_file_names() {
        assert!(safe_file_name("fabric-api-0.110.jar").is_ok());
        assert!(safe_file_name("../evil.jar").is_err());
        assert!(safe_file_name("C:evil.jar").is_err());
        assert!(safe_file_name(".hidden.jar").is_err());
    }

    #[test]
    fn plugins_match_their_release_line() {
        let releases: Vec<String> = [
            "26.4", "26.3", "26.2", "26.1.2", "26.1", "1.21.11", "1.21.10",
        ]
        .map(String::from)
        .to_vec();
        assert_eq!(
            same_line(&releases, "26.3"),
            ["26.3", "26.2", "26.1.2", "26.1"]
        );
        assert_eq!(same_line(&releases, "1.21.11"), ["1.21.11", "1.21.10"]);
        assert_eq!(same_line(&releases, "26.5-snapshot-1"), ["26.5-snapshot-1"]);
    }

    #[test]
    fn checks_what_a_file_is() {
        let make = |name: &str, entries: &[&str]| {
            let path = std::env::temp_dir().join(format!("faber-{}-{name}", std::process::id()));
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            for entry in entries {
                zip.start_file(*entry, zip::write::SimpleFileOptions::default())
                    .unwrap();
            }
            zip.finish().unwrap();
            path
        };
        let fabric = make("fabric.jar", &["fabric.mod.json"]);
        let forge = make("forge.jar", &["META-INF/mods.toml"]);
        let plugin = make("plugin.jar", &["plugin.yml"]);
        let resources = make("pack.zip", &["pack.mcmeta", "assets/x.png"]);
        let datapack = make("data.zip", &["pack.mcmeta", "data/x.json"]);

        assert!(check_contents(&fabric, "Fabric mod").is_ok());
        assert!(check_contents(&plugin, "plugin").is_ok());
        assert!(check_contents(&datapack, "data pack").is_ok());
        let wrong = |p: &Path, what| check_contents(p, what).unwrap_err().to_string();
        assert!(wrong(&forge, "Fabric mod").contains("Forge"));
        assert!(wrong(&fabric, "plugin").contains("a Fabric mod"));
        assert!(wrong(&resources, "data pack").contains("resource pack"));
        for p in [fabric, forge, plugin, resources, datapack] {
            std::fs::remove_file(p).ok();
        }
    }

    /// Talks to Modrinth: `cargo test -- --ignored finds_essentialsx`.
    #[tokio::test]
    #[ignore]
    async fn finds_essentialsx() {
        let kind = Kind {
            folder: PathBuf::new(),
            project_type: None,
            loaders: &["paper", "spigot", "bukkit"],
            extension: ".jar",
            mc_version: "26.3".into(),
            game_versions: release_line("26.3").await,
            what: "plugin",
        };
        let page = search(&kind, "essentials", Sort::Downloads, 0)
            .await
            .unwrap();
        let hit = &page.hits[0];
        println!("{} made for {:?}", hit.title, hit.made_for);
        assert_eq!(hit.slug, "essentialsx");
    }

    /// Talks to Modrinth: `cargo test -- --ignored modrinth_round_trip`.
    #[tokio::test]
    #[ignore]
    async fn modrinth_round_trip() {
        let dir = std::env::temp_dir().join(format!("faber-addons-{}", std::process::id()));
        let kind = Kind {
            folder: dir.clone(),
            project_type: Some("mod"),
            loaders: &["fabric"],
            extension: ".jar",
            mc_version: "1.21.1".into(),
            game_versions: vec!["1.21.1".into()],
            what: "Fabric mod",
        };
        let page = search(&kind, "lithium", Sort::Relevance, 0).await.unwrap();
        assert!(page.hits.iter().any(|h| h.slug == "lithium"));

        // AppleSkin requires Fabric API.
        let added = install(&kind, "appleskin").await.unwrap();
        println!("added {added:?}");
        assert!(added.len() >= 2, "Fabric API should come along");

        let view = installed(&kind).await.unwrap();
        assert!(!view.offline);
        assert!(view.items.iter().all(|i| i.project.is_some()));

        let file = &view.items[0].file;
        set_enabled(&kind, file, false).await.unwrap();
        assert!(dir.join(format!("{file}{DISABLED}")).is_file());
        remove(&kind, file).await.unwrap();
        // Installing again skips what's there.
        let again = install(&kind, "appleskin").await.unwrap();
        assert_eq!(again.len(), 1);
        std::fs::remove_dir_all(dir).ok();
    }
}
