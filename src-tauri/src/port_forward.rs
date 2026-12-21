//! Port forwarding: open a server's port on the router with UPnP while the
//! server runs, and close it again when it stops.
//!
//! - **UPnP.** We find the router (`igd-next`), ask for its public IP and map
//!   the server's TCP port to this computer. Mappings have a lease, renewed
//!   while the server runs, so a crash doesn't leave the port open for long.
//! - **Can't work.** If the router's own "public" IP is a private or CGNAT
//!   address, another router or the ISP sits in front of it and nothing we do
//!   here makes the server reachable. The UI then suggests playit.gg.
//! - **Manual.** If no router answers (UPnP off or unsupported), the UI shows
//!   what to set up by hand. Then we look up the public IP through ipify.org,
//!   so the address can still be shown.
//! - **Checking from outside** (only when the user asks): mcsrvstat.us tries
//!   to reach the server like a player would.
//! - **Windows Firewall** can still block players; we can add an inbound rule
//!   for the port (one admin prompt).

use std::collections::{BTreeMap, HashMap};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result, anyhow};
use igd_next::aio::Gateway;
use igd_next::aio::tokio::{Tokio, search_gateway};
use igd_next::{AddPortError, PortMappingProtocol, SearchOptions};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::download::http;
use crate::manager::{ServerManager, Status};
use crate::store::{ServerConfig, ServerStore, Sharing};

const EVENT: &str = "port-forward-update";
/// How long the router keeps a mapping unless we renew it.
const LEASE: Duration = Duration::from_secs(60 * 60);
const RENEW_EVERY: Duration = Duration::from_secs(20 * 60);
const SEARCH_TIMEOUT: Duration = Duration::from_secs(4);

/// How port forwarding is going for one running server.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardView {
    /// "checking", "open" (UPnP mapped it), "manual" (set it up by hand),
    /// "blocked" (can't work on this network) or "error".
    pub phase: &'static str,
    /// The address players outside use (once known).
    pub public_ip: Option<String>,
    /// This computer on the local network: what the router forwards to.
    pub local_ip: Option<String>,
    /// The router's own outside address, when it's not a public one.
    pub router_ip: Option<String>,
    pub detail: Option<String>,
}

impl ForwardView {
    fn new(phase: &'static str) -> Self {
        ForwardView {
            phase,
            public_ip: None,
            local_ip: None,
            router_ip: None,
            detail: None,
        }
    }
}

struct Mapping {
    port: u16,
    gateway: Gateway<Tokio>,
    /// Renews the lease. `None` on routers that only allow mappings without
    /// an end: those stay until we remove them.
    renew: Option<tauri::async_runtime::JoinHandle<()>>,
}

/// What the UI gets.
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortForwardView {
    /// By server id; only servers that are running with port forwarding.
    pub servers: BTreeMap<String, ForwardView>,
    /// The public IP from the last time we learned it, so the address still
    /// shows after the server stops. Not saved: home IPs change.
    pub last_public_ip: Option<String>,
}

#[derive(Default)]
pub struct PortForwardState {
    view: Mutex<PortForwardView>,
    mappings: tokio::sync::Mutex<HashMap<String, Mapping>>,
    reconciling: tokio::sync::Mutex<()>,
}

fn set_view(app: &AppHandle, id: &str, view: Option<ForwardView>) {
    let state = app.state::<PortForwardState>();
    let all = {
        let mut all = state.view.lock().unwrap();
        match view {
            Some(view) => {
                if view.public_ip.is_some() {
                    all.last_public_ip.clone_from(&view.public_ip);
                }
                all.servers.insert(id.to_string(), view)
            }
            None => all.servers.remove(id),
        };
        all.clone()
    };
    let _ = app.emit(EVENT, all);
}

pub fn current_view(app: &AppHandle) -> PortForwardView {
    app.state::<PortForwardState>().view.lock().unwrap().clone()
}

// ---- Keeping the router in step with the servers ----------------------------

