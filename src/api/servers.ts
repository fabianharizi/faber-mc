// Typed wrappers around the Rust commands in src-tauri/src/commands.rs.
// The types mirror the Rust structs (serde renames them to camelCase).
import { invoke } from "@tauri-apps/api/core";

export type Platform = "vanilla" | "paper" | "fabric";

export type ServerConfig = {
  id: string;
  name: string;
  platform: Platform;
  mcVersion: string;
  memoryMb: number;
  port: number;
  /** Milliseconds since 1970 (use `new Date(createdAt)`). */
  createdAt: number;
  /** What's downloaded in the server folder; null until the first install. */
  install: InstallInfo | null;
  eulaAccepted: boolean;
  /** Custom JVM arguments; null = the defaults (Paper's recommended flags for Paper). */
  jvmArgs: string | null;
  /** Pixel-art banner name (see src/lib/art.ts). */
  banner: string;
  /** Server icon name (see src/lib/art.ts). */
  icon: string;
  /** When it was last started (ms since 1970); null if never. */
  lastStartedAt: number | null;
  /** How friends connect, picked in the create wizard; null for older servers. */
  sharing: Sharing | null;
  /** The playit.gg address, remembered while the tunnel is offline. */
  playitAddress: string | null;
  /** Its tunnel on the linked playit.gg account. */
  playitTunnelId: string | null;
  /** Start again by itself after a crash (with a limit). */
  autoRestart: boolean;
  /** Start the server when Faber opens. */
  startWithApp: boolean;
  /** Security notices the user closed ("whitelist", "cracked"). */
  dismissedNotices: string[];
};

export type Player = { uuid: string; name: string };

/** The server's whitelist, operators, bans and everyone who has joined. */
export type PlayersView = {
  whitelist: Player[];
  ops: Player[];
  banned: (Player & { reason: string | null })[];
  /** Everyone who has joined before, newest first. */
  known: Player[];
};

export type PlayerAction = "whitelist" | "unwhitelist" | "op" | "deop" | "ban" | "pardon" | "kick";

export type Sharing = "playit" | "portForward" | "lan";

/** playit.gg: account link, agent and tunnels (see `PlayitView` in playit.rs). */
export type PlayitView = {
  /** A playit.gg account is linked. */
  connected: boolean;
  agent: {
    /** "stopped", "starting", "running", "has_invalid_secret", "error", ... */
    phase: string;
    accountStatus: string | null;
    tunnels: { id: string; address: string; port: number | null; disabled: boolean }[];
    notices: string[];
    error: string | null;
  };
  claim: {
    phase:
      | "idle"
      | "waitingForVisit"
      | "waitingForApproval"
      | "finishing"
      | "done"
      | "rejected"
      | "failed";
    url: string | null;
    error: string | null;
  };
  /** Why a server's tunnel couldn't be set up, by server id. */
  tunnelErrors: Record<string, string>;
};

/** Port forwarding for one running server (see `ForwardView` in port_forward.rs). */
export type ForwardView = {
  /** "open": the router opened the port (UPnP). "manual": set it up by hand.
   *  "blocked": can't work on this network (CGNAT). */
  phase: "checking" | "open" | "manual" | "blocked" | "error";
  publicIp: string | null;
  localIp: string | null;
  /** The router's outside address, when it isn't a public one. */
  routerIp: string | null;
  detail: string | null;
};

export type PortForwardView = {
  /** By server id; only running servers that use port forwarding. */
  servers: Record<string, ForwardView>;
  /** The last public IP seen, so the address shows while servers are stopped. */
  lastPublicIp: string | null;
};

export type InstallInfo = {
  mcVersion: string;
  /** The Java version it runs on. */
  javaMajor: number;
  /** The jar that's started. */
  jar: string;
  /** Like "Paper build 232" or "Fabric Loader 0.20.1". */
  details: string | null;
  /** Not a stable build (Paper right after a Minecraft release). */
  experimental: boolean;
  recommendedJvmArgs: string[];
};

