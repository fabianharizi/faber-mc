//! Server configurations on disk.
//!
//! Layout: `<app-data>/servers/<id>/server.json`, plus the actual server
//! files (jar, world, ...) in the same folder once a server is installed
//! (Step 2). The folder *is* the server: deleting it deletes the server.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::error::UserError;

pub const CONFIG_FILE: &str = "server.json";
/// Minecraft's default port; new servers get the first free one from here.
const FIRST_PORT: u16 = 25565;
const MAX_NAME_LEN: usize = 48;
const MIN_MEMORY_MB: u32 = 512;
/// 1 TB: anything above is a typo.
const MAX_MEMORY_MB: u32 = 1024 * 1024;
const MAX_JVM_ARGS_LEN: usize = 2000;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Vanilla,
    Paper,
    Fabric,
}

/// How friends reach the server, picked when it's created. The tunnel and
/// UPnP themselves come in Step 4; for now this records the choice.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Sharing {
    Playit,
    PortForward,
    Lan,
}

/// What we store in `server.json`. `camelCase` so the JSON matches the
/// TypeScript types in `src/api/servers.ts`.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub id: String,
    pub name: String,
    pub platform: Platform,
    pub mc_version: String,
    pub memory_mb: u32,
    pub port: u16,
    /// Milliseconds since 1970-01-01 (what JavaScript's `Date` uses).
    pub created_at: u64,
    /// What's installed in the folder, if anything. `#[serde(default)]`:
    /// servers created before this field existed load with `None`.
    #[serde(default)]
    pub install: Option<InstallInfo>,
    /// The user agreed to Mojang's EULA for this server, in the app.
    #[serde(default)]
    pub eula_accepted: bool,
    /// Extra JVM arguments chosen by the user. `None` = the defaults (Paper's
    /// recommended flags for Paper, nothing for the others).
    #[serde(default)]
    pub jvm_args: Option<String>,
    /// Pixel-art banner shown behind the server's name (see `BANNERS`).
    #[serde(default = "default_art")]
    pub banner: String,
    /// Small square icon (see `ICONS`).
    #[serde(default = "default_art")]
    pub icon: String,
    /// When it was last started (ms since 1970), for "last played".
    #[serde(default)]
    pub last_started_at: Option<u64>,
    /// `None` for servers made before the create wizard asked.
    #[serde(default)]
    pub sharing: Option<Sharing>,
    /// The playit.gg address, remembered so it shows while the server (and
    /// with it the tunnel agent) is stopped.
    #[serde(default)]
    pub playit_address: Option<String>,
    /// This server's tunnel on the linked playit.gg account. Tunnels are
    /// matched by this ID, never by port.
    #[serde(default)]
    pub playit_tunnel_id: Option<String>,
    /// Console commands to run once the server is up for the first time
    /// (like making its owner an operator). Cleared after they ran.
    #[serde(default)]
    pub first_start_commands: Vec<String>,
    /// Start the server again by itself after a crash.
    #[serde(default)]
    pub auto_restart: bool,
    /// Start the server when Faber opens (with "Start at login", when the
    /// computer starts).
    #[serde(default)]
    pub start_with_app: bool,
    /// Security notices the user closed ("whitelist", "cracked").
    #[serde(default)]
    pub dismissed_notices: Vec<String>,
}

/// Banner and icon names the UI has pictures for.
pub const BANNERS: &[&str] = &["grass", "snow", "desert", "purple", "night"];
/// "custom" = the user's own picture, in the folder as `server-icon.png`.
pub const ICONS: &[&str] = &["grass", "stone", "gem", "copper", "island", "custom"];

