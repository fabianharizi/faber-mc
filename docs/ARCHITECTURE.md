# Faber: Architecture

A cross-platform desktop app for creating, running and sharing Minecraft servers without the command line. This file describes how the app is built today; [PLAN.md](PLAN.md) has the steps, what's done and what's next.

## Decisions

| Topic        | Decision                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------- |
| Platforms    | Windows, macOS, Linux (developed and tested on Windows; CI compile-checks macOS and Linux)      |
| Shell        | Tauri v2 (app id `com.fabermc.faber`)                                                           |
| Backend      | Rust 2024 (`tokio`, `reqwest` with rustls, `serde`, `anyhow`, `zip`/`tar`/`flate2`, `igd-next`) |
| Frontend     | React 19 + TypeScript + Vite, Tailwind v4, shadcn/ui (Radix), TanStack Query, React Router      |
| Tunnel       | playit.gg agent (`playitd`), bundled as a Tauri sidecar                                         |
| Server types | Vanilla, Paper, Fabric                                                                          |
| Add-ons      | Modrinth (mods, plugins, data packs)                                                            |
| Java         | Downloaded automatically (Eclipse Temurin JREs from Adoptium)                                   |
| After v1     | Bedrock crossplay (Geyser + Floodgate), Forge / NeoForge, scheduled backups, see PLAN.md        |
| Signing      | Ship unsigned at first (see PLAN.md, Step 7)                                                    |

## High-level structure

```
┌──────────────────────────── React UI ────────────────────────────┐
│ Server list · Create wizard · Import · Server tabs · Settings     │
│ (Overview, Console, Logs, Properties, Worlds, Mods/Plugins,      │
│  Players, Backups) · Tray menu                                   │
└────────────────▲─────────────────────────────────┬───────────────┘
        events   │ server-runtime, server-log,     │ commands
                 │ install-progress, playit-update,│ (invoke)
                 │ port-forward-update, ...        ▼
┌──────────────────────────── Rust core ───────────────────────────┐
│ ServerManager   ─ runs and supervises java processes, auto-restart│
│ install         ─ vanilla · paper · fabric server jars + Java    │
│ store/settings  ─ server.json per server, settings.json          │
│ playit / port_forward / sharing ─ how friends connect            │
│ players · logs · backups · worlds · addons · server_import       │
│ download        ─ HTTP with checksum verification and a cache    │
└──────────────────────────────────────────────────────────────────┘
```

Commands (`commands.rs`) are thin wrappers: they take what they need from Tauri's managed state (`ServerStore`, `ServerManager`, `SettingsStore`, playit / port-forward / backup state) and call into a module. Errors are `anyhow` inside and become `{ kind, message }` for the UI (`error.rs`); messages meant for the user are plain sentences.

The UI never polls for live state: the backend emits events and `src/api/events.ts` writes them into TanStack Query's cache.

## Project layout

```
faber/
├── src/                        # React frontend
│   ├── api/                    # servers.ts (types + invoke wrappers), queries.ts (TanStack Query hooks),
│   │                           # events.ts (backend events → query cache), errors.ts
│   ├── components/             # shared parts; ui/ = shadcn components
│   │   ├── server/             # server header, properties editor, security notice, whitelist dialog
│   │   └── sharing/            # method picker, playit / port forwarding / LAN dialogs
│   ├── lib/                    # formatting, log line parsing, art, links
│   └── pages/                  # ServerListPage, SettingsPage, create/ (wizard), server/ (one file per tab)
├── src-tauri/
│   ├── src/                    # one module per concern, flat:
│   │   ├── lib.rs              # setup: state, plugins, commands, tray, quitting cleanly
│   │   ├── commands.rs         # #[tauri::command] functions the UI calls
│   │   ├── store.rs            # server.json per server; settings.rs: settings.json
│   │   ├── manager.rs          # running servers, status, console, auto-restart
│   │   ├── log_parser.rs       # recognizes Done, joins/leaves, crash causes
│   │   ├── process_guard.rs    # servers die with the app (Job Object / PDEATHSIG / macOS watchdog)
│   │   ├── install.rs          # puts the right jar in place; mojang.rs, paper.rs, fabric.rs
│   │   ├── java.rs             # Java runtime downloads
│   │   ├── download.rs         # downloads with SHA-1 / SHA-256 checks
│   │   ├── properties.rs       # server.properties, keeping comments and order
│   │   ├── playit.rs           # playit.gg account, agent, one tunnel per server
│   │   ├── port_forward.rs     # UPnP, manual instructions, Windows Firewall rules
│   │   ├── sharing.rs          # LAN address
│   │   ├── players.rs          # whitelist, operators, bans
│   │   ├── logs.rs             # past logs and crash reports
│   │   ├── backups.rs          # zip backups and restore
│   │   ├── worlds.rs           # worlds: switch, create, import, export, delete
│   │   ├── addons.rs           # Modrinth search, install, updates, own files
│   │   ├── server_import.rs    # importing an existing server folder or .zip
│   │   ├── tray.rs             # tray icon and menu
│   │   ├── updater.rs          # update checks and installing (GitHub Releases)
│   │   └── system.rs, error.rs
│   ├── binaries/               # playitd sidecar per target triple (pnpm fetch:playit)
│   └── tauri.conf.json
├── scripts/                    # fetch-playit.mjs (sidecar), notices.mjs (third-party licenses)
├── .github/workflows/          # check.yml (every push), release.yml (installers on a v* tag)
└── docs/                       # ARCHITECTURE.md, PLAN.md, RELEASING.md, TROUBLESHOOTING.md, spikes/
```

