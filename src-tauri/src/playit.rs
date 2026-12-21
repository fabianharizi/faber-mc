//! Sharing through playit.gg: linking an account, running the bundled agent
//! (`playitd`) and giving each shared server its own tunnel.
//!
//! **Linking ("claim").** We make a random code and open
//! `https://playit.gg/claim/<code>` in the browser. The user logs in and
//! approves "Faber" there, while we poll playit's API (`/claim/setup`, then
//! `/claim/exchange`) until it hands us a secret key. The key is saved in
//! `<app-data>/tunnel/playit.toml`.
//!
//! **The agent.** playitd runs only while a server that uses playit.gg is
//! running (`reconcile` decides). It's started with `--ipc stdio`: we are its
//! only client and talk to it with one JSON message per line. It stops by
//! itself when its stdin closes, i.e. when we drop our handle or the app exits.
//! Protocol (playit-agent v2.1.x, ipc_version 3), from Spike B:
//! - it sends `{"message_kind":"hello",..}`, we answer with `subscribe`;
//! - it answers with a snapshot, then streams `event`s. The `lifecycle` event
//!   in state `running` lists the tunnels with their public addresses.
//!
//! **Tunnels.** Created through playit's HTTP API with the secret (Plan A in
//! docs/spikes/playit.md): one `minecraft-java` TCP tunnel per server. Each
//! server remembers its tunnel's ID (`playit_tunnel_id`), so two servers can
//! never end up with the same tunnel. The agent has to have connected once
//! before playit accepts a new tunnel.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};

use crate::download::http;
use crate::manager::{ServerManager, Status};
use crate::store::{ServerConfig, ServerStore, Sharing};

const API: &str = "https://api.playit.gg";
const EVENT: &str = "playit-update";
/// How long the user has to approve Faber in the browser.
const CLAIM_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// A tunnel we just asked for shows up in the agent within seconds; until
/// then (or this long) we don't ask again.
const CREATE_GRACE: Duration = Duration::from_secs(60);

// ---- What the UI sees -------------------------------------------------------

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayitView {
    /// A playit.gg account is linked (its secret key is saved).
    pub connected: bool,
    pub agent: AgentView,
    pub claim: ClaimView,
    /// Why a server's tunnel couldn't be set up, by server ID.
    pub tunnel_errors: BTreeMap<String, String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentView {
    /// "stopped", "starting", "running", "has_invalid_secret", "error", ...
    pub phase: String,
    pub account_status: Option<String>,
    pub tunnels: Vec<TunnelView>,
    pub notices: Vec<String>,
    pub error: Option<String>,
}

impl Default for AgentView {
    fn default() -> Self {
        AgentView {
            phase: "stopped".into(),
            account_status: None,
            tunnels: Vec::new(),
            notices: Vec::new(),
            error: None,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelView {
    pub id: String,
    /// The address players type into Minecraft, e.g. `name.gl.joinmc.link`.
    pub address: String,
    /// The local port it forwards to.
    pub port: Option<u16>,
    pub disabled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimView {
    /// "idle", "waitingForVisit", "waitingForApproval", "finishing", "done",
    /// "rejected" or "failed".
    pub phase: String,
    /// The page to approve Faber on, while waiting.
    pub url: Option<String>,
    pub error: Option<String>,
}

impl Default for ClaimView {
    fn default() -> Self {
        ClaimView {
            phase: "idle".into(),
            url: None,
            error: None,
        }
    }
}

// ---- State ------------------------------------------------------------------

/// Registered with Tauri. `stdin` is `Some` while playitd runs; dropping it
/// closes the pipe, which tells playitd to shut down.
#[derive(Default)]
pub struct PlayitState {
    stdin: tokio::sync::Mutex<Option<Arc<tokio::sync::Mutex<ChildStdin>>>>,
    view: Mutex<PlayitView>,
    /// Bumped by each new or cancelled link attempt, so an older one stops.
    claim_generation: AtomicU64,
    /// One `reconcile` at a time.
    reconciling: tokio::sync::Mutex<()>,
    /// When we last asked playit for a tunnel, by server ID.
    creating: Mutex<HashMap<String, Instant>>,
}

/// Change the view, then send it to the UI.
fn update(app: &AppHandle, change: impl FnOnce(&mut PlayitView)) {
    let state = app.state::<PlayitState>();
    let view = {
        let mut view = state.view.lock().unwrap();
        change(&mut view);
        view.connected = secret_path(app).is_ok_and(|p| p.is_file());
        view.clone()
    };
    let _ = app.emit(EVENT, view);
}

pub fn current_view(app: &AppHandle) -> PlayitView {
    let mut view = app.state::<PlayitState>().view.lock().unwrap().clone();
    view.connected = secret_path(app).is_ok_and(|p| p.is_file());
    view
}

// ---- The secret key ---------------------------------------------------------

fn secret_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_data_dir()?
        .join("tunnel")
        .join("playit.toml"))
}

/// The saved key. The file is TOML (`secret_key = "..."`), which is also what
/// playitd reads; a bare key works too.
async fn read_secret(app: &AppHandle) -> Result<Option<String>> {
    let text = match tokio::fs::read_to_string(secret_path(app)?).await {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e).context("could not read the playit.gg key"),
    };
    let key = text
        .lines()
        .find_map(|line| line.trim().strip_prefix("secret_key"))
        .map(|rest| {
            rest.trim_start()
                .trim_start_matches('=')
                .trim()
                .trim_matches('"')
        })
        .unwrap_or(text.trim());
    Ok((!key.is_empty()).then(|| key.to_string()))
}

async fn write_secret(app: &AppHandle, key: &str) -> Result<()> {
    if key.len() != 64 || !key.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("playit.gg sent a key in an unexpected format");
    }
    let path = secret_path(app)?;
    if let Some(dir) = path.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    tokio::fs::write(&path, format!("secret_key = \"{key}\"\n"))
        .await
        .context("could not save the playit.gg key")?;
    // Only the user may read it (Windows keeps AppData per user already).
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).await?;
    }
    Ok(())
}