/** One `key=value` line from server.properties. */
export type Property = { key: string; value: string };

export type PropertiesView = {
  /** False until the first start creates the file. */
  exists: boolean;
  values: Property[];
  /** Keys the app sets itself (read-only in the editor). */
  managed: string[];
};

/** True when the downloaded files match the server's current version. */
export function isInstalled(server: ServerConfig) {
  return server.install?.mcVersion === server.mcVersion;
}

export type ServerStatus =
  "stopped" | "installing" | "starting" | "running" | "stopping" | "crashed";

/** Live state of a server (src-tauri/src/manager.rs). Sent as `server-runtime` events. */
export type RuntimeInfo = {
  id: string;
  status: ServerStatus;
  players: OnlinePlayer[];
  lastError: string | null;
  /** When the current run started, ms since 1970. */
  startedAt: number | null;
  /** Newest first: joins, leaves, starts, stops and crashes this session. */
  activity: Activity[];
};

export type OnlinePlayer = { name: string; /** ms since 1970 */ joinedAt: number };
export type Activity = { text: string; /** ms since 1970 */ at: number };

/** Sent as `install-progress` events while files download. */
export type InstallProgress = {
  id: string;
  label: string;
  downloaded: number;
  total: number | null;
};

/** Sent as `server-log` events, one per console line. */
export type LogLine = { id: string; line: string };

export function stoppedRuntime(id: string): RuntimeInfo {
  return { id, status: "stopped", players: [], lastError: null, startedAt: null, activity: [] };
}

/** Busy: can't be started, installed or deleted right now. */
export function isActive(status: ServerStatus) {
  return status !== "stopped" && status !== "crashed";
}

export type NewServer = {
  name: string;
  platform: Platform;
  mcVersion: string;
  memoryMb: number;
  banner?: string;
  /** A preset name, or "custom" for an uploaded picture (sent as `setup.iconPng`). */
  icon?: string;
  sharing?: Sharing;
};

/** A newer version of Faber. */
export type UpdateInfo = { version: string; notes: string | null };

/** What Faber found in a server folder picked for import. */
export type ImportInspection = {
  /** The server's folder; what gets copied. */
  source: string;
  /** The folder's name, as a starting point for the server's name. */
  name: string;
  /** Null when it can't be told. */
  platform: Platform | null;
  mcVersion: string | null;
  worlds: string[];
  /** Mods or plugins in it. */
  addons: number;
  sizeBytes: number;
  /** Why it can't be imported, if it can't. */
  problem: string | null;
};

/** What the create wizard sets up besides server.json (see `ServerSetup` in commands.rs). */
export type ServerSetup = {
  properties: Property[];
  /** Made an operator (and whitelisted, if the whitelist is on) on the first start. */
  owner?: string;
  /** A 64×64 PNG, saved as server-icon.png. Bytes as a plain array. */
  iconPng?: number[];
};

export type McVersion = { id: string; kind: string };

export type AppInfo = {
  version: string;
  dataDir: string;
  /** The computer's memory; null if unknown. */
  totalMemoryMb: number | null;
};

/** App-wide settings kept by the Rust side (src-tauri/src/settings.rs). */
export type AppSettings = {
  /** Closing the window hides the app to the tray instead of quitting. */
  closeToTray: boolean;
  /** Managed by the backend: the "still running in the tray" notice was shown. */
  trayNoticeShown: boolean;
  /** Where the create wizard's memory slider starts. */
  defaultMemoryMb: number;
  /** Back up the world before changing a server's Minecraft version. */
  backupBeforeUpdate: boolean;
  /** Install app updates by themselves when Faber opens. */
  autoUpdate: boolean;
};

export type LogFile = {
  /** Inside the server folder, like "logs/latest.log"; identifies it. */
  path: string;
  kind: "session" | "crash";
  modifiedAt: number;
  sizeBytes: number;
};

export type LogContent = {
  lines: string[];
  /** Only the end of a very long log was sent. */
  truncated: boolean;
  /** What went wrong, in plain words, if Faber recognizes it. */
  diagnosis: { title: string; detail: string } | null;
};

