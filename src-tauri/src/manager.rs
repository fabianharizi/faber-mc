//! Runs Minecraft servers: any number at once, each identified by its id.
//!
//! For each server we keep its status, online players, last error and the
//! most recent console lines, and own its Java process:
//! - stdin: console commands (`say hi`, `stop`, ...)
//! - stdout/stderr: console output, forwarded to the UI as `server-log`
//!   events and scanned for "ready", joins/leaves and errors
//!
//! Every state change is sent to the UI as a `server-runtime` event with the
//! server's full `RuntimeInfo`, so the UI never has to poll.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use anyhow::{Context, Result};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{Mutex, broadcast, oneshot};

use crate::error::UserError;
use crate::log_parser::{self, LogEvent};
use crate::process_guard;
use crate::store::{ServerStore, now_millis};

/// Automatic restarts after a crash: at most this many within the window, so
/// a server that crashes right after starting doesn't loop forever.
const RESTARTS_ALLOWED: usize = 3;
const RESTART_WINDOW: Duration = Duration::from_secs(10 * 60);
const RESTART_DELAY: Duration = Duration::from_secs(5);
/// Internal: asks lib.rs to start a crashed server again (payload: its id).
pub const RESTART_EVENT: &str = "restart-after-crash";

/// How long `stop` waits for the server to save and exit before killing it.
const STOP_TIMEOUT: Duration = Duration::from_secs(30);
/// Console lines kept per server (older ones are dropped).
const LOG_LINES: usize = 1000;
/// "Recent activity" entries kept per server.
const ACTIVITY_ITEMS: usize = 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Stopped,
    Installing,
    Starting,
    Running,
    Stopping,
    /// Exited on its own with an error. Behaves like `Stopped` otherwise.
    Crashed,
}

impl Status {
    /// Busy: can't be started, installed or deleted right now.
    pub fn is_active(self) -> bool {
        matches!(
            self,
            Status::Installing | Status::Starting | Status::Running | Status::Stopping
        )
    }

    /// A Java process is running.
    fn has_process(self) -> bool {
        matches!(self, Status::Starting | Status::Running | Status::Stopping)
    }
}

/// What the UI gets for each server.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub id: String,
    pub status: Status,
    players: Vec<OnlinePlayer>,
    last_error: Option<String>,
    /// When the current run started (ms since 1970), for showing uptime.
    started_at: Option<u64>,
    /// Newest first: joins, leaves, starts, stops and crashes this session.
    activity: Vec<Activity>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlinePlayer {
    name: String,
    /// When they joined (ms since 1970).
    joined_at: u64,
}

#[derive(Clone, Serialize)]
pub struct Activity {
    text: String,
    /// When it happened (ms since 1970).
    at: u64,
}

#[derive(Clone, Serialize)]
struct LogLine {
    id: String,
    line: String,
}

struct Instance {
    status: Status,
    /// Online players and when they joined.
    players: BTreeMap<String, u64>,
    activity: VecDeque<Activity>,
    last_error: Option<String>,
    started_at: Option<u64>,
    log: VecDeque<String>,
    stdin: Option<ChildStdin>,
    /// Sending on this makes the monitor task kill the process.
    kill: Option<oneshot::Sender<()>>,
    /// The user asked to stop, so a non-zero exit code isn't a crash.
    stop_requested: bool,
    /// Sent to the console when the server is ready (see `Launch`).
    ready_commands: Vec<String>,
    /// Counts starts, so a delayed "kill if still running" from an earlier
    /// run can't hit a newer run of the same server.
    run: u64,
    /// When it crashed recently (ms since 1970), for the restart limit.
    crashes: VecDeque<u64>,
}

impl Default for Instance {
    fn default() -> Self {
        Instance {
            status: Status::Stopped,
            players: BTreeMap::new(),
            activity: VecDeque::new(),
            last_error: None,
            started_at: None,
            log: VecDeque::new(),
            stdin: None,
            kill: None,
            stop_requested: false,
            ready_commands: Vec::new(),
            run: 0,
            crashes: VecDeque::new(),
        }
    }
}