// ---- playit's HTTP API ------------------------------------------------------

/// POST to playit's API. The outer `Result` is for network or server
/// trouble; the inner one is a "fail" answer with playit's error code, like
/// `Err("CodeExpired")`.
async fn call<T: DeserializeOwned>(
    path: &str,
    body: Value,
    secret: Option<&str>,
) -> Result<Result<T, String>> {
    let mut request = http().post(format!("{API}{path}")).json(&body);
    if let Some(secret) = secret {
        request = request.header("Authorization", format!("Agent-Key {secret}"));
    }
    let response = request
        .send()
        .await
        .context("could not reach playit.gg. Check your internet connection")?;
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        bail!("playit.gg is busy right now. Try again in a minute");
    }
    let answer: Value = response
        .json()
        .await
        .context("playit.gg sent an answer we don't understand")?;
    match answer["status"].as_str() {
        Some("success") => Ok(Ok(serde_json::from_value(answer["data"].clone())?)),
        Some("fail") => Ok(Err(match &answer["data"] {
            Value::String(code) => code.clone(),
            other => other.to_string(),
        })),
        _ => bail!("playit.gg reported an error: {}", answer["data"]),
    }
}

// ---- Linking an account -----------------------------------------------------

/// Start linking: open the approval page and wait for the user in the
/// background. Returns the page's address, in case the browser didn't open.
pub fn claim_start(app: &AppHandle) -> String {
    let state = app.state::<PlayitState>();
    let generation = state.claim_generation.fetch_add(1, Ordering::SeqCst) + 1;
    // playit wants a hex code; 10 characters like its own CLI.
    let code = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
    let url = format!("https://playit.gg/claim/{code}");
    update(app, |v| {
        v.claim = ClaimView {
            phase: "waitingForVisit".into(),
            url: Some(url.clone()),
            error: None,
        }
    });
    let _ = app.opener().open_url(&url, None::<&str>);

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = run_claim(&app, &code, generation).await;
        if !claim_is_current(&app, generation) {
            return; // cancelled or replaced: leave the view alone
        }
        let claim = match result {
            Ok(()) => ClaimView {
                phase: "done".into(),
                ..ClaimView::default()
            },
            Err(ClaimEnd::Rejected) => ClaimView {
                phase: "rejected".into(),
                ..ClaimView::default()
            },
            Err(ClaimEnd::Failed(e)) => ClaimView {
                phase: "failed".into(),
                url: None,
                error: Some(format!("{e:#}")),
            },
        };
        update(&app, |v| v.claim = claim);
        reconcile(&app);
    });
    url
}

pub fn claim_cancel(app: &AppHandle) {
    app.state::<PlayitState>()
        .claim_generation
        .fetch_add(1, Ordering::SeqCst);
    update(app, |v| v.claim = ClaimView::default());
}

