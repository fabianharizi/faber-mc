//! Past sessions and crash reports: `logs/latest.log`, the older
//! `logs/*.log.gz` (Minecraft gzips each finished session) and
//! `crash-reports/*.txt`.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use anyhow::{Context, Result, bail};
use serde::Serialize;

use crate::log_parser::{self, Diagnosis};

/// Only the end of very long logs is sent to the UI.
const MAX_LINES: usize = 20_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogFile {
    /// Path inside the server folder, like `logs/latest.log`; identifies it.
    pub path: String,
    /// "session" or "crash".
    pub kind: &'static str,
    pub modified_at: u64,
    pub size_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogContent {
    pub lines: Vec<String>,
    /// Lines were left out at the start.
    pub truncated: bool,
    pub diagnosis: Option<Diagnosis>,
}

pub async fn list(server_dir: &Path) -> Result<Vec<LogFile>> {
    let mut files = Vec::new();
    for (folder, kind) in [("logs", "session"), ("crash-reports", "crash")] {
        let Ok(mut entries) = tokio::fs::read_dir(server_dir.join(folder)).await else {
            continue; // not created yet
        };
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name().to_string_lossy().into_owned();
            let wanted = if kind == "crash" {
                name.ends_with(".txt")
            } else {
                name.ends_with(".log") || name.ends_with(".log.gz")
            };
            let meta = entry.metadata().await?;
            if !wanted || !meta.is_file() {
                continue;
            }
            files.push(LogFile {
                path: format!("{folder}/{name}"),
                kind,
                modified_at: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0),
                size_bytes: meta.len(),
            });
        }
    }
    files.sort_by_key(|f| std::cmp::Reverse(f.modified_at));
    Ok(files)
}

/// `logs/<name>` or `crash-reports/<name>`, and nothing else.
fn resolve(server_dir: &Path, path: &str) -> Result<PathBuf> {
    let Some((folder, name)) = path.split_once('/') else {
        bail!("that isn't a log file");
    };
    let valid = matches!(folder, "logs" | "crash-reports")
        && !name.is_empty()
        && !name.contains(['/', '\\'])
        && name != ".."
        && name != ".";
    if !valid {
        bail!("that isn't a log file");
    }
    Ok(server_dir.join(folder).join(name))
}

pub async fn read(server_dir: &Path, path: &str) -> Result<LogContent> {
    let file = resolve(server_dir, path)?;
    let gz = path.ends_with(".gz");
    let text = tauri::async_runtime::spawn_blocking(move || -> Result<String> {
        let bytes = std::fs::read(&file).context("could not read the log")?;
        if !gz {
            return Ok(String::from_utf8_lossy(&bytes).into_owned());
        }
        let mut text = Vec::new();
        flate2::read::GzDecoder::new(bytes.as_slice())
            .read_to_end(&mut text)
            .context("the log file is damaged")?;
        Ok(String::from_utf8_lossy(&text).into_owned())
    })
    .await??;

    let diagnosis = log_parser::diagnose(&text);
    let all: Vec<&str> = text.lines().collect();
    let skip = all.len().saturating_sub(MAX_LINES);
    Ok(LogContent {
        lines: all[skip..].iter().map(|l| l.to_string()).collect(),
        truncated: skip > 0,
        diagnosis,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_opens_log_files() {
        let dir = Path::new("server");
        assert!(resolve(dir, "logs/latest.log").is_ok());
        assert!(resolve(dir, "crash-reports/crash-2026-12-21_14.30.05-server.txt").is_ok());
        assert!(resolve(dir, "logs/../server.properties").is_err());
        assert!(resolve(dir, "world/level.dat").is_err());
        assert!(resolve(dir, "logs/..").is_err());
        assert!(resolve(dir, "latest.log").is_err());
    }
}
