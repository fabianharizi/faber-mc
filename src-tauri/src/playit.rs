//! Runs the bundled playit agent (`playitd`) and reports its tunnels to the UI.
//!
//! playitd is started with `--ipc stdio`: we are its only client and talk to
//! it with one JSON message per line over its stdin/stdout. It stops by
//! itself when its stdin closes, i.e. when we drop our handle or the app exits.
//!
//! Protocol (playit-agent v2.1.x, ipc_version 3), as learned in Spike B:
//! - it sends `{"message_kind":"hello","data":{"protocol":{"ipc_version":3,..}}}`
//! - we send `{"ipc_version":3,"request_id":1,"request":{"type":"subscribe"}}`
//! - it answers with a snapshot, then streams `event`s: `status`, `lifecycle`,
//!   `stats` and `log`. The `lifecycle` event in state `running` carries the
//!   tunnels with their public addresses.
//!
//! Spike scope: uses an existing secret in `<app-data>/tunnel/playit.toml`.
//! The in-app claim flow and creating tunnels come in Step 4.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex, Weak};

use anyhow::{Context, Result, bail};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};

/// What the UI needs to know about the agent, simplified from playit's model.
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayitView {
    /// "stopped", "starting", "running", "waiting_for_secret", "error", ...
    pub phase: String,
    pub account_status: Option<String>,
    pub tunnels: Vec<TunnelView>,
    pub notices: Vec<String>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelView {
    pub id: String,
    /// The address players type into Minecraft, e.g. `name.tun.ply.gg`.
    pub address: String,
    /// The local server it forwards to, e.g. `127.0.0.1:25565`.
    pub destination: String,
    pub disabled: bool,
}

/// Registered with Tauri. `stdin` is `Some` while playitd runs; dropping it
/// closes the pipe, which tells playitd to shut down.
#[derive(Default)]
pub struct PlayitState {
    stdin: tokio::sync::Mutex<Option<Arc<tokio::sync::Mutex<ChildStdin>>>>,
    /// The latest view, so a freshly loaded page can ask for it.
    /// `Arc` = shared ownership: the reader task and commands both hold it.
    view: Arc<Mutex<PlayitView>>,
}

impl PlayitState {
    pub fn current_view(&self) -> PlayitView {
        let view = self.view.lock().unwrap().clone();
        if view.phase.is_empty() {
            PlayitView {
                phase: "stopped".into(),
                ..view
            }
        } else {
            view
        }
    }
}

const EVENT: &str = "playit-update";

/// Store `view` and send it to the UI.
fn publish(app: &AppHandle, shared: &Mutex<PlayitView>, view: PlayitView) {
    *shared.lock().unwrap() = view.clone();
    let _ = app.emit(EVENT, view);
}

/// The sidecar sits next to the app's own executable, in development
/// (`target/debug`) and in installed builds alike. Tauri strips the
/// target-triple suffix when it copies it there.
fn playitd_path() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().context("app executable has no folder")?;
    let path = dir.join(if cfg!(windows) {
        "playitd.exe"
    } else {
        "playitd"
    });
    if !path.is_file() {
        bail!(
            "playitd was not found at {}. Run `pnpm fetch:playit` and rebuild.",
            path.display()
        );
    }
    Ok(path)
}