fn default_art() -> String {
    "grass".into()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstallInfo {
    pub mc_version: String,
    /// The Java version it runs on (e.g. 21).
    pub java_major: u32,
    /// The jar to run, in the server folder.
    #[serde(default = "default_jar")]
    pub jar: String,
    /// Shown in the UI, like "Paper build 232" or "Fabric Loader 0.20.1".
    #[serde(default)]
    pub details: Option<String>,
    /// Not a stable build (Paper right after a new Minecraft release).
    #[serde(default)]
    pub experimental: bool,
    /// JVM flags the platform recommends (Paper), used unless the user
    /// sets their own.
    #[serde(default)]
    pub recommended_jvm_args: Vec<String>,
}

fn default_jar() -> String {
    "server.jar".into()
}

impl InstallInfo {
    pub fn new(mc_version: &str, java_major: u32, jar: &str) -> Self {
        InstallInfo {
            mc_version: mc_version.into(),
            java_major,
            jar: jar.into(),
            details: None,
            experimental: false,
            recommended_jvm_args: Vec::new(),
        }
    }
}

impl ServerConfig {
    /// Installed, and for the version the server is set to.
    pub fn installed(&self) -> Option<&InstallInfo> {
        self.install
            .as_ref()
            .filter(|i| i.mc_version == self.mc_version)
    }
}

/// What the "create server" form sends.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewServer {
    pub name: String,
    pub platform: Platform,
    pub mc_version: String,
    pub memory_mb: u32,
    #[serde(default)]
    pub banner: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub sharing: Option<Sharing>,
}

pub struct ServerStore {
    root: PathBuf,
    /// Serializes changes (create/rename/delete), so two quick clicks can't
    /// e.g. hand out the same port twice. Reads don't need it.
    write_lock: Mutex<()>,
}

impl ServerStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            write_lock: Mutex::new(()),
        }
    }

    /// The folder of server `id`. Ids come from the UI, so we only accept the
    /// UUID format we generate; anything else (like `../../Windows`) is
    /// rejected before it can touch the file system.
    fn dir(&self, id: &str) -> Result<PathBuf> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(UserError::NotFound(format!("no server with id {id}")).into());
        }
        Ok(self.root.join(id))
    }

    pub async fn list(&self) -> Result<Vec<ServerConfig>> {
        let mut servers = Vec::new();
        let mut entries = match tokio::fs::read_dir(&self.root).await {
            Ok(entries) => entries,
            // No folder yet = no servers yet.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(servers),
            Err(e) => return Err(e).context("could not read the servers folder"),
        };
        while let Some(entry) = entries.next_entry().await? {
            let path = entry.path().join(CONFIG_FILE);
            match read_config(&path).await {
                Ok(config) => servers.push(config),
                // One broken folder shouldn't hide all other servers.
                Err(e) => log::warn!("skipping {}: {e:#}", path.display()),
            }
        }
        servers.sort_by_key(|s| s.created_at);
        Ok(servers)
    }

    pub async fn get(&self, id: &str) -> Result<ServerConfig> {
        let path = self.dir(id)?.join(CONFIG_FILE);
        if !path.is_file() {
            return Err(UserError::NotFound(format!("no server with id {id}")).into());
        }
        read_config(&path).await
    }

    pub async fn create(&self, new: NewServer) -> Result<ServerConfig> {
        let name = validate_name(&new.name)?;
        validate_memory(new.memory_mb)?;
        let banner = pick_art(new.banner, BANNERS, "banner")?;
        let icon = pick_art(new.icon, ICONS, "icon")?;
        if new.mc_version.trim().is_empty() {
            return Err(UserError::Invalid("pick a Minecraft version".into()).into());
        }

        // `_guard` holds the lock until the end of this function.
        let _guard = self.write_lock.lock().await;
        let existing = self.list().await?;
        let config = ServerConfig {
            id: uuid::Uuid::new_v4().to_string(),
            name,
            platform: new.platform,
            mc_version: new.mc_version.trim().to_string(),
            memory_mb: new.memory_mb,
            port: next_free_port(&existing),
            created_at: now_millis(),
            install: None,
            eula_accepted: false,
            jvm_args: None,
            banner,
            icon,
            last_started_at: None,
            sharing: new.sharing,
            playit_address: None,
            playit_tunnel_id: None,
            dismissed_notices: Vec::new(),
            auto_restart: false,
            start_with_app: false,
            first_start_commands: Vec::new(),
        };
        let dir = self.dir(&config.id)?;
        tokio::fs::create_dir_all(&dir)
            .await
            .with_context(|| format!("could not create {}", dir.display()))?;
        write_config(&dir, &config).await?;
        Ok(config)
    }

    pub async fn rename(&self, id: &str, name: &str) -> Result<ServerConfig> {
        let name = validate_name(name)?;
        self.update(id, |config| config.name = name).await
    }

    /// Memory and JVM arguments. An empty `jvm_args` means "use the defaults".
    pub async fn set_launch_settings(
        &self,
        id: &str,
        memory_mb: u32,
        jvm_args: Option<String>,
    ) -> Result<ServerConfig> {
        validate_memory(memory_mb)?;
        let jvm_args = validate_jvm_args(jvm_args)?;
        self.update(id, |c| {
            c.memory_mb = memory_mb;
            c.jvm_args = jvm_args;
        })
        .await
    }

    /// Switch to another Minecraft version. The next start installs it.
    pub async fn set_version(&self, id: &str, version: &str) -> Result<ServerConfig> {
        let version = version.trim().to_string();
        if version.is_empty() {
            return Err(UserError::Invalid("pick a Minecraft version".into()).into());
        }
        self.update(id, |c| c.mc_version = version).await
    }

    /// Load a server's config, let `change` modify it, and save it.
    /// `impl FnOnce(&mut ServerConfig)` = any closure that gets temporary
    /// write access to the config and is called once.
    pub async fn update(
        &self,
        id: &str,
        change: impl FnOnce(&mut ServerConfig),
    ) -> Result<ServerConfig> {
        let _guard = self.write_lock.lock().await;
        let mut config = self.get(id).await?;
        change(&mut config);
        write_config(&self.dir(id)?, &config).await?;
        Ok(config)
    }

    /// Deletes the server folder, including its world. The UI asks first.
    pub async fn delete(&self, id: &str) -> Result<()> {
        let _guard = self.write_lock.lock().await;
        let dir = self.dir(id)?;
        if !dir.join(CONFIG_FILE).is_file() {
            return Err(UserError::NotFound(format!("no server with id {id}")).into());
        }
        tokio::fs::remove_dir_all(&dir)
            .await
            .with_context(|| format!("could not delete {}", dir.display()))
    }

    pub fn server_dir(&self, id: &str) -> Result<PathBuf> {
        self.dir(id)
    }
}