/// Open ports for running port-forwarding servers and close the rest. Cheap
/// when nothing changed; runs in the background, one at a time.
pub fn reconcile(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<PortForwardState>();
        let _guard = state.reconciling.lock().await;
        if let Err(e) = reconcile_now(&app).await {
            log::warn!("port forwarding: {e:#}");
        }
    });
}

async fn reconcile_now(app: &AppHandle) -> Result<()> {
    let servers = app.state::<ServerStore>().list().await?;
    let active: HashMap<String, Status> = app
        .state::<ServerManager>()
        .all()
        .await
        .into_iter()
        .map(|r| (r.id, r.status))
        .collect();
    let wanted: Vec<&ServerConfig> = servers
        .iter()
        .filter(|s| s.sharing == Some(Sharing::PortForward))
        .filter(|s| matches!(active.get(&s.id), Some(Status::Starting | Status::Running)))
        .collect();

    // Close what's no longer wanted (stopped, deleted, or shared differently).
    let state = app.state::<PortForwardState>();
    let stale: Vec<String> = {
        let mappings = state.mappings.lock().await;
        let view = state.view.lock().unwrap();
        mappings
            .keys()
            .chain(view.servers.keys())
            .filter(|id| !wanted.iter().any(|s| &s.id == *id))
            .cloned()
            .collect()
    };
    for id in stale {
        close(app, &id).await;
    }

    // Open what's new. A server that already has a result (open, manual,
    // blocked...) isn't tried again until it restarts or the user asks.
    for server in wanted {
        let known = state.view.lock().unwrap().servers.contains_key(&server.id);
        if !known {
            open(app, server).await;
        }
    }
    Ok(())
}

/// Try again for one server ("Check again" in the UI).
pub fn retry(app: &AppHandle, id: &str) {
    let app = app.clone();
    let id = id.to_string();
    tauri::async_runtime::spawn(async move {
        {
            let state = app.state::<PortForwardState>();
            let _guard = state.reconciling.lock().await;
            close(&app, &id).await;
        }
        reconcile(&app);
    });
}

/// Remove every mapping (when the app quits).
pub async fn close_all(app: &AppHandle) {
    let ids: Vec<String> = {
        let state = app.state::<PortForwardState>();
        state.mappings.lock().await.keys().cloned().collect()
    };
    for id in ids {
        close(app, &id).await;
    }
}

async fn close(app: &AppHandle, id: &str) {
    let mapping = app
        .state::<PortForwardState>()
        .mappings
        .lock()
        .await
        .remove(id);
    if let Some(mapping) = mapping {
        if let Some(renew) = mapping.renew {
            renew.abort();
        }
        if let Err(e) = mapping
            .gateway
            .remove_port(PortMappingProtocol::TCP, mapping.port)
            .await
        {
            log::warn!(
                "port forwarding: could not close port {}: {e}",
                mapping.port
            );
        }
    }
    set_view(app, id, None);
}

async fn open(app: &AppHandle, server: &ServerConfig) {
    set_view(app, &server.id, Some(ForwardView::new("checking")));
    let view = match try_upnp(app, server).await {
        Ok(view) => view,
        Err(e) => {
            let mut view = ForwardView::new("error");
            view.detail = Some(format!("{e:#}"));
            view
        }
    };
    set_view(app, &server.id, Some(view));
}

