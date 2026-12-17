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
};

export type NewServer = {
  name: string;
  platform: Platform;
  mcVersion: string;
  memoryMb: number;
};

export type McVersion = { id: string; kind: string };

export type AppInfo = { version: string; dataDir: string };

export const api = {
  listServers: () => invoke<ServerConfig[]>("list_servers"),
  getServer: (id: string) => invoke<ServerConfig>("get_server", { id }),
  createServer: (server: NewServer) => invoke<ServerConfig>("create_server", { server }),
  renameServer: (id: string, name: string) => invoke<ServerConfig>("rename_server", { id, name }),
  deleteServer: (id: string) => invoke<void>("delete_server", { id }),
  openServerFolder: (id: string) => invoke<void>("open_server_folder", { id }),
  listVersions: (includeSnapshots = false) =>
    invoke<McVersion[]>("list_versions", { includeSnapshots }),
  appInfo: () => invoke<AppInfo>("app_info"),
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
