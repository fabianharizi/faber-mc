<p align="center">
  <img src="docs/logo.png" alt="Faber logo" width="128">
</p>

<h1 align="center">Faber</h1>

<p align="center">Host Minecraft servers for your friends, without the command line.</p>

Faber is a desktop app for Windows, macOS and Linux. Pick a name and a Minecraft version, and it downloads everything it needs (Java included), runs the server, and gives you an address to send your friends.

<img src="docs/screenshots/server-list.png" alt="Faber's server list, with one server running and two stopped" width="800">

- **Vanilla, Paper or Fabric**, any recent Minecraft version, several servers side by side.
- **Sharing made simple:** through playit.gg (works on any network, keeps your home address private), port forwarding, or just your local network.
- **Mods and plugins** from Modrinth, filtered to what your server can run, with updates.
- **Worlds:** bring in your singleplayer worlds, start new ones, download them as a .zip.
- **Looking after it:** a whitelist and operators without commands, backups you can restore, logs that explain crashes in plain words, and automatic restarts.
- **Bring what you have:** import a server you already run, from its folder or a hosting company's .zip.

| Create a server in four steps                                                                                                                       | Choose how friends connect                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| <img src="docs/screenshots/create-server.png" alt="The first step of creating a server: name, icon, banner, Minecraft version and server software"> | <img src="docs/screenshots/sharing.png" alt="Choosing between a free playit.gg address, port forwarding and local network only"> |
| **Everything about a server on one page**                                                                                                           | **A live console with common commands**                                                                                          |
| <img src="docs/screenshots/server.png" alt="A running server's page: players, uptime, memory and recent activity">                                  | <img src="docs/screenshots/console.png" alt="The server console with live output and buttons for common commands">               |
| **Plugins and mods from Modrinth**                                                                                                                  |                                                                                                                                  |
| <img src="docs/screenshots/plugins.png" alt="Browsing Modrinth for plugins that fit the server's Minecraft version">                                |                                                                                                                                  |

Faber isn't an official Minecraft product, and isn't approved by or associated with Mojang or Microsoft.

## Install

Download the installer for your system from the [latest release](https://github.com/fabianharizi/faber-mc/releases/latest):

| System                | File                                             |
| --------------------- | ------------------------------------------------ |
| Windows               | `Faber_<version>_x64-setup.exe`                  |
| macOS (Apple Silicon) | `Faber_<version>_aarch64.dmg`                    |
| macOS (Intel)         | `Faber_<version>_x64.dmg`                        |
| Linux                 | `.AppImage` (any distribution), `.deb` or `.rpm` |

Faber updates itself after that.

**The first time you open it**, your system may warn you, because Faber isn't signed with a paid certificate yet:

- **Windows:** "Windows protected your PC" → **More info** → **Run anyway**.
- **macOS:** "Faber can't be opened" → open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.
- **Linux (AppImage):** make it runnable first: right-click → Properties → "Allow executing as a program", or `chmod +x Faber_*.AppImage`.

## Your first server

1. Click **Create a server**, give it a name and pick a Minecraft version. Paper is a good choice if you're not sure.
2. Choose how friends connect. **playit.gg** works almost everywhere: you link a free account once, in your browser.
3. Press **Start**. The first start downloads the server and Java, which takes a minute.
4. Send your friends the address at the top. They add it in Minecraft under **Multiplayer → Add Server**.

Something not working? See [Troubleshooting](docs/TROUBLESHOOTING.md).

## For developers

Faber is built with [Tauri 2](https://tauri.app) (Rust) and React + TypeScript. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how it's put together and [docs/PLAN.md](docs/PLAN.md) what's done and what's next.

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 22 with [pnpm](https://pnpm.io), and [Tauri's system dependencies](https://tauri.app/start/prerequisites/) for your OS.

```sh
pnpm install
pnpm fetch:playit    # downloads the playit.gg agent the app bundles
pnpm tauri dev       # runs the app with hot reload
```

Before committing: `pnpm lint`, `pnpm format`, and in `src-tauri/`: `cargo fmt`, `cargo clippy --all-targets`, `cargo test`.

Releases are built by GitHub Actions; see [docs/RELEASING.md](docs/RELEASING.md).

## License

Copyright (C) 2026 Fabian Harizi

Faber is free software: you can redistribute it and/or modify it under the terms of the [GNU General Public License, version 3](LICENSE), as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but without any warranty; see the license for details.

The name "Faber" and its logo are not covered by this license.

Faber is not an official Minecraft product and is not approved by or associated with Mojang or Microsoft.
