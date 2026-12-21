# Spike B: playit.gg findings

Tested 2026-12-17 against playit-agent **v2.1.1** on Windows x64.
Source references are files in the [playit-agent repo](https://github.com/playit-cloud/playit-agent) at tag `v2.1.1`.

## Decision: Plan A. The app creates tunnels itself

A tunnel created through the API with the agent secret worked first try once the agent had connected. A Minecraft client joined through it from outside. Users never need to open playit's dashboard.

## Binaries

- Release assets include a dedicated daemon: `playitd-windows-x86_64-signed.exe`.
  - It's Authenticode-signed by _Developed Methods LLC_ (playit's company).
  - GitHub's release API publishes a SHA-256 `digest` per asset, and `scripts/fetch-playit.mjs` verifies against it.
- **macOS:** only `playit-macos-universal.tar.gz` and a `.pkg`. Still to check whether `playitd` is inside the tarball.
- **Linux:** `playit-linux-amd64` / `-aarch64` (and `playit-cli-*`). Still to check which one contains the daemon.
- License: BSD-2-Clause. Bundling is fine; include the license text in the About page.

## Claim flow (getting a secret)

The CLI shows the three steps (`playit claim generate | url | exchange`):

1. Generate a random code (10 hex characters).
2. The user opens `https://playit.gg/claim/<code>`.
3. `exchange` long-polls until the user approves, then returns a **64-character hex secret**.

What the user saw: they had to **create an account (email)**. The account works with `email-not-verified`; playit only shows a notice, "Please verify your email address". The API has guest-account endpoints (`/login/create/guest`) and an account status `guest`, but the claim page didn't offer a guest option. The app can run this flow over HTTP itself (`/claim/setup`, `/claim/exchange` in `api_client/src/api.rs`). That needs checking in Step 4.

Secret file: `playitd --secret-path <file>` accepts either the raw key or TOML `secret_key = "<key>"`.

## Running the daemon: `playitd --ipc stdio`

- One client: our app, over stdin/stdout, **one JSON message per line**. The daemon **exits when stdin closes**, so it can't outlive the app.
- Other flags: `--secret-path`, `--log-path`, `--secret <inline>`, `--cert-dir`.
- Handshake and stream (ipc_version **3**):
  ```
  << {"message_kind":"hello","data":{"protocol":{"ipc_version":3,"capabilities":[...]}}}
  >> {"ipc_version":3,"request_id":1,"request":{"type":"subscribe"}}
  << {"message_kind":"response","data":{...,"response":{"type":"subscribe","data":{"snapshot":{...}}}}}
  << {"message_kind":"event","data":{"ipc_version":3,"event":{"type":"lifecycle","data":{"state":"running","data":{...}}}}}
  ```
- **Event types:** `status`, `lifecycle`, `stats` (several per second: bytes and active TCP/UDP connections), `log`.
- **`lifecycle` states:** `waiting_for_secret`, `has_invalid_secret`, `disabled_over_limit`, `starting`, `running`, `stopping`, `error`.
  - In `running`, the data includes `tunnels[] { id, display_address, destination, is_disabled, disabled_reason }`, `notices[]`, `account_status` and `agent_id`.
- **Other requests:** `get_status`, `get_state`, `stop`, `set_secret {secret}`, `reset_secret`, `get_secret_path`, `get_account_login_url`. There is **no** IPC request for creating tunnels; that goes through the HTTP API.
- Harmless at startup: `timeout waiting for pong` / `control session expired; reconnecting, reason=SessionNotSetup`. It connected a few seconds later.

## HTTP API

- `POST https://api.playit.gg<path>` with a JSON body and the header `Authorization: Agent-Key <secret>` (format from `api_client/src/lib.rs`).
- Responses: `{"status":"success","data":...}`, `{"status":"fail","data":"<ErrorCode>"}` or `{"status":"error",...}`.
- `POST /agents/rundata {}` returns `agent_id`, `account_status`, `tunnels`, `pending` and `account_features`.
- `POST /tunnels/create`:
  ```json
  {
    "name": "my-server",
    "tunnel_type": "minecraft-java",
    "port_type": "tcp",
    "port_count": 1,
    "origin": {
      "type": "agent",
      "data": { "agent_id": "<uuid>", "local_ip": "127.0.0.1", "local_port": 25565 }
    },
    "enabled": true,
    "alloc": null,
    "firewall_id": null,
    "proxy_protocol": null
  }
  ```
  It returns `{"id":"<tunnel uuid>"}`. Within a few seconds the daemon's `lifecycle` event lists the tunnel with its public address.
  - Bedrock: `tunnel_type: "minecraft-bedrock"`, `port_type: "udp"`. Not tested yet; that's Bedrock crossplay (Step 8).
  - Also available: `/tunnels/list`, `/tunnels/delete {tunnel_id}`, `/tunnels/update`, `/tunnels/enable`.
- **Gotcha:** `/tunnels/create` fails with `AgentVersionTooOld` until `playitd` has connected at least once. The app has to start the daemon first, then create tunnels.
- **Address format:** Minecraft Java tunnels get a hostname like `something.tun.ply.gg` **without a port** (playit publishes an SRV record), so players only paste the hostname.

## Risks / open points

- The HTTP API isn't documented as public or stable. We copy the request format of playit's own generated client, and need to re-check it when updating the pinned agent version.
- Free-tier limits (tunnels per account, regions) are unknown. `account_features.regional_tunnels: false` on the free account.
- Two agents with the same secret conflict, so only one `playitd` per secret may run.