fn validate_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(UserError::Invalid("the server needs a name".into()).into());
    }
    if name.chars().count() > MAX_NAME_LEN {
        return Err(UserError::Invalid(format!(
            "the name can be at most {MAX_NAME_LEN} characters"
        ))
        .into());
    }
    Ok(name.to_string())
}

/// One of `allowed`, or the default if none was chosen.
fn pick_art(chosen: Option<String>, allowed: &[&str], what: &str) -> Result<String> {
    match chosen {
        None => Ok(default_art()),
        Some(name) if allowed.contains(&name.as_str()) => Ok(name),
        Some(name) => Err(UserError::Invalid(format!("unknown {what} “{name}”")).into()),
    }
}

fn validate_memory(memory_mb: u32) -> Result<()> {
    if !(MIN_MEMORY_MB..=MAX_MEMORY_MB).contains(&memory_mb) {
        return Err(UserError::Invalid(format!(
            "a server needs at least {MIN_MEMORY_MB} MB of memory"
        ))
        .into());
    }
    Ok(())
}

/// Trims, turns empty into `None`, and rejects arguments the app sets itself.
fn validate_jvm_args(args: Option<String>) -> Result<Option<String>> {
    let Some(args) = args.map(|a| a.trim().to_string()).filter(|a| !a.is_empty()) else {
        return Ok(None);
    };
    if args.len() > MAX_JVM_ARGS_LEN {
        return Err(UserError::Invalid("the JVM arguments are too long".into()).into());
    }
    for arg in args.split_whitespace() {
        if arg.starts_with("-Xmx") || arg.starts_with("-Xms") {
            return Err(UserError::Invalid(
                "set the memory with the slider instead of -Xmx/-Xms".into(),
            )
            .into());
        }
        if arg == "-jar" || arg == "nogui" {
            return Err(UserError::Invalid(format!("the app adds {arg} itself")).into());
        }
    }
    Ok(Some(args))
}

