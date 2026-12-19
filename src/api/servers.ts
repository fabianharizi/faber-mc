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
};

export type InstallInfo = { mcVersion: string; javaMajor: number };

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
  players: string[];
  lastError: string | null;
  /** When the current run started, ms since 1970. */
  startedAt: number | null;
};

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
  return { id, status: "stopped", players: [], lastError: null, startedAt: null };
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
};

export type McVersion = { id: string; kind: string };

export type AppInfo = { version: string; dataDir: string };

/** App-wide settings kept by the Rust side (src-tauri/src/settings.rs). */
export type AppSettings = {
  /** Closing the window hides the app to the tray instead of quitting. */
  closeToTray: boolean;
};

export const api = {
  listServers: () => invoke<ServerConfig[]>("list_servers"),
  getServer: (id: string) => invoke<ServerConfig>("get_server", { id }),
  createServer: (server: NewServer) => invoke<ServerConfig>("create_server", { server }),
  renameServer: (id: string, name: string) => invoke<ServerConfig>("rename_server", { id, name }),
  deleteServer: (id: string) => invoke<void>("delete_server", { id }),
  openServerFolder: (id: string) => invoke<void>("open_server_folder", { id }),
  listVersions: (includeSnapshots = false) =>
    invoke<McVersion[]>("list_versions", { includeSnapshots }),
  listRuntimes: () => invoke<RuntimeInfo[]>("list_runtimes"),
  getLog: (id: string) => invoke<string[]>("get_log", { id }),
  installServer: (id: string) => invoke<ServerConfig>("install_server", { id }),
  acceptEula: (id: string) => invoke<ServerConfig>("accept_eula", { id }),
  startServer: (id: string) => invoke<void>("start_server", { id }),
  stopServer: (id: string) => invoke<void>("stop_server", { id }),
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
      available: false,
    },
    {
      id: "fabric",
      name: "Fabric",
      description: "Lightweight mod loader for Fabric mods.",
      available: false,
    },
  ];

export function platformName(platform: Platform) {
  return PLATFORMS.find((p) => p.id === platform)?.name ?? platform;
}