fn claim_is_current(app: &AppHandle, generation: u64) -> bool {
    app.state::<PlayitState>()
        .claim_generation
        .load(Ordering::SeqCst)
        == generation
}

enum ClaimEnd {
    Rejected,
    Failed(anyhow::Error),
}

impl From<anyhow::Error> for ClaimEnd {
    fn from(e: anyhow::Error) -> Self {
        ClaimEnd::Failed(e)
    }
}

async fn run_claim(app: &AppHandle, code: &str, generation: u64) -> Result<(), ClaimEnd> {
    let deadline = Instant::now() + CLAIM_TIMEOUT;
    let setup = json!({
        "code": code,
        // "self-managed": this agent creates its own tunnels (Plan A).
        "agent_type": "self-managed",
        "version": format!("Faber {}", app.package_info().version),
    });

    // 1. Wait for the user to open the page and approve.
    loop {
        if !claim_is_current(app, generation) {
            return Ok(());
        }
        if Instant::now() > deadline {
            return Err(anyhow!("the link expired before it was approved. Try again").into());
        }
        let phase = match call::<String>("/claim/setup", setup.clone(), None).await {
            Ok(Ok(phase)) => phase,
            Ok(Err(code)) if code == "CodeExpired" => {
                return Err(anyhow!("the link expired before it was approved. Try again").into());
            }
            Ok(Err(code)) => return Err(anyhow!("playit.gg refused the link ({code})").into()),
            // Network hiccup: keep waiting.
            Err(_) => {
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }
        };
        let shown = match phase.as_str() {
            "UserAccepted" => break,
            "UserRejected" => return Err(ClaimEnd::Rejected),
            "WaitingForUser" => "waitingForApproval",
            _ => "waitingForVisit",
        };
        update(app, |v| {
            if v.claim.phase != shown && claim_is_current(app, generation) {
                v.claim.phase = shown.into();
            }
        });
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }

    // 2. Exchange the approved code for the secret key.
    update(app, |v| v.claim.phase = "finishing".into());
    loop {
        if !claim_is_current(app, generation) {
            return Ok(());
        }
        if Instant::now() > deadline {
            return Err(anyhow!("playit.gg didn't send the key in time. Try again").into());
        }
        match call::<Value>("/claim/exchange", json!({ "code": code }), None).await {
            Ok(Ok(data)) => {
                let key = data["secret_key"]
                    .as_str()
                    .context("playit.gg sent no key")?;
                write_secret(app, key).await?;
                return Ok(());
            }
            Ok(Err(code)) if code == "UserRejected" => return Err(ClaimEnd::Rejected),
            Ok(Err(code)) if code == "CodeExpired" || code == "CodeNotFound" => {
                return Err(anyhow!("the link expired. Try again").into());
            }
            // "NotAccepted" / "NotSetup": not ready yet. Network trouble: retry.
            Ok(Err(_)) | Err(_) => tokio::time::sleep(Duration::from_secs(2)).await,
        }
    }
}

/// Forget the account: stop the agent, delete our tunnels and the key.
/// Linking again makes new tunnels, with new addresses.
pub async fn disconnect(app: &AppHandle) -> Result<()> {
    stop(app).await;
    // The tunnels belong to this link's agent; a new link gets a new agent
    // and new tunnels. Delete ours while we still have the key, so they don't
    // pile up on the account. Best effort: unlinking must always work.
    let store = app.state::<ServerStore>();
    let secret = read_secret(app).await.ok().flatten();
    for server in store.list().await? {
        if server.playit_tunnel_id.is_none() && server.playit_address.is_none() {
            continue;
        }
        if let (Some(secret), Some(id)) = (&secret, &server.playit_tunnel_id)
            && let Err(e) = delete_tunnel(secret, id).await
        {
            log::warn!(
                "playit: could not delete the tunnel of {}: {e:#}",
                server.id
            );
        }
        store
            .update(&server.id, |c| {
                c.playit_tunnel_id = None;
                c.playit_address = None;
            })
            .await?;
    }
    let _ = app.emit("servers-changed", ());
    match tokio::fs::remove_file(secret_path(app)?).await {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e).context("could not delete the playit.gg key"),
    }
    update(app, |v| {
        v.agent = AgentView::default();
        v.tunnel_errors.clear();
    });
    Ok(())
}

