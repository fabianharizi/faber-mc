//! Running a Minecraft server as a child process.
//!
//! The server's console is just stdin/stdout: we write commands to stdin and
//! forward every stdout/stderr line to the UI as a `server-log` event.
//!
//! Spike scope: one server at a time. Step 2 turns this into a manager for
//! many servers, plus orphan protection if the app itself crashes.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{Mutex, oneshot};

/// How long `stop` waits for the server to save and exit before killing it.
const STOP_TIMEOUT: Duration = Duration::from_secs(30);

pub struct RunningServer {
    stdin: ChildStdin,
    /// Sending on this tells the monitor task to kill the process.
    kill: Option<oneshot::Sender<()>>,
}

/// Shared state registered with Tauri (`app.manage(...)`), so every command
/// can reach it. `Mutex` makes access from several tasks safe; `Option` is
/// `None` while no server runs.
#[derive(Default)]
pub struct ServerState(pub Mutex<Option<RunningServer>>);

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Starting,
    Running,
    Stopping,
    Stopped,
    Crashed,
}

fn emit_status(app: &AppHandle, status: Status) {
    let _ = app.emit("server-status", status);
}

pub async fn start(app: &AppHandle, java: &Path, dir: &Path, memory_mb: u32) -> Result<()> {
    let state = app.state::<ServerState>();
    let mut current = state.0.lock().await;
    if current.is_some() {
        bail!("the server is already running");
    }

    let mut cmd = Command::new(java);
    cmd.arg(format!("-Xmx{memory_mb}M"))
        .arg(format!("-Xms{}M", memory_mb.min(1024)))
        .args(["-jar", "server.jar", "nogui"])
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // If our handle to the process is dropped, kill the process.
        .kill_on_drop(true);
    // On Windows, don't pop up a console window for java.exe.
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let mut child = cmd
        .spawn()
        .with_context(|| format!("could not start Java at {}", java.display()))?;
    // `take()` moves each pipe out of `child` so other tasks can own it.
    let stdin = child.stdin.take().context("no stdin pipe")?;
    let stdout = child.stdout.take().context("no stdout pipe")?;
    let stderr = child.stderr.take().context("no stderr pipe")?;

    spawn_log_reader(app.clone(), stdout);
    spawn_log_reader(app.clone(), stderr);

    let (kill_tx, kill_rx) = oneshot::channel::<()>();
    *current = Some(RunningServer {
        stdin,
        kill: Some(kill_tx),
    });
    emit_status(app, Status::Starting);

    // Monitor task: owns the process, waits for it to exit (or for a kill
    // request), then clears the state and reports how it ended.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = tokio::select! {
            result = child.wait() => result,
            _ = kill_rx => {
                let _ = child.kill().await;
                child.wait().await
            }
        };
        app.state::<ServerState>().0.lock().await.take();
        let status = match result {
            Ok(exit) if exit.success() => Status::Stopped,
            _ => Status::Crashed,
        };
        emit_status(&app, status);
    });
    Ok(())
}

/// Forward each line of a process output stream to the UI.
fn spawn_log_reader(app: AppHandle, stream: impl AsyncRead + Unpin + Send + 'static) {
    tauri::async_runtime::spawn(async move {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            // Read raw bytes instead of `lines()`: if the server prints
            // something that isn't valid UTF-8 we still want to show it.
            match reader.read_until(b'\n', &mut buf).await {
                Ok(0) | Err(_) => break, // stream closed
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                    // e.g. `[12:00:00 INFO]: Done (3.2s)! For help, type "help"`
                    if line.contains("Done (") && line.contains("For help") {
                        emit_status(&app, Status::Running);
                    }
                    let _ = app.emit("server-log", line);
                }
            }
        }
    });
}

pub async fn send_command(app: &AppHandle, command: &str) -> Result<()> {
    let state = app.state::<ServerState>();
    let mut current = state.0.lock().await;
    let server = current.as_mut().context("the server is not running")?;
    server
        .stdin
        .write_all(format!("{}\n", command.trim()).as_bytes())
        .await?;
    server.stdin.flush().await?;
    Ok(())
}

/// Ask the server to save and shut down; kill it if it hasn't exited
/// within `STOP_TIMEOUT`. Never kill first: that can corrupt the world.
pub async fn stop(app: &AppHandle) -> Result<()> {
    send_command(app, "stop").await?;
    emit_status(app, Status::Stopping);

    let kill = {
        let state = app.state::<ServerState>();
        let mut current = state.0.lock().await;
        current.as_mut().and_then(|s| s.kill.take())
    };
    if let Some(kill) = kill {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(STOP_TIMEOUT).await;
            // If the server already exited, nobody is listening and this is a no-op.
            let _ = kill.send(());
        });
    }
    Ok(())
}