impl Instance {
    fn info(&self, id: &str) -> RuntimeInfo {
        RuntimeInfo {
            id: id.to_string(),
            status: self.status,
            players: self
                .players
                .iter()
                .map(|(name, &joined_at)| OnlinePlayer {
                    name: name.clone(),
                    joined_at,
                })
                .collect(),
            last_error: self.last_error.clone(),
            started_at: self.started_at,
            activity: self.activity.iter().rev().cloned().collect(),
        }
    }

    fn record(&mut self, text: impl Into<String>) {
        if self.activity.len() == ACTIVITY_ITEMS {
            self.activity.pop_front();
        }
        self.activity.push_back(Activity {
            text: text.into(),
            at: now_millis(),
        });
    }

    /// Send the commands queued for "ready" to the console. Returns the
    /// echo lines ("> op Steve") for the ones that were sent.
    async fn run_ready_commands(&mut self) -> Vec<String> {
        let commands = std::mem::take(&mut self.ready_commands);
        let mut echoes = Vec::new();
        let Some(stdin) = self.stdin.as_mut() else {
            return echoes;
        };
        for command in commands {
            let sent = stdin
                .write_all(format!("{command}\n").as_bytes())
                .await
                .is_ok()
                && stdin.flush().await.is_ok();
            if !sent {
                break;
            }
            echoes.push(format!("> {command}"));
        }
        echoes
    }

    fn push_log(&mut self, line: String) {
        if self.log.len() == LOG_LINES {
            self.log.pop_front();
        }
        self.log.push_back(line);
    }
}

fn emit_runtime(app: &AppHandle, info: RuntimeInfo) {
    let _ = app.emit("server-runtime", info);
    crate::tray::refresh(app);
    // Start or stop the playit.gg agent with the servers that use it.
    crate::playit::reconcile(app);
    crate::port_forward::reconcile(app);
}

fn emit_log(app: &AppHandle, id: &str, line: &str) {
    let _ = app.emit(
        "server-log",
        LogLine {
            id: id.to_string(),
            line: line.to_string(),
        },
    );
}

fn busy_error(status: Status) -> anyhow::Error {
    let what = match status {
        Status::Installing => "is being installed",
        Status::Starting => "is starting",
        Status::Running => "is running",
        Status::Stopping => "is stopping",
        _ => "is busy",
    };
    UserError::Invalid(format!("the server {what}; try again when it's stopped")).into()
}

fn not_running_error() -> anyhow::Error {
    UserError::Invalid("the server isn't running".into()).into()
}

/// How to start a server's Java process.
pub struct Launch {
    pub java: PathBuf,
    pub dir: PathBuf,
    /// The jar in `dir` to run.
    pub jar: String,
    /// Maximum heap (`-Xmx`).
    pub memory_mb: u32,
    /// Heap reserved at start (`-Xms`).
    pub initial_memory_mb: u32,
    pub jvm_args: Vec<String>,
    /// Console commands to send once the server is ready.
    pub ready_commands: Vec<String>,
}

/// Registered with Tauri as managed state; one for the whole app.
pub struct ServerManager {
    // A tokio `Mutex` (not std's) because we hold it across `.await`s,
    // e.g. while writing to a server's stdin.
    servers: Mutex<HashMap<String, Instance>>,
    /// Every console line as (server id, line), for code that waits for one
    /// (a backup waits for "Saved the game").
    lines: broadcast::Sender<(String, String)>,
}

impl Default for ServerManager {
    fn default() -> Self {
        ServerManager {
            servers: Mutex::default(),
            lines: broadcast::channel(256).0,
        }
    }
}

impl ServerManager {
    /// Console lines from now on (see `lines`).
    pub fn watch_lines(&self) -> broadcast::Receiver<(String, String)> {
        self.lines.subscribe()
    }

    pub async fn runtime(&self, id: &str) -> RuntimeInfo {
        let servers = self.servers.lock().await;
        servers
            .get(id)
            .map(|s| s.info(id))
            .unwrap_or_else(|| Instance::default().info(id))
    }

    pub async fn all(&self) -> Vec<RuntimeInfo> {
        let servers = self.servers.lock().await;
        servers.iter().map(|(id, s)| s.info(id)).collect()
    }

    pub async fn log(&self, id: &str) -> Vec<String> {
        let servers = self.servers.lock().await;
        servers
            .get(id)
            .map(|s| s.log.iter().cloned().collect())
            .unwrap_or_default()
    }

