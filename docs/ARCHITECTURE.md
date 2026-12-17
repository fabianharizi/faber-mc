# Minecraft Server GUI: Architecture & Plan

A cross-platform desktop app for creating, running and sharing Minecraft servers without the command line.

## Decisions

| Topic        | Decision                                                                 |
| ------------ | ------------------------------------------------------------------------ |
| Platforms    | Windows, macOS, Linux                                                    |
| Shell        | Tauri v2                                                                 |
| Backend      | Rust (`tokio`, `reqwest`, `serde`, `sha1`/`sha2`, `zip`/`tar`)           |
| Frontend     | React + TypeScript + Vite                                                |
| Tunnel       | playit.gg agent (`playitd`), bundled as a Tauri sidecar                  |
| v1 platforms | Vanilla, Paper, Fabric                                                   |
| v1 extras    | Automatic Java downloads, Geyser + Floodgate toggle (Bedrock crossplay)  |
| Later        | Forge / NeoForge, Modrinth plugin/mod browser, backups, custom frp relay |

## High-level structure

```
┌──────────────────────── React UI ────────────────────────┐
│ Server list · Create wizard · Console · Settings · Tunnel│
└───────────────▲──────────────────────────┬───────────────┘
        events  │ (console lines, status,  │ commands
                │  download progress)      ▼ (invoke)
┌──────────────────────── Rust core ───────────────────────┐
│ ServerManager   ── spawns / supervises java processes    │
│ Providers       ── vanilla · paper · fabric (+ geyser)   │
│ JavaManager     ── downloads + caches Temurin runtimes   │
│ Downloader      ── HTTP + checksum verification + cache  │
│ Config          ── server.json, server.properties, eula  │
│ TunnelManager   ── runs playitd, claim flow, tunnels     │
└──────────────────────────────────────────────────────────┘
```

## Project layout

```
minecraft-server-gui/
├── src/                      # React frontend
│   ├── api/                  # typed wrappers around Tauri invoke/events
│   ├── components/
│   ├── pages/                # ServerList, ServerDetail, CreateServer, Settings
│   └── store/                # client state
├── src-tauri/
│   ├── src/
│   │   ├── main.rs
│   │   ├── commands.rs       # #[tauri::command] functions exposed to UI
│   │   ├── server/           # manager.rs, process.rs, log_parser.rs
│   │   ├── providers/        # mod.rs (trait), vanilla.rs, paper.rs, fabric.rs, geyser.rs
│   │   ├── java/             # runtime download + version resolution
│   │   ├── download.rs
│   │   ├── config/           # server.json, properties.rs, eula.rs
│   │   └── tunnel/           # playit.rs (sidecar + IPC), mod.rs (provider trait)
│   ├── binaries/             # playitd sidecars per target triple
│   └── tauri.conf.json
└── docs/
```

## On-disk data (app data dir from Tauri's path API)

```
<app-data>/
├── settings.json             # global app settings
├── servers/<uuid>/
│   ├── server.json           # our metadata (see below)
│   └── …                     # actual server files: jar, world/, server.properties, plugins|mods/
├── runtimes/java-<major>/    # downloaded JDK/JRE per major version
├── cache/downloads/          # jars by hash, reused across servers
└── tunnel/playit.toml        # playit agent secret (keep out of logs/UI)
```

`server.json`:

```jsonc
{
  "id": "uuid",
  "name": "Survival with friends",
  "platform": "paper", // vanilla | paper | fabric
  "mcVersion": "1.21.4",
  "build": "232", // paper build / fabric loader version, if relevant
  "javaMajor": 21, // resolved from Mojang manifest
  "memoryMb": 4096,
  "jvmArgs": [],
  "port": 25565,
  "bedrock": { "enabled": true, "port": 19132 },
  "sharing": {
    "method": "playit", // playit | portForward | lan
    "playit": { "javaTunnelId": null, "bedrockTunnelId": null },
    "portForward": { "mode": "upnp" }, // upnp | manual
  },
  "eulaAccepted": true,
  "createdAt": "…",
}
```