Tauri plugins: single-instance (opening Faber again shows the running window), log (`faber.log` in the app log folder, also used by the web page for its errors), updater, autostart (open at login, with `--background` to start in the tray), opener (open folders and links), notification, dialog (file and folder pickers, called from Rust so the web page needs no extra permission).

## On-disk data

Everything lives in the app data folder from Tauri's path API (`%APPDATA%\com.fabermc.faber` on Windows). Logs go to the app log folder instead (`%LOCALAPPDATA%\com.fabermc.faber\logs` on Windows): `faber.log`, rotated at 2 MB.

```
<app-data>/
├── settings.json               # app settings (close to tray, default memory, back up before updating, update automatically)
├── servers/<uuid>/
│   ├── server.json             # Faber's config for the server (below)
│   └── …                       # the server's own files: server.jar, world/, server.properties,
│                               # plugins/ or mods/, logs/, ...
├── backups/<uuid>/<ms>-<kind>.zip   # manual, before-update, before-restore
├── runtimes/                   # Java runtimes, one per major version
├── cache/                      # Java downloads and jars/ (server jars, reused across servers)
├── imports/                    # a server .zip being imported (removed after import or cancel)
└── tunnel/playit.toml          # playit.gg secret key (never logged or shown)
```

The folder _is_ the server: deleting it deletes the server. `server.json` (camelCase, matching `src/api/servers.ts`):

```jsonc
{
  "id": "uuid",
  "name": "Survival with friends",
  "platform": "paper", // vanilla | paper | fabric
  "mcVersion": "26.3",
  "memoryMb": 4096,
  "port": 25565, // Faber writes server-port before each start
  "createdAt": 1797816283190, // ms since 1970
  "install": {
    // what's installed; reinstalled when mcVersion changes
    "mcVersion": "26.3",
    "javaMajor": 25,
    "jar": "server.jar",
    "details": "Paper build 277",
    "experimental": false,
    "recommendedJvmArgs": ["-XX:+UseG1GC", "…"],
  },
  "eulaAccepted": true, // only after the user agreed in the app
  "jvmArgs": null, // the user's own, or null for the defaults
  "banner": "grass",
  "icon": "grass",
  "lastStartedAt": 1797900000000,
  "sharing": "playit", // playit | portForward | lan
  "playitAddress": "name.joinmc.link",
  "playitTunnelId": "…", // tunnels are matched by id, never by port
  "firstStartCommands": [], // e.g. "op <owner>", run once after the first start
  "autoRestart": false,
  "startWithApp": false, // start this server when Faber opens
  "dismissedNotices": [],
}
```

## Installing servers

`install.rs` matches on the platform; there's no provider trait.

| Server type | Source                                                     | Checksum                |
| ----------- | ---------------------------------------------------------- | ----------------------- |
| Vanilla     | Mojang version manifest (`piston-meta.mojang.com`)         | SHA-1 from the manifest |
| Paper       | PaperMC "Fill" download API (v3)                           | SHA-256 from the API    |
| Fabric      | `meta.fabricmc.net` server launcher (runs the vanilla jar) | vanilla jar: SHA-1      |
| Java        | Adoptium API (Temurin JRE)                                 | SHA-256 from the API    |
| Add-ons     | Modrinth API v2                                            | SHA-1 from the API      |

- **Java version:** read from Mojang's manifest for the Minecraft version (Paper says its own). Runtimes are shared between servers.
- **HTTP etiquette:** every request uses the User-Agent `faber/<version>`, never personal details.
- A version change backs up the world first (a setting, on by default), then installs on the next start.

## Server process lifecycle

States: `Stopped → Installing → Starting → Running → Stopping → Stopped`, plus `Crashed`.