// ---- Keeping agent and tunnels in step with the servers ---------------------

/// Start or stop the agent and create missing tunnels, to match which servers
/// use playit.gg and are running. Safe to call often and from anywhere: it
/// runs in the background, one at a time.
pub fn reconcile(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<PlayitState>();
        let _guard = state.reconciling.lock().await;
        if let Err(e) = reconcile_now(&app).await {
            log::warn!("playit: {e:#}");
        }
    });
}

async fn reconcile_now(app: &AppHandle) -> Result<()> {
    let servers = app.state::<ServerStore>().list().await?;
    let runtimes: HashMap<String, Status> = app
        .state::<ServerManager>()
        .all()
        .await
        .into_iter()
        .map(|r| (r.id, r.status))
        .collect();
    let wanted: Vec<&ServerConfig> = servers
        .iter()
        .filter(|s| s.sharing == Some(Sharing::Playit))
        .filter(|s| {
            matches!(
                runtimes.get(&s.id),
                Some(Status::Starting | Status::Running)
            )
        })
        .collect();

    let running = app.state::<PlayitState>().stdin.lock().await.is_some();
    if wanted.is_empty() {
        if running {
            stop(app).await;
        }
        return Ok(());
    }
    let Some(secret) = read_secret(app).await? else {
        return Ok(()); // not linked: the server page asks the user to connect
    };
    if !running {
        // Its first `lifecycle` event calls `reconcile` again.
        return start(app).await;
    }

    let view = current_view(app);
    if view.agent.phase != "running" {
        return Ok(());
    }
    for server in wanted {
        // The agent lists our tunnel, pointing at this server: all good.
        let tunnel = server
            .playit_tunnel_id
            .as_deref()
            .and_then(|id| view.agent.tunnels.iter().find(|t| t.id == id))
            .filter(|t| t.port == Some(server.port));
        if let Some(tunnel) = tunnel {
            save_tunnel(app, server, &tunnel.id, Some(&tunnel.address)).await?;
            if view.tunnel_errors.contains_key(&server.id) {
                update(app, |v| {
                    v.tunnel_errors.remove(&server.id);
                });
            }
            continue;
        }
        {
            let state = app.state::<PlayitState>();
            let mut creating = state.creating.lock().unwrap();
            if creating
                .get(&server.id)
                .is_some_and(|at| at.elapsed() < CREATE_GRACE)
            {
                continue;
            }
            creating.insert(server.id.clone(), Instant::now());
        }
        // Tunnels other servers already own; never take one of those.
        let taken: HashSet<&str> = servers
            .iter()
            .filter(|s| s.id != server.id)
            .filter_map(|s| s.playit_tunnel_id.as_deref())
            .collect();
        match ensure_tunnel(&secret, server, &taken).await {
            Ok(id) => {
                // If the agent already lists it, show the address right away.
                let address = view.agent.tunnels.iter().find(|t| t.id == id);
                save_tunnel(app, server, &id, address.map(|t| t.address.as_str())).await?;
                update(app, |v| {
                    v.tunnel_errors.remove(&server.id);
                });
            }
            Err(e) => update(app, |v| {
                v.tunnel_errors.insert(server.id.clone(), format!("{e:#}"));
            }),
        }
    }
    Ok(())
}

/// Remember `server`'s tunnel and its address (`None`: not known yet).
async fn save_tunnel(
    app: &AppHandle,
    server: &ServerConfig,
    id: &str,
    address: Option<&str>,
) -> Result<()> {
    let same_tunnel = server.playit_tunnel_id.as_deref() == Some(id);
    // A new tunnel has a new address, so forget the old one.
    let address = address
        .map(str::to_string)
        .or_else(|| same_tunnel.then(|| server.playit_address.clone()).flatten());
    if same_tunnel && server.playit_address == address {
        return Ok(());
    }
    app.state::<ServerStore>()
        .update(&server.id, |c| {
            c.playit_tunnel_id = Some(id.to_string());
            c.playit_address = address;
        })
        .await?;
    let _ = app.emit("servers-changed", ());
    Ok(())
}