    /// The server process is up and reads console commands (it may still be
    /// starting: commands wait until it's ready).
    pub async fn is_running(&self, id: &str) -> bool {
        let servers = self.servers.lock().await;
        servers
            .get(id)
            .is_some_and(|s| matches!(s.status, Status::Starting | Status::Running))
    }

    pub async fn is_active(&self, id: &str) -> bool {
        let servers = self.servers.lock().await;
        servers.get(id).is_some_and(|s| s.status.is_active())
    }

    /// For the window-close handler, which isn't async. If the lock is busy
    /// right now, something is going on, so we answer "yes" to be safe.
    pub fn any_active_now(&self) -> bool {
        match self.servers.try_lock() {
            Ok(servers) => servers.values().any(|s| s.status.is_active()),
            Err(_) => true,
        }
    }

    // ---- Installing ----------------------------------------------------

    pub async fn begin_install(&self, app: &AppHandle, id: &str) -> Result<()> {
        let mut servers = self.servers.lock().await;
        let server = servers.entry(id.to_string()).or_default();
        if server.status.is_active() {
            return Err(busy_error(server.status));
        }
        server.status = Status::Installing;
        server.last_error = None;
        let info = server.info(id);
        drop(servers); // unlock before emitting
        emit_runtime(app, info);
        Ok(())
    }

    pub async fn end_install(&self, app: &AppHandle, id: &str, error: Option<String>) {
        let mut servers = self.servers.lock().await;
        let server = servers.entry(id.to_string()).or_default();
        server.status = Status::Stopped;
        server.last_error = error;
        let info = server.info(id);
        drop(servers);
        emit_runtime(app, info);
    }

    // ---- Starting --------------------------------------------------------