export type Backup = {
  /** The zip's file name; identifies the backup. */
  file: string;
  createdAt: number;
  sizeBytes: number;
  kind: "manual" | "before-update" | "before-restore";
  /** What the server ran then; null for backups from before Faber saved it. */
  manifest: {
    platform: Platform;
    mcVersion: string;
    details: string | null;
    /** The mod or plugin files it had. */
    addons: string[];
  } | null;
};

/** A world folder in the server (see `worlds.rs`). */
export type World = {
  name: string;
  /** The one the server plays. */
  active: boolean;
  /** False for a new world that's generated on the next start. */
  exists: boolean;
  sizeBytes: number;
  modifiedAt: number | null;
};

export type WorldType = "default" | "flat" | "largeBiomes" | "amplified";

/** A singleplayer world from the Minecraft launcher. */
export type SingleplayerWorld = { folder: string; modifiedAt: number | null; sizeBytes: number };

/** A Modrinth project in search results. */
export type AddonHit = {
  id: string;
  slug: string;
  title: string;
  description: string;
  iconUrl: string | null;
  author: string;
  downloads: number;
  /** Set when it isn't made for the server's exact version: the newest
   * version of the same line it is made for (plugins only). */
  madeFor: string | null;
};

/** How search results are ordered. */
export type AddonSort = "downloads" | "relevance" | "newest" | "updated";

/** Files from the computer that were added, and why others weren't. */
export type AddedFiles = { added: string[]; problems: string[] };

export type AddonSearchPage = { hits: AddonHit[]; total: number };

/** A mod, plugin or data pack file in the server's folder. */
export type InstalledAddon = {
  /** The file name (without `.disabled`); identifies it. */
  file: string;
  enabled: boolean;
  sizeBytes: number;
  /** From Modrinth, when it recognizes the file. */
  project: {
    id: string;
    slug: string;
    title: string;
    iconUrl: string | null;
    version: string;
  } | null;
  /** A newer version for this server, if there is one. */
  update: string | null;
};

export type InstalledAddons = {
  items: InstalledAddon[];
  /** Modrinth couldn't be reached: names and updates are missing. */
  offline: boolean;
};

/** A downloaded Java runtime (see `JavaRuntimeView` in commands.rs). */
export type JavaRuntime = {
  major: number;
  /** Full version, like "21.0.5+11". */
  version: string | null;
  sizeBytes: number;
  /** Names of the servers installed with it. */
  usedBy: string[];
};