/// Make sure `server` has a Minecraft tunnel to its port; returns its ID.
/// `taken`: tunnels that belong to other servers.
async fn ensure_tunnel(
    secret: &str,
    server: &ServerConfig,
    taken: &HashSet<&str>,
) -> Result<String> {
    let run: Value = call("/agents/rundata", json!({}), Some(secret))
        .await?
        .map_err(|code| anyhow!("playit.gg refused ({code})"))?;
    let tunnels: Vec<&Value> = run["tunnels"].as_array().into_iter().flatten().collect();
    let points_here =
        |t: &Value| t["local_port"].as_u64() == Some(u64::from(server.port)) && t["proto"] != "udp";

    // Our own tunnel. If it points somewhere else, replace it.
    if let Some(id) = server.playit_tunnel_id.as_deref()
        && let Some(tunnel) = tunnels.iter().find(|t| t["id"] == id)
    {
        if points_here(tunnel) {
            return Ok(id.to_string()); // the agent will report it shortly
        }
        delete_tunnel(secret, id).await?;
    }
    // Servers shared before tunnel IDs were saved: adopt the tunnel to their
    // port, unless another server owns it.
    if server.playit_tunnel_id.is_none()
        && let Some(id) = tunnels
            .iter()
            .filter(|t| points_here(t))
            .filter_map(|t| t["id"].as_str())
            .find(|id| !taken.contains(id))
    {
        return Ok(id.to_string());
    }

    let agent_id = run["agent_id"]
        .as_str()
        .context("playit.gg sent no agent id")?;
    let create = json!({
        "name": tunnel_name(&server.name),
        "tunnel_type": "minecraft-java",
        "port_type": "tcp",
        "port_count": 1,
        "origin": {
            "type": "agent",
            "data": { "agent_id": agent_id, "local_ip": "127.0.0.1", "local_port": server.port }
        },
        "enabled": true,
        "alloc": null,
        "firewall_id": null,
        "proxy_protocol": null,
    });
    match call::<Value>("/tunnels/create", create, Some(secret)).await? {
        Ok(created) => Ok(created["id"]
            .as_str()
            .context("playit.gg sent no tunnel id")?
            .to_string()),
        Err(code) => Err(anyhow!(create_error_text(&code))),
    }
}

async fn delete_tunnel(secret: &str, id: &str) -> Result<()> {
    match call::<Value>("/tunnels/delete", json!({ "tunnel_id": id }), Some(secret)).await? {
        Ok(_) => Ok(()),
        // Already gone (deleted on playit.gg): that's what we wanted.
        Err(code) if code.contains("NotFound") => Ok(()),
        Err(code) => Err(anyhow!("playit.gg couldn't delete the tunnel ({code})")),
    }
}

/// playit wants short ASCII names.
fn tunnel_name(server_name: &str) -> String {
    let name: String = server_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_'))
        .take(30)
        .collect();
    let name = name.trim();
    if name.is_empty() {
        "Minecraft server".into()
    } else {
        name.into()
    }
}

fn create_error_text(code: &str) -> String {
    match code {
        "RequiresVerifiedAccount" => {
            "playit.gg wants you to verify your email first. Check your inbox, then start the \
             server again"
                .into()
        }
        "RequiresPlayitPremium" => {
            "your playit.gg account has no free tunnels left. Remove one on playit.gg, or use \
             another sharing method"
                .into()
        }
        "AgentVersionTooOld" => "the tunnel agent is still connecting. It retries by itself".into(),
        other => format!("playit.gg couldn't create the tunnel ({other})"),
    }
}

/// Delete a server's tunnel from the account (when the server is deleted),
/// so it doesn't use up one of the account's tunnels.
pub async fn remove_tunnel(app: &AppHandle, server: &ServerConfig) -> Result<()> {
    let (Some(id), Some(secret)) = (&server.playit_tunnel_id, read_secret(app).await?) else {
        return Ok(());
    };
    delete_tunnel(&secret, id).await
}

// ---- The agent process ------------------------------------------------------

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
            "the playit.gg agent is missing from the app folder ({}). Reinstall Faber",
            path.display()
        );
    }
    Ok(path)
}

