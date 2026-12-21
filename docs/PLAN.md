# Implementation Plan

Companion to [ARCHITECTURE.md](ARCHITECTURE.md). Each step ends with a **Done when** check. Don't start a step until the previous one passes.

---

## Step 0: Foundations & spikes

Goal: answer the risky questions before building UI on top of them.

### 0.1 Tooling

- Install Rust (`rustup`), Node.js LTS, and a package manager (pnpm or npm).
- Install the Tauri prerequisites for each platform:
  - **Windows:** MSVC Build Tools + WebView2 (WebView2 ships with Windows 10/11)
  - **macOS:** Xcode Command Line Tools
  - **Linux:** `webkit2gtk-4.1`, `libayatana-appindicator`, `librsvg` and related packages
- Testing on all three OSes: develop on Windows, and use GitHub Actions to build and smoke-test on macOS and Linux. A Linux VM helps with manual testing.

### 0.2 Project scaffold

- `git init` and add a `.gitignore`.
- `create-tauri-app` with the React + TypeScript (Vite) template.
- Set the app identifier, name and window size in `tauri.conf.json`.
- Set up lint and formatting: ESLint + Prettier for the frontend, `rustfmt` + `clippy` for the backend.

### 0.3 Spike A: run a Minecraft server from Rust

- A Tauri command that:
  1. Downloads the Mojang version manifest, picks one version and downloads `server.jar` (SHA-1 verified).
  2. Downloads the matching Temurin JRE through the Adoptium API (SHA-256 verified) and extracts it.
  3. Writes `eula.txt` after a confirmation button in the UI.
  4. Spawns Java, streams stdout to the UI as events, and accepts console input.
  5. Stops the server cleanly with `stop`.
- Bare-bones UI: a log box, an input field and Start/Stop buttons.

### 0.4 Spike B: playit.gg

- Download `playitd` for the current OS and run `playitd --ipc stdio --secret-path …`.
- Walk through the claim flow and write down what the user has to do. Can they claim as a guest?
- Log the IPC messages (hello, status, subscribe) to learn the protocol.
- Try creating a TCP and a UDP tunnel through the HTTP API using the agent secret.
- Connect a real Minecraft client through the tunnel to the server from Spike A.
- Write the results to `docs/spikes/playit.md`. Decide between Plan A (tunnels created by the app through the API) and Plan B (user creates them on the playit dashboard).

### 0.5 Sidecar + CI

- Register `playitd` as a Tauri sidecar (`externalBin`, one binary per target triple). ✅
- `pnpm fetch:playit` downloads a pinned, checksum-verified `playitd` (Windows for now). ✅
- A GitHub Actions **check** on every push and pull request:
  - **Windows, macOS, Linux:** type-check and build the frontend, then `cargo clippy` the backend. It only compiles; nothing is tested on macOS or Linux yet.
  - **Linux only:** ESLint, Prettier and `rustfmt` (the results are the same on every OS).
  - On macOS and Linux an empty placeholder stands in for `playitd`, because the real binaries for them come in Step 7.

**Platform decision:** develop and test on Windows only for now. CI makes sure the code keeps compiling on macOS and Linux. Real support for them (agent binaries, testing, installers) is part of Step 7.

**Done when:**

- Spikes A and B work on Windows. ✅
- The CI check passes on all three OSes.
- `docs/spikes/playit.md` records the tunnel decision. ✅

---

## Step 1: App skeleton

- Data directory layout: `servers/`, `runtimes/`, `cache/`, `tunnel/`.
- `settings.json` for global settings, `server.json` per server, with the shared types kept in one place.
- Rust: `ServerStore` with create, list, get, update and delete.
- Frontend:
  - Routing with pages for the server list, server detail, create wizard and settings.
  - A typed API layer around `invoke` and `listen`.
  - TanStack Query for backend data, and a small store (Zustand) for UI state.
- Choose a UI kit (shadcn/ui + Tailwind is a good default) and add a dark theme.
- Error handling: Rust errors are serialized to the UI and shown as toasts.

**Done when:** you can create, rename and delete servers in the UI (nothing runs yet), and they're still there after restarting the app. ✅

**Notes from building it:** Zustand and a global `settings.json` aren't needed yet. The theme is stored in the webview's localStorage. They come back when something needs them. The Step 0 experiments live on a temporary **Dev** page until Steps 2 and 4 replace them.