export const api = {
  listServers: () => invoke<ServerConfig[]>("list_servers"),
  getServer: (id: string) => invoke<ServerConfig>("get_server", { id }),
  /** The update the last check found, if any. */
  updateStatus: () => invoke<UpdateInfo | null>("update_status"),
  checkForUpdate: () => invoke<UpdateInfo | null>("check_for_update"),
  /** Stops every server, installs the update and restarts Faber. */
  installUpdate: () => invoke<void>("install_update"),
  /** Zips the app's logs into the Downloads folder and shows it; returns its path. */
  exportLogs: () => invoke<string>("export_logs"),
  /** Opens a folder (or .zip) picker; null if the user cancelled. */
  pickServerToImport: (zip: boolean) =>
    invoke<ImportInspection | null>("pick_server_to_import", { zip }),
  /** Copies the files into a new server; the original isn't changed. */
  importServer: (source: string, server: NewServer) =>
    invoke<ServerConfig>("import_server", { source, server }),
  /** Removes an unpacked .zip that wasn't imported. */
  discardImport: (source: string) => invoke<void>("discard_import", { source }),
  createServer: (server: NewServer, setup?: ServerSetup) =>
    invoke<ServerConfig>("create_server", { server, setup }),
  /** server-icon.png as bytes, or null if the server has none. */
  getServerIcon: (id: string) => invoke<number[] | null>("get_server_icon", { id }),
  setSharing: (id: string, sharing: Sharing) =>
    invoke<ServerConfig>("set_sharing", { id, sharing }),
  /** This computer's address on the local network, or null if offline. */
  lanAddress: () => invoke<string | null>("lan_address"),
  playitStatus: () => invoke<PlayitView>("playit_status"),
  /** Opens playit.gg to approve Faber; returns the page's address. */
  playitConnect: () => invoke<string>("playit_connect"),
  playitCancelConnect: () => invoke<void>("playit_cancel_connect"),
  playitDisconnect: () => invoke<void>("playit_disconnect"),
  portForwardStatus: () => invoke<PortForwardView>("port_forward_status"),
  portForwardRetry: (id: string) => invoke<void>("port_forward_retry", { id }),
  /** Asks mcsrvstat.us whether the server answers from the internet. */
  checkReachable: (address: string) => invoke<boolean>("check_reachable", { address }),
  /** Whether Faber's Windows Firewall rule exists; null on macOS/Linux. */
  firewallStatus: (port: number) => invoke<boolean | null>("firewall_status", { port }),
  allowFirewall: (port: number) => invoke<void>("allow_firewall", { port }),
  setAutoRestart: (id: string, enabled: boolean) =>
    invoke<ServerConfig>("set_auto_restart", { id, enabled }),
  setStartWithApp: (id: string, enabled: boolean) =>
    invoke<ServerConfig>("set_start_with_app", { id, enabled }),
  /** Whether the OS opens Faber at login (the OS keeps this setting). */
  autostartEnabled: () => invoke<boolean>("autostart_enabled"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  listLogFiles: (id: string) => invoke<LogFile[]>("list_log_files", { id }),
  readLogFile: (id: string, path: string) => invoke<LogContent>("read_log_file", { id, path }),
  listBackups: (id: string) => invoke<Backup[]>("list_backups", { id }),
  /** Works while the server runs: it saves first. */
  createBackup: (id: string) => invoke<Backup>("create_backup", { id }),
  deleteBackup: (id: string, file: string) => invoke<void>("delete_backup", { id, file }),
  /** The server must be stopped. Backs up the current world first. */
  restoreBackup: (id: string, file: string) => invoke<void>("restore_backup", { id, file }),
  openBackupsFolder: (id: string) => invoke<void>("open_backups_folder", { id }),
  /** Filtered to what the server runs (loader and Minecraft version). */
  searchAddons: (id: string, query: string, sort: AddonSort, offset: number) =>
    invoke<AddonSearchPage>("search_addons", { id, query, sort, offset }),
  /** Copies files in (checked to be the right kind). Without `paths`, asks
   * for them in a file dialog. */
  addAddonFiles: (id: string, paths?: string[]) =>
    invoke<AddedFiles>("add_addon_files", { id, paths: paths ?? null }),
  installedAddons: (id: string) => invoke<InstalledAddons>("installed_addons", { id }),
  /** Also installs required dependencies; returns the files added. */
  installAddon: (id: string, projectId: string) =>
    invoke<string[]>("install_addon", { id, projectId }),
  /** These three need the server stopped. */
  setAddonEnabled: (id: string, file: string, enabled: boolean) =>
    invoke<void>("set_addon_enabled", { id, file, enabled }),
  removeAddon: (id: string, file: string) => invoke<void>("remove_addon", { id, file }),
  updateAddon: (id: string, file: string) => invoke<void>("update_addon", { id, file }),
  listWorlds: (id: string) => invoke<World[]>("list_worlds", { id }),
  /** These three need the server stopped. */
  setActiveWorld: (id: string, name: string) => invoke<void>("set_active_world", { id, name }),
  createWorld: (id: string, world: { name: string; seed: string; levelType: WorldType }) =>
    invoke<void>("create_world", { id, world }),
  deleteWorld: (id: string, name: string) => invoke<void>("delete_world", { id, name }),
  singleplayerWorlds: () => invoke<SingleplayerWorld[]>("singleplayer_worlds"),
  /** Returns the world's name on the server. */
  importSingleplayerWorld: (id: string, folder: string) =>
    invoke<string>("import_singleplayer_world", { id, folder }),
  /** Asks for a .zip first; null if the user cancelled. */
  importWorldZip: (id: string) => invoke<string | null>("import_world_zip", { id }),
  /** Into the Downloads folder, which opens; returns the zip's path. */
  exportWorld: (id: string, name: string) => invoke<string>("export_world", { id, name }),
  getPlayers: (id: string) => invoke<PlayersView>("get_players", { id }),
  /** Applied through the console while running, otherwise in the files. */
  playerAction: (id: string, name: string, action: PlayerAction) =>
    invoke<PlayersView>("player_action", { id, name, action }),
  /** Applies right away, also on a running server. */
  setWhitelistEnabled: (id: string, enabled: boolean) =>
    invoke<void>("set_whitelist_enabled", { id, enabled }),
  dismissNotice: (id: string, notice: string) =>
    invoke<ServerConfig>("dismiss_notice", { id, notice }),
  renameServer: (id: string, name: string) => invoke<ServerConfig>("rename_server", { id, name }),
  deleteServer: (id: string) => invoke<void>("delete_server", { id }),
  openServerFolder: (id: string) => invoke<void>("open_server_folder", { id }),
  listVersions: (platform: Platform, includeSnapshots = false) =>
    invoke<McVersion[]>("list_versions", { platform, includeSnapshots }),
  updateLaunchSettings: (id: string, memoryMb: number, jvmArgs: string | null) =>
    invoke<ServerConfig>("update_launch_settings", { id, memoryMb, jvmArgs }),
  changeVersion: (id: string, version: string) =>
    invoke<ServerConfig>("change_version", { id, version }),
  getProperties: (id: string) => invoke<PropertiesView>("get_properties", { id }),
  setProperties: (id: string, changes: Property[]) =>
    invoke<void>("set_properties", { id, changes }),
  listRuntimes: () => invoke<RuntimeInfo[]>("list_runtimes"),
  getLog: (id: string) => invoke<string[]>("get_log", { id }),
  installServer: (id: string) => invoke<ServerConfig>("install_server", { id }),
  acceptEula: (id: string) => invoke<ServerConfig>("accept_eula", { id }),
  startServer: (id: string) => invoke<void>("start_server", { id }),
  stopServer: (id: string) => invoke<void>("stop_server", { id }),
  restartServer: (id: string) => invoke<void>("restart_server", { id }),
  forceStopServer: (id: string) => invoke<void>("force_stop_server", { id }),
  sendCommand: (id: string, command: string) => invoke<void>("send_command", { id, command }),
  quitApp: () => invoke<void>("quit_app"),
  appInfo: () => invoke<AppInfo>("app_info"),
  getSettings: () => invoke<AppSettings>("get_settings"),
  updateSettings: (settings: AppSettings) => invoke<AppSettings>("update_settings", { settings }),
  /** The app's data folder, or with `servers` its servers subfolder. */
  openDataFolder: (servers = false) => invoke<void>("open_data_folder", { servers }),
  listJavaRuntimes: () => invoke<JavaRuntime[]>("list_java_runtimes"),
  removeJavaRuntime: (major: number) => invoke<void>("remove_java_runtime", { major }),
};

export const PLATFORMS: {
  id: Platform;
  name: string;
  description: string;
  /** What it can add, in one short line. */
  extras: string;
  recommended?: boolean;
}[] = [
  {
    id: "vanilla",
    name: "Vanilla",
    description: "The game exactly as Mojang ships it.",
    extras: "No plugins or mods",
  },
  {
    id: "paper",
    name: "Paper",
    description: "Runs faster and fixes lag. Supports plugins.",
    extras: "Plugins like EssentialsX, Geyser",
    recommended: true,
  },
  {
    id: "fabric",
    name: "Fabric",
    description: "Lightweight loader for mods and modpacks.",
    extras: "Mods like Sodium, Lithium",
  },
];

export function platformName(platform: Platform) {
  return PLATFORMS.find((p) => p.id === platform)?.name ?? platform;
}