/// The lowest port from 25565 up that no other server uses. (Whether some
/// other program uses it is checked when the server starts, in Step 2.)
fn next_free_port(existing: &[ServerConfig]) -> u16 {
    let used: HashSet<u16> = existing.iter().map(|s| s.port).collect();
    (FIRST_PORT..=u16::MAX)
        .find(|p| !used.contains(p))
        .unwrap_or(FIRST_PORT)
}

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

async fn read_config(path: &Path) -> Result<ServerConfig> {
    let text = tokio::fs::read_to_string(path)
        .await
        .with_context(|| format!("could not read {}", path.display()))?;
    serde_json::from_str(&text).with_context(|| format!("{} is not valid", path.display()))
}

/// Write `server.json` safely: write a temporary file first, then rename it
/// over the old one. A crash mid-write leaves the old file intact instead of
/// a half-written one.
async fn write_config(dir: &Path, config: &ServerConfig) -> Result<()> {
    let tmp = dir.join(format!("{CONFIG_FILE}.tmp"));
    let json = serde_json::to_string_pretty(config)?;
    tokio::fs::write(&tmp, json).await?;
    tokio::fs::rename(&tmp, dir.join(CONFIG_FILE))
        .await
        .context("could not save the server settings")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh, empty folder for each test.
    fn temp_store(name: &str) -> ServerStore {
        let root = std::env::temp_dir().join(format!("mcsg-test-{name}-{}", uuid::Uuid::new_v4()));
        ServerStore::new(root)
    }

    fn new_server(name: &str) -> NewServer {
        NewServer {
            name: name.into(),
            platform: Platform::Vanilla,
            mc_version: "1.21.4".into(),
            memory_mb: 2048,
            banner: None,
            icon: None,
            sharing: None,
        }
    }

    #[tokio::test]
    async fn create_list_rename_delete() {
        let store = temp_store("crud");
        assert!(store.list().await.unwrap().is_empty());

        let a = store.create(new_server("  Survival  ")).await.unwrap();
        let b = store.create(new_server("Creative")).await.unwrap();
        assert_eq!(a.name, "Survival", "names are trimmed");
        assert_eq!((a.port, b.port), (25565, 25566), "ports don't collide");

        let renamed = store.rename(&a.id, "Survival 2").await.unwrap();
        assert_eq!(renamed.name, "Survival 2");
        assert_eq!(store.get(&a.id).await.unwrap().name, "Survival 2");

        store.delete(&a.id).await.unwrap();
        let left = store.list().await.unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].id, b.id);

        // A deleted server's port is handed out again.
        let c = store.create(new_server("Third")).await.unwrap();
        assert_eq!(c.port, 25565);

        let _ = std::fs::remove_dir_all(&store.root);
    }

    #[tokio::test]
    async fn rejects_bad_input() {
        let store = temp_store("invalid");
        let err = store.create(new_server("   ")).await.unwrap_err();
        assert!(matches!(err.downcast_ref(), Some(UserError::Invalid(_))));

        let err = store.get("../../etc").await.unwrap_err();
        assert!(matches!(err.downcast_ref(), Some(UserError::NotFound(_))));

        let mut low_memory = new_server("x");
        low_memory.memory_mb = 100;
        assert!(store.create(low_memory).await.is_err());
    }

    #[test]
    fn validates_jvm_args() {
        assert_eq!(validate_jvm_args(None).unwrap(), None);
        assert_eq!(validate_jvm_args(Some("   ".into())).unwrap(), None);
        assert_eq!(
            validate_jvm_args(Some(" -XX:+UseG1GC ".into())).unwrap(),
            Some("-XX:+UseG1GC".into())
        );
        assert!(validate_jvm_args(Some("-Xmx8G".into())).is_err());
        assert!(validate_jvm_args(Some("-jar other.jar".into())).is_err());
    }
}