    pub async fn start(&self, app: &AppHandle, id: &str, launch: &Launch) -> Result<()> {
        let mut servers = self.servers.lock().await;
        let server = servers.entry(id.to_string()).or_default();
        if server.status.is_active() {
            return Err(busy_error(server.status));
        }

        let java = &launch.java;
        let mut cmd = Command::new(java);
        cmd.arg(format!("-Xmx{}M", launch.memory_mb))
            .arg(format!("-Xms{}M", launch.initial_memory_mb))
            .args(&launch.jvm_args)
            // Console text as UTF-8, so non-English chat shows correctly.
            .args(["-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8"])
            .args(["-jar", launch.jar.as_str(), "nogui"])
            .current_dir(&launch.dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console popup
        process_guard::configure(&mut cmd);

        let mut child = cmd
            .spawn()
            .with_context(|| format!("could not start Java at {}", java.display()))?;
        process_guard::attach(&child);

        let stdout = child.stdout.take().context("no stdout pipe")?;
        let stderr = child.stderr.take().context("no stderr pipe")?;
        let (kill_tx, kill_rx) = oneshot::channel::<()>();

        server.status = Status::Starting;
        server.players.clear();
        server.last_error = None;
        server.started_at = Some(now_millis());
        server.stdin = child.stdin.take();
        server.kill = Some(kill_tx);
        server.stop_requested = false;
        server.ready_commands = launch.ready_commands.clone();
        server.run += 1;
        server.log.clear();
        let info = server.info(id);
        drop(servers);
        emit_runtime(app, info);

        spawn_log_reader(app.clone(), id.to_string(), stdout);
        spawn_log_reader(app.clone(), id.to_string(), stderr);

        // Monitor task: owns the process and waits for it to exit (or for a
        // kill request), then records how it ended.
        let (app, id) = (app.clone(), id.to_string());
        tauri::async_runtime::spawn(async move {
            let result = tokio::select! {
                result = child.wait() => result,
                _ = kill_rx => {
                    let _ = child.kill().await;
                    child.wait().await
                }
            };
            app.state::<ServerManager>()
                .finish_run(&app, &id, result)
                .await;
        });
        Ok(())
    }

    async fn finish_run(&self, app: &AppHandle, id: &str, result: std::io::Result<ExitStatus>) {
        let mut servers = self.servers.lock().await;
        let Some(server) = servers.get_mut(id) else {
            return;
        };
        let clean_exit = matches!(&result, Ok(status) if status.success());
        let crashed = !(server.stop_requested || clean_exit);
        if !crashed {
            server.status = Status::Stopped;
            server.record("Server stopped");
            log::info!("server {id} stopped");
        } else {
            server.status = Status::Crashed;
            server.record("Server crashed");
            if server.last_error.is_none()
                && let Some(why) =
                    log_parser::diagnose(&server.log.iter().cloned().collect::<Vec<_>>().join("\n"))
            {
                server.last_error = Some(format!("{}. {}", why.title, why.detail));
            }
            if server.last_error.is_none() {
                server.last_error = Some(match result {
                    Ok(status) => format!(
                        "the server stopped unexpectedly ({status}); see the Logs tab for details"
                    ),
                    Err(e) => format!("lost track of the server process: {e}"),
                });
            }
            log::error!(
                "server {id} crashed: {}",
                server.last_error.as_deref().unwrap_or("no reason found")
            );
        }
        server.stdin = None;
        server.kill = None;
        server.players.clear();
        server.started_at = None;

        // Restart after a crash, if the server wants that and hasn't crashed
        // too often lately.
        let mut restart = None;
        if crashed && Self::auto_restart(app, id).await {
            let now = now_millis();
            let window = RESTART_WINDOW.as_millis() as u64;
            server.crashes.retain(|&at| now.saturating_sub(at) < window);
            server.crashes.push_back(now);
            if server.crashes.len() <= RESTARTS_ALLOWED {
                server.record("Restarting after the crash…");
                restart = Some(server.run);
            } else {
                server.record("Crashed again; not restarting automatically");
            }
        }
        let info = server.info(id);
        drop(servers);
        emit_runtime(app, info);

        if let Some(run) = restart {
            let (app, id) = (app.clone(), id.to_string());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(RESTART_DELAY).await;
                // Unless the user started or changed it in the meantime.
                let unchanged = app
                    .state::<ServerManager>()
                    .servers
                    .lock()
                    .await
                    .get(&id)
                    .is_some_and(|s| s.status == Status::Crashed && s.run == run);
                if unchanged {
                    // Starting is done in lib.rs: calling it from here would make
                    // `start` wait on itself (start → crash → start).
                    let _ = app.emit(RESTART_EVENT, id);
                }
            });
        }
    }

    /// The server's "restart after a crash" setting.
    async fn auto_restart(app: &AppHandle, id: &str) -> bool {
        app.state::<ServerStore>()
            .get(id)
            .await
            .is_ok_and(|c| c.auto_restart)
    }

    /// Handle one console line: store it, look for events, tell the UI.
    async fn on_log_line(&self, app: &AppHandle, id: &str, line: String) {
        let mut servers = self.servers.lock().await;
        let Some(server) = servers.get_mut(id) else {
            return;
        };
        let mut ran_ready_commands = Vec::new();
        let changed = match log_parser::parse(&line) {
            Some(LogEvent::Ready) if server.status == Status::Starting => {
                server.status = Status::Running;
                server.record("Server started");
                ran_ready_commands = server.run_ready_commands().await;
                true
            }
            Some(LogEvent::Joined(name)) => {
                server.record(format!("{name} joined"));
                server.players.insert(name.to_string(), now_millis());
                true
            }
            Some(LogEvent::Left(name)) => {
                server.record(format!("{name} left"));
                server.players.remove(&name).is_some()
            }
            Some(LogEvent::PortInUse) => {
                server.last_error = Some(
                    "another program is already using this server's port. Close it, or change \
                     the port."
                        .into(),
                );
                true
            }
            _ => false,
        };
        let info = changed.then(|| server.info(id));
        server.push_log(line.clone());
        for echo in &ran_ready_commands {
            server.push_log(echo.clone());
        }
        drop(servers);
        // No one listening is the normal case.
        let _ = self.lines.send((id.to_string(), line.clone()));
        emit_log(app, id, &line);
        for echo in &ran_ready_commands {
            emit_log(app, id, echo);
        }
        if let Some(info) = info {
            emit_runtime(app, info);
        }
        if !ran_ready_commands.is_empty() {
            // They only need to run once: forget them.
            let store = app.state::<ServerStore>();
            if let Err(e) = store.update(id, |c| c.first_start_commands.clear()).await {
                log::warn!("could not clear the first-start commands of {id}: {e:#}");
            }
        }
    }

    // ---- Console and stopping --------------------------------------------

    pub async fn send_command(&self, app: &AppHandle, id: &str, command: &str) -> Result<()> {
        let command = command.trim();
        let mut servers = self.servers.lock().await;
        let server = servers
            .get_mut(id)
            .filter(|s| matches!(s.status, Status::Starting | Status::Running))
            .ok_or_else(not_running_error)?;
        let stdin = server.stdin.as_mut().ok_or_else(not_running_error)?;
        stdin.write_all(format!("{command}\n").as_bytes()).await?;
        stdin.flush().await?;
        // Show the command in the console, like a terminal would.
        let echo = format!("> {command}");
        server.push_log(echo.clone());
        drop(servers);
        emit_log(app, id, &echo);
        Ok(())
    }

    /// Ask the server to save and shut down. If it hasn't exited after
    /// `STOP_TIMEOUT`, it's killed. Never kill first: that can corrupt the world.
    pub async fn stop(&self, app: &AppHandle, id: &str) -> Result<()> {
        let mut servers = self.servers.lock().await;
        let server = servers
            .get_mut(id)
            .filter(|s| matches!(s.status, Status::Starting | Status::Running))
            .ok_or_else(not_running_error)?;
        server.stop_requested = true;
        server.status = Status::Stopping;
        let sent = match server.stdin.as_mut() {
            Some(stdin) => stdin.write_all(b"stop\n").await.is_ok() && stdin.flush().await.is_ok(),
            None => false,
        };
        let run = server.run;
        let info = server.info(id);
        drop(servers);
        emit_runtime(app, info);

        if !sent {
            // The console pipe is broken; the only way left is to kill it.
            self.kill(id, Some(run)).await;
            return Ok(());
        }
        let (app, id) = (app.clone(), id.to_string());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(STOP_TIMEOUT).await;
            app.state::<ServerManager>().kill(&id, Some(run)).await;
        });
        Ok(())
    }

    /// End the process immediately ("Force stop" in the UI). With `run`,
    /// only if that run is still the current one.
    pub async fn kill(&self, id: &str, run: Option<u64>) -> bool {
        let mut servers = self.servers.lock().await;
        let Some(server) = servers.get_mut(id) else {
            return false;
        };
        if !server.status.has_process() || run.is_some_and(|r| r != server.run) {
            return false;
        }
        server.stop_requested = true;
        match server.kill.take() {
            Some(kill) => kill.send(()).is_ok(),
            None => false,
        }
    }

    /// Stop every running server and wait until they've all exited (used
    /// when the app quits). Servers that don't stop in time are killed.
    pub async fn stop_all(&self, app: &AppHandle) {
        let running: Vec<String> = {
            let servers = self.servers.lock().await;
            servers
                .iter()
                .filter(|(_, s)| matches!(s.status, Status::Starting | Status::Running))
                .map(|(id, _)| id.clone())
                .collect()
        };
        for id in &running {
            let _ = self.stop(app, id).await;
        }

        let deadline = tokio::time::Instant::now() + STOP_TIMEOUT + Duration::from_secs(5);
        loop {
            let still_running: Vec<String> = {
                let servers = self.servers.lock().await;
                servers
                    .iter()
                    .filter(|(_, s)| s.status.has_process())
                    .map(|(id, _)| id.clone())
                    .collect()
            };
            if still_running.is_empty() {
                return;
            }
            if tokio::time::Instant::now() >= deadline {
                for id in &still_running {
                    self.kill(id, None).await;
                }
                return;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
}

/// Read a process output stream line by line and hand each line to the
/// manager.
fn spawn_log_reader(app: AppHandle, id: String, stream: impl AsyncRead + Unpin + Send + 'static) {
    tauri::async_runtime::spawn(async move {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            // Raw bytes instead of `lines()`: a line that isn't valid UTF-8
            // is still shown (with replacement characters) instead of
            // ending the reader.
            match reader.read_until(b'\n', &mut buf).await {
                Ok(0) | Err(_) => break, // stream closed: the process exited
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                    app.state::<ServerManager>()
                        .on_log_line(&app, &id, line)
                        .await;
                }
            }
        }
    });
}