async fn start(app: &AppHandle) -> Result<()> {
    let state = app.state::<PlayitState>();
    let mut stdin_slot = state.stdin.lock().await;
    if stdin_slot.is_some() {
        return Ok(()); // already running
    }
    let secret_path = secret_path(app)?;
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
    crate::process_guard::configure(&mut cmd);

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            update(app, |v| {
                v.agent = AgentView {
                    phase: "error".into(),
                    error: Some(format!("could not start the tunnel agent: {e}")),
                    ..AgentView::default()
                }
            });
            return Err(e).context("could not start playitd");
        }
    };
    crate::process_guard::attach(&child);
    let stdin = Arc::new(tokio::sync::Mutex::new(
        child.stdin.take().context("no stdin pipe")?,
    ));
    let stdout = child.stdout.take().context("no stdout pipe")?;
    *stdin_slot = Some(stdin.clone());
    drop(stdin_slot); // release the lock before spawning tasks

    update(app, |v| {
        v.agent = AgentView {
            phase: "starting".into(),
            ..AgentView::default()
        }
    });

    // Reader task: handle every line playitd prints. It only keeps a `Weak`
    // reference to stdin (one that doesn't keep the pipe open); otherwise
    // `stop()` dropping our handle wouldn't close the pipe.
    let stdin = Arc::downgrade(&stdin);
    let app_for_reader = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Err(e) = handle_message(&app_for_reader, &stdin, &msg).await {
                log::warn!("playit: {e:#}");
            }
        }
    });

    // Monitor task: when playitd exits, clear the state and tell the UI.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let status = child.wait().await;
        app.state::<PlayitState>().stdin.lock().await.take();
        let error = match status {
            Ok(s) if s.success() => None,
            Ok(s) => Some(format!("the tunnel agent stopped unexpectedly ({s})")),
            Err(e) => Some(format!("lost track of the tunnel agent: {e}")),
        };
        update(&app, |v| {
            v.agent = AgentView {
                phase: if error.is_some() { "error" } else { "stopped" }.into(),
                error,
                ..AgentView::default()
            }
        });
    });
    Ok(())
}

async fn handle_message(
    app: &AppHandle,
    stdin: &std::sync::Weak<tokio::sync::Mutex<ChildStdin>>,
    msg: &Value,
) -> Result<()> {
    let data = &msg["data"];
    let lifecycle = match msg["message_kind"].as_str() {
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
            return Ok(());
        }
        // The subscribe response includes a snapshot of the current state.
        Some("response") => &data["response"]["data"]["snapshot"]["lifecycle"],
        Some("event") if data["event"]["type"] == "lifecycle" => &data["event"]["data"],
        _ => return Ok(()), // stats, logs and status aren't needed
    };
    if lifecycle.is_object() {
        let agent = lifecycle_to_view(lifecycle);
        update(app, |v| v.agent = agent);
        reconcile(app);
    }
    Ok(())
}

/// Turn playit's `AgentLifecycle` (`{"state": ..., "data": ...}`) into our view.
fn lifecycle_to_view(lifecycle: &Value) -> AgentView {
    let phase = lifecycle["state"].as_str().unwrap_or("unknown").to_string();
    let data = &lifecycle["data"];
    let str_field = |v: &Value| v.as_str().map(str::to_string);

    match phase.as_str() {
        "running" => AgentView {
            phase,
            account_status: str_field(&data["account_status"]),
            tunnels: data["tunnels"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| TunnelView {
                    id: t["id"].as_str().unwrap_or_default().into(),
                    address: t["display_address"].as_str().unwrap_or_default().into(),
                    // "127.0.0.1:25565" → 25565
                    port: t["destination"]
                        .as_str()
                        .and_then(|d| d.rsplit(':').next())
                        .and_then(|p| p.parse().ok()),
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
        _ => AgentView {
            error: str_field(&data["message"]),
            phase,
            ..AgentView::default()
        },
    }
}

/// Stop playitd by closing its stdin (it exits on its own).
pub async fn stop(app: &AppHandle) {
    app.state::<PlayitState>().stdin.lock().await.take();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_tunnels_from_lifecycle() {
        let lifecycle = json!({
            "state": "running",
            "data": {
                "account_status": "ready",
                "tunnels": [{
                    "id": "abc",
                    "display_address": "cool-name.gl.joinmc.link",
                    "destination": "127.0.0.1:25566",
                    "is_disabled": false
                }],
                "notices": []
            }
        });
        let view = lifecycle_to_view(&lifecycle);
        assert_eq!(view.phase, "running");
        assert_eq!(view.tunnels[0].port, Some(25566));
        assert_eq!(view.tunnels[0].address, "cool-name.gl.joinmc.link");
    }

    #[test]
    fn makes_tunnel_names() {
        assert_eq!(
            tunnel_name("Survival with friends"),
            "Survival with friends"
        );
        assert_eq!(tunnel_name("Été ☀ 2026"), "t  2026");
        assert_eq!(tunnel_name("☀☀"), "Minecraft server");
    }
}