- Spawn `java -Xms/-Xmx … -jar server.jar nogui` with `tokio::process`, working directory = the server folder.
- **stdin:** console commands from the UI (and from Faber itself: whitelist, op, kick, save-off/save-all/save-on for backups).
- **stdout/stderr:** sent to the UI as `server-log` events and kept in a ring buffer. Paper's ANSI colors are stripped. `log_parser` detects `Done (` (→ Running), joins and leaves (online players), and crash causes (port in use, EULA, out of memory, wrong Java, broken mods or plugins), which `log_parser::diagnose` turns into a plain-language explanation.
- **Stop:** send `stop`, wait up to 30 s, then kill. Never kill first: that risks corrupting the world.
- **Auto-restart** (per server, off by default): after a crash, start again after 5 s; give up after 3 crashes in 10 minutes.
- **App exit:** stop all running servers cleanly, stop the playit agent and remove UPnP mappings. Closing the window hides it to the tray by default.
- **Orphan protection:** if the app crashes, its Java processes die too: a Job Object on Windows and `PR_SET_PDEATHSIG` on Linux. macOS needs a watchdog (Step 7).
- **Ports:** the next free port is assigned when creating a server and checked again before every start.
- **EULA:** an explicit dialog with a link to Mojang's EULA. `eula.txt` is written only after the user accepts.

## Sharing: how friends connect

Each server has a **sharing method**, picked with its pros and cons shown in the UI:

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

The default is **playit.gg**. Each method is its own module; `playit::reconcile` and `port_forward::reconcile` bring the world in line with the servers' settings whenever something changes (a server starts or stops, its method changes).

### playit.gg tunnel

- The agent (`playitd`, BSD-2-Clause) runs headless as a sidecar. One agent serves every shared server.
- **Linking an account:** Faber runs the claim flow over HTTP (`/claim/setup`, `/claim/exchange`). The user approves in the browser and Faber saves the secret key in `tunnel/playit.toml`. Disconnecting deletes the tunnels Faber made.
- **Tunnels:** created through playit's HTTP API with the secret. Each shared server gets its own tunnel, remembered by id in `server.json`. The API isn't officially documented; see `docs/spikes/playit.md`.

### Port forwarding

- **Automatic (UPnP)** with `igd-next`: the server's TCP port is mapped when it starts and removed when it stops or the app quits, with a one-hour lease renewed every 20 minutes, so a crash can't leave it open for long.
- **Detecting when it can't work:** if the router's external address is private or CGNAT (`100.64.0.0/10`, `10/8`, …), Faber says port forwarding won't work on this network and suggests playit.
- **Manual fallback:** step-by-step instructions with the exact values (local IP, port, protocol). The public IP comes from ipify.org, and "Test from the internet" asks mcsrvstat.us. Both run only when needed or asked.
- **Windows Firewall:** Faber offers to add the rule in advance (`netsh`, one admin prompt).

### Security defaults

Keep `online-mode=true`, make the whitelist easy to reach, and nudge users to turn it on when a server is shared (a notice above the address, which they can close). Any method that isn't LAN-only makes the server public.

## Looking after a server

- **Players** (`players.rs`): the whitelist, operators and bans from the server's JSON files, plus everyone who has joined. Changes go through console commands while the server runs (it rewrites the files itself) and edit the files while it's stopped. Names are checked with Mojang; cracked (offline-mode) servers use offline UUIDs.
- **Logs** (`logs.rs`): past sessions (`logs/*.log.gz`) and crash reports, with a diagnosis.
- **Backups** (`backups.rs`): a zip of the world folders, settings files, `mods/`, `plugins/` and `config/`, plus `faber-backup.json` (type, version, add-on list). A running server is backed up with `save-off` + `save-all flush` (waiting for "Saved the game"), then `save-on`. Restoring makes a backup first and switches the server back to the version it had then.
- **Worlds** (`worlds.rs`): a world is a folder with `level.dat`; Paper's `_nether`/`_the_end` folders belong to their world. The server plays the one in `level-name`. Imports (singleplayer saves, `.zip`) are built in a hidden folder and renamed into place.
- **Add-ons** (`addons.rs`): Modrinth search filtered to the server's loader and version (plugins: its whole release line). Installing checks the SHA-1 and adds required dependencies. Installed files are recognized by their SHA-1 for names, icons and updates. Turning one off renames it to `.disabled`. Own files are checked to be the right kind before they're copied in.
- **Importing a server** (`server_import.rs`): reads the type and version from an existing server's files and copies them into a new server, leaving out old jars and what the server software regenerates.

## Open risks

- playit's tunnel API isn't officially documented and may change.
- Port forwarding can't be fixed by the app on CGNAT networks or routers with UPnP turned off. The app detects that and says so instead of failing silently.
- Modrinth's data depends on authors: plugins are often marked for older versions only, so Faber matches the release line and shows what each was made for.
- Forge/NeoForge installs are fragile (installer output varies by version), which is why they come after v1.
- Unsigned builds trigger OS warnings, which goes against the "no hassle for players" goal.