---

## Step 2: Vanilla end-to-end

- **`Downloader`:** a shared cache keyed by hash, checksum verification, progress events and retry.
- **`JavaManager`:**
  - Read the required major Java version from the Mojang manifest.
  - Download and cache it per major version.
  - Handle macOS's `Contents/Home` folder layout.
- **`VanillaProvider`:** list versions (releases, with snapshots behind a toggle) and install.
- **`ServerManager`:**
  - The state machine (Stopped → Installing → Starting → Running → Stopping, plus Crashed).
  - A buffer that keeps recent log lines.
  - Graceful stop with a timeout before killing the process.
- **Orphan protection:** Job Object on Windows, `PR_SET_PDEATHSIG` on Linux, and a watchdog on macOS.
- **Log parser:** detect the server being ready (`Done (`), player join and leave, and "port in use".
- **Ports:** assign a free one automatically and check it again before every start.
- **EULA:** a dialog with a link to Mojang's EULA.
- **UI:**
  - Create wizard: name → version → RAM → create.
  - Detail page: status, console and player list.
- **Closing the app:** prompt the user if servers are still running, then stop them all cleanly.

**Done when:** a brand-new user can create a Vanilla server and join it from Minecraft on `localhost` without installing Java and without touching a terminal. ✅

**Notes from building it:**

- Minecraft 26.x writes joins and leaves as `System chat: <name> joined the game`. The log parser accepts both that and the older format.
- macOS orphan protection (the watchdog) moved to Step 7, with the rest of the macOS work.
- Added beyond the plan: a tray icon. Closing the window hides the app to the tray so servers keep running; Settings has a switch to make closing quit instead. That setting lives in `settings.json`, the first global setting the Rust side needs.
- The Dev page now only holds the playit tunnel test, until Step 4.

---

## Step 3: Paper, Fabric & server settings

- **`PaperProvider`:** use the PaperMC downloads API, check the current endpoint first, and verify downloads with SHA-256.
- **`FabricProvider`:** download the server launcher jar from Fabric's meta API, with loader and installer version selection.
- Wizard: add a platform step (Vanilla, Paper or Fabric). Versions are filtered by what each platform supports.
- **`server.properties` editor:**
  - Parse it while keeping comments, line order and unknown keys.
  - A form for common settings: MOTD, gamemode, difficulty, max players, whitelist, PvP, view distance, `online-mode`.
  - An "Advanced" view showing all keys.
