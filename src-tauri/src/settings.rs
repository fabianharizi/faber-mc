//! App-wide settings, stored in `<app data>/settings.json`.
//!
//! Only settings the Rust side needs live here (the theme stays in the
//! frontend's localStorage). Kept in memory behind a std `Mutex`, because the
//! window-close handler reads it synchronously.

use std::path::PathBuf;
use std::sync::Mutex;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    /// Closing the window hides it to the tray (servers keep running)
    /// instead of quitting.
    pub close_to_tray: bool,
    /// The "still running in the tray" notification was shown once already.
    pub tray_notice_shown: bool,
    /// What the create wizard starts its memory slider at.
    pub default_memory_mb: u32,
    /// Back up a server's world before switching its Minecraft version.
    pub backup_before_update: bool,
    /// Install app updates by itself when Faber opens.
    pub auto_update: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings {
            close_to_tray: true,
            tray_notice_shown: false,
            default_memory_mb: 4096,
            backup_before_update: true,
            auto_update: true,
        }
    }
}

pub struct SettingsStore {
    path: PathBuf,
    current: Mutex<AppSettings>,
}

impl SettingsStore {
    /// Load from disk; a missing or broken file gives the defaults.
    pub fn load(path: PathBuf) -> Self {
        let current = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        SettingsStore {
            path,
            current: Mutex::new(current),
        }
    }

    pub fn get(&self) -> AppSettings {
        self.current.lock().unwrap().clone()
    }

    /// Marks the tray notice as shown. Returns the settings to save if this is
    /// the first time, `None` if it was shown before.
    pub fn first_tray_notice(&self) -> Option<AppSettings> {
        let mut current = self.current.lock().unwrap();
        if current.tray_notice_shown {
            return None;
        }
        current.tray_notice_shown = true;
        Some(current.clone())
    }

    pub async fn set(&self, settings: AppSettings) -> Result<()> {
        let text = serde_json::to_string_pretty(&settings)?;
        if let Some(dir) = self.path.parent() {
            tokio::fs::create_dir_all(dir).await?;
        }
        // Write a temporary file and rename it, so a crash can't leave half a file.
        let tmp = self.path.with_extension("json.tmp");
        tokio::fs::write(&tmp, text)
            .await
            .context("could not save settings")?;
        tokio::fs::rename(&tmp, &self.path)
            .await
            .context("could not save settings")?;
        *self.current.lock().unwrap() = settings;
        Ok(())
    }
}