## Providers

A `Provider` trait resolves versions and installs the server into a folder:

```rust
trait Provider {
    async fn list_versions(&self) -> Result<Vec<McVersion>>;
    async fn install(&self, version: &str, dir: &Path, progress: ProgressSink) -> Result<LaunchSpec>;
}
// LaunchSpec = which jar to run + any extra args
```

| Provider         | Source                                                   | Checksum                        |
| ---------------- | -------------------------------------------------------- | ------------------------------- |
| Vanilla          | Mojang version manifest (`piston-meta.mojang.com`)       | SHA-1 from manifest             |
| Paper            | PaperMC downloads API (Fill v3; verify current endpoint) | SHA-256 from API                |
| Fabric           | `meta.fabricmc.net` server launcher jar                  | none published, so pin versions |
| Geyser/Floodgate | `download.geysermc.org` (spigot / fabric builds)         | SHA-256 from API                |

Fabric + Geyser also needs the **Fabric API** mod (from Modrinth).

**Java version:** always read `javaVersion.majorVersion` from the Mojang manifest for the MC version. That applies to Paper and Fabric too. Download Temurin through the Adoptium API (SHA-256 verified).

**HTTP etiquette:** PaperMC and Modrinth want a descriptive User-Agent. Use the app name, version and project URL, never personal details.

## Server process lifecycle

States: `Stopped → Installing → Starting → Running → Stopping → Stopped` (+ `Crashed`).

- Spawn `java -Xms/-Xmx … -jar server.jar nogui` with `tokio::process`, working dir = server folder.
- **stdin**: console commands typed in the UI.
- **stdout/stderr**: streamed to the UI as events and kept in a ring buffer. `log_parser` detects:
  - `Done (` → Running
  - player join and leave
  - port-in-use and other crash causes
- **Stop**: send `stop`, wait up to ~30 s, then kill. Never kill first, because that risks corrupting the world.
- **App exit**: gracefully stop all running servers.
- **Orphan protection**: if the app itself crashes, its Java processes must die too. Use a Job Object on Windows, `PR_SET_PDEATHSIG` on Linux, and a watchdog on macOS.
- **Ports**: assign the next free port automatically when creating a server, and check again before every start.
- **EULA**: show an explicit dialog with a link to Mojang's EULA. Write `eula.txt` only after the user accepts.

## Sharing: how friends connect

Each server has a **sharing method** that the user picks, with the pros and cons shown in the UI:

|                          | **playit.gg tunnel** (recommended)                                                      | **Port forwarding**                                                               | **Local network only**             |
| ------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------- |
| Who can join             | Anyone with the address                                                                 | Anyone with the address                                                           | Only devices on the same Wi-Fi/LAN |
| Your home IP             | Hidden                                                                                  | **Visible** to every player                                                       | Not exposed                        |
| Router setup             | None                                                                                    | Automatic (UPnP) if the router allows it, otherwise manual                        | None                               |
| Works on any network     | Yes, including mobile hotspots, dorms and ISPs that use CGNAT                           | **No.** It fails behind CGNAT, which is common, and on networks you don't control | Yes                                |
| Speed / ping             | Small extra delay (traffic goes through playit's relay)                                 | Best, because players connect directly                                            | Best                               |
| Depends on a third party | Yes: needs a playit.gg account (one-time claim), and if playit is down, sharing is down | No                                                                                | No                                 |
| Attack exposure          | DDoS hits playit's network, not your home                                               | DDoS and port scans hit your home connection directly                             | None                               |
| Address                  | Stable (e.g. `name.joinmc.link`)                                                        | Your public IP, which can change                                                  | Your local IP                      |

The default is **playit.gg**. Port forwarding sits under "Advanced", for users who want direct connections and know their network allows it.

### Port forwarding design

- **Automatic (UPnP):** use the `igd-next` crate to find the router and map the server port. That's TCP for Java, plus UDP for Bedrock when that's enabled. Mappings are added when the server starts and **removed when it stops**, so nothing stays open by accident. They use a lease time, so a crash doesn't leave them open forever either.
- **Detect when it can't work:** compare the router's external IP with the real public IP. If the router reports a private or CGNAT address (`100.64.0.0/10`, `10/8`, …), or the two differ, tell the user port forwarding won't work on this network and suggest playit.
- **Manual fallback:** if UPnP is off or unsupported, show step-by-step instructions with the exact values to enter (local IP, port, protocol), plus a "Check again" button.
- **OS firewall:**
  - **Windows:** Windows asks the first time Java opens a port. Offer to create the firewall rule in advance; this shows one admin (UAC) prompt.
  - **macOS:** macOS shows its own firewall prompt.
  - **Linux:** usually nothing to do.
- **Reachability test (optional):** ask an outside service to connect back to the public address. Get the user's consent first, because that service sees their IP.
- **Address:** show `public-ip:port` with a copy button and a note that home IPs can change. Dynamic DNS support is a possible later addition.

### playit.gg tunnel

What's confirmed so far:

- The agent is open source (BSD-2-Clause; double-check LICENSE.txt before shipping). Builds exist for Windows x64, macOS (universal) and Linux x64/arm64.
- `playitd --ipc stdio --secret-path <file>` runs headless and is controlled through newline-delimited JSON over stdio. That fits a Tauri sidecar well.
- Setup uses a one-time claim: the user opens a link in the browser and approves.

What's not confirmed yet, so spike it before building the UI:

- Whether guest accounts work, or whether a playit account is required.
- **Creating tunnels from code.** playit's HTTP API is used by community tools with the agent secret, but it isn't officially documented and its schema has changed before.
  - Plan A: create the TCP (Java) and UDP (Bedrock) tunnels through the API.
  - Plan B: open playit's dashboard so the user creates them there, then let the app read the tunnels back.

### Common interface

All methods sit behind one `SharingMethod` trait: `start(server) → Vec<PublicAddress>`, `stop(server)`, `status()`, `preflight() → Result<(), Problem>`. playit, UPnP/manual port forwarding and LAN-only each implement it, and frp or other options can be added later.

**Security defaults apply to every method:** keep `online-mode=true`, make the whitelist easy to reach, and nudge users to turn it on when they first share a server. Any method that isn't LAN-only makes the server public.

## Milestones

The detailed tasks and "done when" checks for each step are in [PLAN.md](PLAN.md).

**Signing decision:** ship unsigned at first. Apply to SignPath Foundation (free for open source) for Windows. Pay for Apple notarization once there's a real user base. Linux needs no signing.

0. **Spikes:** (a) the playit claim flow and creating a tunnel from code; (b) a Tauri sidecar plus spawning Java on all three operating systems.
1. **Skeleton:** Tauri + React app, data directory, create/list/delete servers (no running yet).
2. **Vanilla end-to-end:** Java manager, install, start/stop, live console, EULA dialog.
3. **Paper + Fabric providers**, plus a form editor for `server.properties`.
4. **Sharing:** a method picker with pros and cons, the playit tunnel (claim flow), port forwarding (UPnP + manual), LAN-only, and a copyable address.
5. **Bedrock toggle:** install Geyser + Floodgate (+ Fabric API), and add a UDP tunnel.
6. **Release work:** installers, auto-updater, code signing.
   - macOS notarization needs an Apple Developer account (~$99/yr).
   - Windows signing avoids SmartScreen warnings.
7. **Later:** backups, Forge/NeoForge, Modrinth browser, custom frp relay.

## Open risks

- playit's tunnel API isn't officially documented and may change. The trait and Plan B mitigate this.
- Port forwarding can't be fixed by the app on CGNAT networks or routers with UPnP turned off. The app has to detect that and say so clearly instead of failing silently.
- Forge/NeoForge installs are fragile (installer output varies by version), which is why they come later.
- Unsigned builds trigger OS warnings, which goes against the "no hassle for players" goal.