pub async fn start(app: &AppHandle) -> Result<()> {
    let state = app.state::<PlayitState>();
    let mut stdin_slot = state.stdin.lock().await;
    if stdin_slot.is_some() {
        return Ok(()); // already running
    }

    let secret_path = app
        .path()
        .app_data_dir()?
        .join("tunnel")
        .join("playit.toml");
    if !secret_path.is_file() {
        bail!(
            "playit isn't set up yet: no secret at {}",
            secret_path.display()
        );
    }
    let log_path = app.path().app_log_dir()?.join("playitd.log");

    let mut cmd = Command::new(playitd_path()?);
    cmd.arg("--ipc")
        .arg("stdio")
        .arg("--secret-path")
        .arg(&secret_path)
        .arg("--log-path")
        .arg(&log_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let mut child = cmd.spawn().context("could not start playitd")?;
    let stdin = Arc::new(tokio::sync::Mutex::new(
        child.stdin.take().context("no stdin pipe")?,
    ));
    let stdout = child.stdout.take().context("no stdout pipe")?;
    *stdin_slot = Some(stdin.clone());
    drop(stdin_slot); // release the lock before spawning tasks

    publish(
        app,
        &state.view,
        PlayitView {
            phase: "starting".into(),
            ..Default::default()
        },
    );

    // Reader task: handle every line playitd prints.
    // It only gets a `Weak` reference to stdin: one that doesn't keep the pipe
    // open. Otherwise `stop()` dropping our handle wouldn't close the pipe.
    let stdin = Arc::downgrade(&stdin);
    let view = state.view.clone();
    let app_for_reader = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Err(e) = handle_message(&app_for_reader, &view, &stdin, &msg).await {
                eprintln!("playit: {e:#}");
            }
        }
    });

    // Monitor task: when playitd exits, clear the state and tell the UI.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let status = child.wait().await;
        let state = app.state::<PlayitState>();
        state.stdin.lock().await.take();
        let error = match status {
            Ok(s) if s.success() => None,
            Ok(s) => Some(format!("playitd exited ({s})")),
            Err(e) => Some(format!("playitd failed: {e}")),
        };
        publish(
            &app,
            &state.view,
            PlayitView {
                phase: "stopped".into(),
                error,
                ..Default::default()
            },
        );
    });
    Ok(())
}

async fn handle_message(
    app: &AppHandle,
    view: &Mutex<PlayitView>,
    stdin: &Weak<tokio::sync::Mutex<ChildStdin>>,
    msg: &Value,
) -> Result<()> {
    let data = &msg["data"];
    match msg["message_kind"].as_str() {
        Some("hello") => {
            let version = data["protocol"]["ipc_version"].as_u64().unwrap_or(3);
            let request = json!({
                "ipc_version": version,
                "request_id": 1,
                "request": { "type": "subscribe" }
            });
            // `upgrade()` fails if we're already stopping; then there's nothing to do.
            let Some(stdin) = stdin.upgrade() else {
                return Ok(());
            };
            let mut stdin = stdin.lock().await;
            stdin.write_all(format!("{request}\n").as_bytes()).await?;
            stdin.flush().await?;
        }
        Some("response") => {
            // The subscribe response includes a snapshot of the current state.
            let lifecycle = &data["response"]["data"]["snapshot"]["lifecycle"];
            if lifecycle.is_object() {
                publish(app, view, lifecycle_to_view(lifecycle));
            }
        }
        Some("event") if data["event"]["type"] == "lifecycle" => {
            publish(app, view, lifecycle_to_view(&data["event"]["data"]));
        }
        _ => {} // stats/log/status events aren't needed for the spike
    }
    Ok(())
}

/// Turn playit's `AgentLifecycle` (`{"state": ..., "data": ...}`) into our view.
fn lifecycle_to_view(lifecycle: &Value) -> PlayitView {
    let phase = lifecycle["state"].as_str().unwrap_or("unknown").to_string();
    let data = &lifecycle["data"];
    let str_field = |v: &Value| v.as_str().map(str::to_string);

    match phase.as_str() {
        "running" => PlayitView {
            phase,
            account_status: str_field(&data["account_status"]),
            tunnels: data["tunnels"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| TunnelView {
                    id: t["id"].as_str().unwrap_or_default().into(),
                    address: t["display_address"].as_str().unwrap_or_default().into(),
                    destination: t["destination"].as_str().unwrap_or_default().into(),
                    disabled: t["is_disabled"].as_bool().unwrap_or(false),
                })
                .collect(),
            notices: data["notices"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|n| str_field(&n["message"]))
                .collect(),
            error: None,
        },
        // Error states carry a `ServiceError` with a human-readable message.
        _ => PlayitView {
            error: str_field(&data["message"]),
            phase,
            ..Default::default()
        },
    }
}

/// Stop playitd by closing its stdin (it exits on its own).
pub async fn stop(app: &AppHandle) {
    app.state::<PlayitState>().stdin.lock().await.take();
}
