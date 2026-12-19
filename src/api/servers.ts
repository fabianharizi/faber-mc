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
  icon?: string;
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
};

export const api = {
  listServers: () => invoke<ServerConfig[]>("list_servers"),
  getServer: (id: string) => invoke<ServerConfig>("get_server", { id }),
  createServer: (server: NewServer) => invoke<ServerConfig>("create_server", { server }),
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
  openDataFolder: () => invoke<void>("open_data_folder"),
};

export const PLATFORMS: { id: Platform; name: string; description: string; available: boolean }[] =
  [
    {
      id: "vanilla",
      name: "Vanilla",
      description: "The official server from Mojang. No plugins or mods.",
      available: true,
    },
    {
      id: "paper",
      name: "Paper",
      description: "Faster server with support for Bukkit/Spigot plugins.",
      available: true,
    },
    {
      id: "fabric",
      name: "Fabric",
      description: "Lightweight mod loader for Fabric mods.",
      available: true,
    },
  ];

export function platformName(platform: Platform) {
  return PLATFORMS.find((p) => p.id === platform)?.name ?? platform;
}