async fn try_upnp(app: &AppHandle, server: &ServerConfig) -> Result<ForwardView> {
    let Some(IpAddr::V4(local_ip)) = crate::sharing::lan_ip() else {
        let mut view = ForwardView::new("error");
        view.detail = Some("This computer isn't connected to a network".into());
        return Ok(view);
    };
    let local = Some(local_ip.to_string());

    // Ask on the network this computer uses to reach the internet.
    let mut search = SearchOptions::default();
    search.timeout = Some(SEARCH_TIMEOUT);
    search.single_search_timeout = Some(SEARCH_TIMEOUT);
    search.bind_addr = SocketAddr::new(IpAddr::V4(local_ip), 0);
    let gateway = match search_gateway(search).await {
        Ok(gateway) => gateway,
        Err(_) => {
            return Ok(manual(
                local,
                "Your router didn't answer. UPnP is probably turned off.",
            )
            .await);
        }
    };

    let router_ip = match gateway.get_external_ip().await {
        Ok(ip) => ip,
        Err(e) => {
            return Ok(manual(
                local,
                &format!("Your router didn't say its public address ({e})"),
            )
            .await);
        }
    };
    if !is_public(router_ip) {
        let mut view = ForwardView::new("blocked");
        view.local_ip = local;
        view.router_ip = Some(router_ip.to_string());
        return Ok(view);
    }

    let target = SocketAddr::new(IpAddr::V4(local_ip), server.port);
    let description = format!("Faber: {}", ascii_name(&server.name));
    let lease = match map(
        &gateway,
        server.port,
        target,
        LEASE.as_secs() as u32,
        &description,
    )
    .await
    {
        Ok(()) => Some(LEASE),
        Err(AddPortError::OnlyPermanentLeasesSupported) => {
            map(&gateway, server.port, target, 0, &description)
                .await
                .map_err(|e| add_port_error(e, server.port))?;
            None
        }
        Err(AddPortError::ActionNotAuthorized | AddPortError::RequestError(_)) => {
            return Ok(manual(local, "Your router refused to open the port automatically.").await);
        }
        Err(e) => return Err(add_port_error(e, server.port)),
    };

    // Renew the lease while the server runs.
    let renew = lease.map(|_| {
        let gateway = gateway.clone();
        let port = server.port;
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(RENEW_EVERY).await;
                if let Err(e) =
                    map(&gateway, port, target, LEASE.as_secs() as u32, &description).await
                {
                    log::warn!("port forwarding: could not renew port {port}: {e}");
                }
            }
        })
    });
    app.state::<PortForwardState>()
        .mappings
        .lock()
        .await
        .insert(
            server.id.clone(),
            Mapping {
                port: server.port,
                gateway,
                renew,
            },
        );

    let mut view = ForwardView::new("open");
    view.public_ip = Some(router_ip.to_string());
    view.local_ip = local;
    Ok(view)
}

async fn map(
    gateway: &Gateway<Tokio>,
    port: u16,
    target: SocketAddr,
    lease_secs: u32,
    description: &str,
) -> Result<(), AddPortError> {
    gateway
        .add_port(
            PortMappingProtocol::TCP,
            port,
            target,
            lease_secs,
            description,
        )
        .await
}

fn add_port_error(e: AddPortError, port: u16) -> anyhow::Error {
    match e {
        AddPortError::PortInUse => anyhow!(
            "Another device on your network already uses port {port}. Turn that off, or use \
             playit.gg"
        ),
        other => anyhow!("Your router couldn't open the port ({other})"),
    }
}

/// UPnP didn't work: the user can forward the port by hand. Look up the
/// public IP so the address and the instructions are complete.
async fn manual(local_ip: Option<String>, why: &str) -> ForwardView {
    let mut view = ForwardView::new("manual");
    view.local_ip = local_ip;
    view.detail = Some(why.into());
    view.public_ip = public_ip().await.ok().map(|ip| ip.to_string());
    view
}

async fn public_ip() -> Result<IpAddr> {
    let text = http()
        .get("https://api.ipify.org")
        .timeout(Duration::from_secs(5))
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    text.trim().parse().context("ipify.org sent no IP address")
}

/// Router descriptions are short and ASCII.
fn ascii_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_graphic() || *c == ' ')
        .take(30)
        .collect()
}