- RAM slider plus optional custom JVM arguments, with sensible defaults (Aikar's flags for Paper).
- Open the server folder in the system file manager.
- Upgrade a server's version, with a warning to take a backup first.

**Done when:** you can create, configure and play on Vanilla, Paper and Fabric servers for several Minecraft versions, including ones that need Java 8, 17 and 21+. ✅

**Notes from building it:**

- PaperMC's current API is "Fill" v3 (`fill.papermc.io/v3`). It also gives the minimum Java version and recommended JVM flags for each Minecraft version, so the app uses those instead of hard-coding Aikar's flags. The newest stable build is preferred; versions that only have experimental builds (common right after a Minecraft release) get one, labeled as such.
- Fabric publishes no checksum for its launcher jar. The app puts Mojang's checksum-verified `server.jar` next to it, so only the small launcher is unverified, and its cache name pins the exact loader and installer versions.
- The loader and installer versions are picked automatically (newest stable). A picker can come later if mod users ask for it.
- `gamemode` in server.properties only applies to new players. The editor explains this, adds `force-gamemode`, and offers to switch online players right away.
- On 1.21.9+ PvP is a game rule, not a property, so the PvP field only shows when the file has it.

### Between Step 3 and Step 4: redesign and polish ✅

- The whole UI was rebuilt from the Claude Design files (dark only): app shell, server list, server page with tabs, console, a custom window bar, and styled scrollbars.
- **Create wizard** in four steps: basics (name, version, icon, banner, software), gameplay (game mode, difficulty, memory, world type, seed), players (owner made operator on first start, whitelist, cracked players) and sharing (the method is saved in `server.json` as `sharing`; nothing is set up yet).
- **Properties tab:** grouped Simple view with each real key shown, an All keys view, a restart banner, and the memory/Java and version settings at the bottom.
- **App settings:** close behavior, default memory for new servers, downloaded Java runtimes (remove unused ones). Settings that need later steps are shown disabled.
- **Name:** the app is **Faber** (ID `com.fabermc.faber`, repo `faber-mc`), with its own logo, and a white tray icon on dark taskbars.
- **Tray menu:** each server with Start/Stop and Open, Stop all, servers folder, Settings, Quit.
- The window behaves like an app: no browser right-click menu, no text selection outside fields, the address and the console, and no browser shortcuts (reload, print, find...).

---

## Step 4: Sharing (playit.gg tunnel, port forwarding, LAN)

See "Sharing" in ARCHITECTURE.md for the comparison table the UI is based on.

Already in place: the create wizard asks for the method and saves it in `server.json` (`sharing`: `playit`, `portForward` or `lan`), and the bottom bar of the server page has the address slot ("Not shared yet").

### 4.1 Method picker

- A `SharingMethod` trait, with the setting stored per server in `server.json`.
- A "How will friends connect?" picker on the server page: three cards (playit.gg, port forwarding, local network only). Each card has a short pros/cons list, and a "Recommended" badge on playit.
- Switching methods while the server is running: stop the old method and start the new one, without restarting the server.

### 4.2 playit.gg tunnel

- Start `playitd` as a sidecar on demand, and keep it running while any server that uses playit is running.
- **First-time setup:**
  - Show the claim link and open it in the browser.
  - Wait for the claim to finish.
  - Store the secret file safely.
- Make sure a TCP tunnel to that server's port exists (Plan A or B from Step 0).
- Show the tunnel status (connecting, online, error) with clear error messages.

### 4.3 Port forwarding

- **UPnP** (`igd-next`): map the port on start, remove it on stop, and use a lease time.
- **CGNAT / unsupported-router detection:** if forwarding can't work on this network, say so clearly and offer to switch to playit.
- **Manual mode:** step-by-step instructions with the exact values (local IP, port, TCP/UDP) and a "Check again" button.
- **Windows:** an optional "Allow through firewall" button (one admin prompt).
- **Optional reachability test** through an outside service, after asking for consent.
- **Address:** show `public-ip:port`, with a note that home IPs can change.

### 4.4 Local network only

- Show the LAN address (`192.168.x.x:port`). Don't touch the router or start a tunnel.

### 4.5 Shared for all methods

- The address shown with a copy button.
- **Security nudges:**
  - Warn if `online-mode=false`.
  - Offer to turn the whitelist on the first time a server is shared publicly.
  - Add a simple whitelist manager.

**Done when:**

- With playit, a friend on another network can join with only the copied address, and the owner did nothing on their router or in a terminal.
- With port forwarding on a UPnP-capable router, the same works with a direct connection.
- On a network where port forwarding can't work, the app says so and offers playit.

✅

**Notes from building it:**

- No `SharingMethod` trait in the end: playit.gg (`playit.rs`) and port forwarding (`port_forward.rs`) each keep themselves in step with the running servers (`reconcile`, called on every status change), and LAN needs no setup at all.
- Each server remembers its playit.gg tunnel ID, never matching tunnels by port. Deleting a server deletes its tunnel; disconnecting deletes all of Faber's tunnels (a new link gets a new agent anyway).
- UPnP mappings use a one-hour lease renewed every 20 minutes, and are removed when the server stops or the app quits.
- The public IP for manual port forwarding comes from ipify.org; the "Test from the internet" button asks mcsrvstat.us. Both only run when needed or asked.
- The whitelist is edited in `whitelist.json` directly (UUIDs from Mojang, or offline UUIDs for cracked servers), then a running server is told to reload it.

---

## Step 5: Players, logs and backups

These turn "a server that runs" into "a server you can look after" without the console.

### 5.1 Players tab

- Online players from the log parser, plus the whitelist, operators and bans from the server's JSON files.
- Add by username, with a Mojang name lookup (and the offline UUID when `online-mode=false`).
- Row actions: kick, ban, make or remove operator, remove from the whitelist.
- While the server runs, use console commands (`whitelist add`, `op`, `kick`, `ban`) so changes apply right away; otherwise edit the files.

### 5.2 Logs tab

- Past sessions from `logs/` and `crash-reports/`, with a viewer that has filters and search.
- A plain-language summary for the crash causes the log parser detects: port in use, out of memory, wrong Java version, a broken mod or plugin.

### 5.3 Backups

- Manual backup (a zip of the world folders and the server's settings files), list, delete and restore.
- An automatic backup before every Minecraft version change (the "Back up before updating a server" setting).
- Scheduled backups and retention limits can come after v1.

### 5.4 Keeping servers up

- Optional automatic restart after a crash, with a limit so a server that crashes on start doesn't loop forever.

**Done when:** an owner can manage who joins, find out why a server crashed, and restore yesterday's world, all without the console or the file manager.

✅

**Notes from building it:**

- Player changes go through console commands while the server runs (it rewrites the JSON files itself; we wait for the file to change), and edit the files while it's stopped. Names are checked with Mojang first, since a running server only says "That player does not exist" in its console.
- Paper colors its console output with ANSI codes even in a pipe; the log parser strips them, or joins weren't seen.
- Backups also hold `mods/`, `plugins/`, `config/` and Paper's `.yml` files, plus `faber-backup.json` (server type, version, mod/plugin list). Restoring switches the server back to that version; the jar itself isn't backed up and is installed again on the next start.
- A running server is backed up with `save-off` + `save-all flush`, waiting for "Saved the game" (through a broadcast of console lines), then `save-on`.
- Auto-restart starts the server through an internal event handled in `lib.rs`: calling `start` from the crash handler would make `start` depend on itself.

---

## Step 6: Worlds, add-ons and importing servers

The last two server tabs, so a server can be more than one vanilla world, and a way to bring in servers people already have.

### 6.1 Worlds tab

- Every world in the server's folder (a folder with `level.dat`; Paper's `_nether` and `_the_end` folders count as part of their world), with its size and when it was last saved.
- Switch the world the server plays (`level-name`), or make a new one with a name, type and seed.
- Import a singleplayer world from the Minecraft launcher's `saves` folder, or a world from a `.zip`.
- Download a world as a `.zip` into the Downloads folder (works while it runs, like a backup).
- Delete worlds the server doesn't play.

### 6.2 Mods, plugins and data packs (Modrinth)

- The tab is named after what the server runs: Mods (Fabric), Plugins (Paper) or Data packs (Vanilla).
- Browse and search Modrinth, filtered to the server's loader and Minecraft version (and to mods that work on a server). Popular first when nothing is typed.
- Install with one click: the newest fitting version, checked against Modrinth's SHA-1, with its required dependencies (Fabric API, for most mods).
- Results sort by most popular by default; best match, recently updated and newest are a menu away.
- Add your own files with a button or by dropping them on the window. Each is checked to be the right kind first (a Fabric mod and not a Forge one, a plugin, a data pack and not a resource pack).
- Installed list: Modrinth recognizes files by their SHA-1 for the name, icon and version, and says when there's an update. Turn add-ons off or on, update them one by one or all together, and remove them.

### 6.3 Importing a server

- "Import" next to "New server": choose an existing server's folder, or the `.zip` a hosting company exports.
- Faber reads the server type and Minecraft version from its files and shows its worlds and mods or plugins; the owner confirms or corrects them.
- The files are copied into a new server; the original isn't touched. Faber installs its own server jar on the first start.

**Done when:** an owner can bring their singleplayer world or their existing server into Faber, add a few mods or plugins from the app, and keep them updated.

✅

**Notes from building it:**

- Modrinth is the source because it has an open API with no key, covers Fabric mods, Paper/Spigot/Bukkit plugins and data packs, and gives file hashes for every download.
- Plugins aren't searched by Modrinth's project type: many (EssentialsX among them) are filed as "mod", so the Paper/Spigot/Bukkit loaders tell them apart. They're matched to the server's whole release line (26.1 to 26.3 for a 26.3 server; 1.21 to 1.21.4 for 1.21.4), because plugin authors lag behind and plugins rarely break between nearby versions. Results not made for the exact version say what they were made for. Fabric mods and data packs stay exact.
- Turning an add-on off renames `x.jar` to `x.jar.disabled`; Fabric and Paper only load `.jar` files. Data packs can't be turned off this way, so they can only be removed.
- A running server keeps its add-on files open (Windows won't rename or delete them), so turning off, updating and removing wait for a stop. Installing works anytime and loads on the next start.
- New worlds are made by Minecraft itself on the next start: Faber sets `level-name`, `level-seed` and `level-type` (`default`, `flat`, `largeBiomes`, `amplified`, which old and new versions both accept).
- Imports are built in a hidden folder first and renamed into place, so a failed import leaves nothing behind. Zip imports take the folder with the shallowest `level.dat` and refuse paths that would land outside it.
- An imported server's type comes from its files (`bukkit.yml`/`plugins` → Paper, `.fabric`/`mods` → Fabric), its version from the log line "Starting minecraft server version …", Paper's `version_history.json` or a jar's name. Forge and NeoForge servers are refused with a plain reason.
- Importing leaves out what the server software makes by itself (old jars, `libraries`, `versions`, `cache`, `.fabric`) and `session.lock`. A `.zip` is unpacked into `<app-data>/imports/` first, so importing it is a move, and it's removed on cancel.
- The `.zip` picker is Tauri's dialog plugin, called from Rust, so the web page needs no extra permission.

---

## Step 7: Release readiness

- **macOS and Linux support** (deferred from Step 0.5):
  - Find the `playitd` binary for each OS (inside `playit-macos-universal.tar.gz`; which `playit-linux-*` asset contains it) and add them to `fetch-playit.mjs`.
  - Remove the CI placeholder.
  - macOS orphan protection: a small watchdog, since macOS has no parent-death signal (`TODO(Step 7)` in `process_guard.rs`).
  - The computer's total memory on macOS, with `sysctl hw.memsize` (`TODO(Step 7)` in `system.rs`), so the memory slider has a limit there too.
  - Test everything on real macOS and Linux machines or VMs: Java runtime download and extraction, process cleanup, file permissions, the tunnel.
- **Installers:** MSI/NSIS for Windows, DMG for macOS, and AppImage, `.deb` and `.rpm` for Linux.
- **Auto-updater:** Tauri's updater plugin, with its own signing key stored as a CI secret, and update files published on GitHub Releases.
- **Code signing:**
  - **Windows:** apply to SignPath Foundation (free for open-source projects). Ship unsigned until accepted.
  - **macOS:** ship unsigned to start, with "how to open" instructions. Sign and notarize once there's a real user base ($99/yr).
  - **Linux:** no signing needed.
- **Distribution:**
  - A GitHub Releases page.
  - winget and Scoop manifests.
  - Later, Flathub.
- **App polish:**
  - Start at login ("Start with Windows" / "Open at login" / "Start on login"), with Tauri's autostart plugin.
  - A pass over the first run: empty states, the EULA, and what happens with no internet or a failed Java download.
- **App basics:** crash and error logs in the data directory, an "Export logs" button, and an About page with licenses (Mojang EULA notice, playit BSD-2 license, third-party notices).
- **Docs:** a README with screenshots and a troubleshooting page.

**Done when:** a non-technical tester on each OS can download the app, install it and host a shared server using only the README.

---

## Step 8: After v1 (in rough priority order)

### 8.1 Bedrock crossplay

- A "Allow Bedrock players" toggle, available on Paper and Fabric.
- **Paper:** install Geyser and Floodgate (the spigot builds) from `download.geysermc.org`, verified with SHA-256.
- **Fabric:** install the Geyser and Floodgate Fabric builds plus the Fabric API mod from Modrinth.
- Set Geyser's config: Bedrock port (auto-assigned) and `auth-type: floodgate`.
- Share the Bedrock port with the server's chosen method: a UDP tunnel with playit, or a UDP port mapping with port forwarding. Show both addresses: Java (address) and Bedrock (address + port).
- In the UI, explain the limitations: version support, content mods, and consoles.
- Keep Geyser and Floodgate updated when the server version changes.

**Done when:** a Bedrock client (phone or Windows) and a Java client can play together, using both playit and port forwarding.

### 8.2 Everything else

1. Scheduled backups with retention limits.
2. Forge / NeoForge providers using their installers in headless mode.
3. Resource stats: CPU and RAM per server, plus TPS from the logs.
4. Scheduled restarts.
5. Move the servers folder to another drive (the disabled "Change" button in Settings).
6. Translations (the disabled language picker in Settings).
7. A custom frp relay provider.
8. Velocity proxy networks.