/// Reachable from the internet, i.e. not private, CGNAT, loopback, ...
fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let cgnat = ip.octets()[0] == 100 && (ip.octets()[1] & 0b1100_0000) == 64;
            !(ip.is_private()
                || cgnat
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_unspecified()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip == Ipv4Addr::new(0, 0, 0, 0))
        }
        IpAddr::V6(ip) => !(ip.is_loopback() || ip.is_unspecified()),
    }
}

// ---- Checking from outside --------------------------------------------------

/// Ask mcsrvstat.us whether a Minecraft server answers at `address` from the
/// internet. Only when the user asks: it tells that service the address.
pub async fn reachable(address: &str) -> Result<bool> {
    let url = format!("https://api.mcsrvstat.us/3/{address}");
    let reply: serde_json::Value = http()
        .get(url)
        .timeout(Duration::from_secs(20))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(reply["online"].as_bool().unwrap_or(false))
}

// ---- Windows Firewall -------------------------------------------------------

#[cfg(windows)]
fn rule_name(port: u16) -> String {
    format!("Faber (TCP {port})")
}

/// Whether we added a firewall rule for this port. `None`: not Windows.
#[cfg(windows)]
pub async fn firewall_allowed(port: u16) -> Option<bool> {
    let output = netsh()
        .args(["advfirewall", "firewall", "show", "rule"])
        .arg(format!("name={}", rule_name(port)))
        .output()
        .await
        .ok()?;
    Some(output.status.success())
}

#[cfg(not(windows))]
pub async fn firewall_allowed(_port: u16) -> Option<bool> {
    None
}

/// Add an inbound rule for the port. Windows asks for admin rights.
#[cfg(windows)]
pub async fn allow_through_firewall(port: u16) -> Result<()> {
    // PowerShell's Start-Process is the simplest way to run something as
    // admin and wait for it. Cancelling the prompt makes it throw.
    let netsh_args = format!(
        "advfirewall firewall add rule name=\"{}\" dir=in action=allow protocol=TCP localport={port} profile=any",
        rule_name(port)
    );
    let script = format!(
        "try {{ $p = Start-Process netsh -ArgumentList '{netsh_args}' -Verb RunAs -Wait -PassThru \
         -WindowStyle Hidden; exit $p.ExitCode }} catch {{ exit 1223 }}"
    );
    let mut cmd = tokio::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let status = cmd.status().await.context("could not start PowerShell")?;
    match status.code() {
        Some(0) => Ok(()),
        Some(1223) => Err(anyhow!(
            "Windows didn't get permission (the prompt was cancelled)"
        )),
        _ => Err(anyhow!(
            "Windows Firewall didn't accept the rule ({status})"
        )),
    }
}

#[cfg(not(windows))]
pub async fn allow_through_firewall(_port: u16) -> Result<()> {
    Err(anyhow!("only needed on Windows"))
}

#[cfg(windows)]
fn netsh() -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new("netsh");
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_public_addresses_apart() {
        for private in [
            "192.168.1.1",
            "10.0.0.5",
            "172.16.3.4",
            "100.64.0.1",
            "100.127.255.1",
        ] {
            assert!(!is_public(private.parse().unwrap()), "{private}");
        }
        for public in ["8.8.8.8", "100.128.0.1", "84.112.5.9"] {
            assert!(is_public(public.parse().unwrap()), "{public}");
        }
    }

    /// Finds the router and asks for its public address; maps nothing.
    /// `cargo test -- --ignored --nocapture probes_router`
    #[tokio::test]
    #[ignore = "needs a real network"]
    async fn probes_router() {
        let mut search = SearchOptions::default();
        search.timeout = Some(Duration::from_secs(10));
        if let Some(ip) = crate::sharing::lan_ip() {
            println!("searching from {ip}");
            search.bind_addr = SocketAddr::new(ip, 0);
        }
        let gateway = search_gateway(search)
            .await
            .expect("no UPnP router answered");
        let ip = gateway.get_external_ip().await.expect("no external ip");
        println!(
            "router {} says its public address is {ip} (public: {})",
            gateway.addr,
            is_public(ip)
        );
    }
}
