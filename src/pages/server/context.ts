import { useOutletContext } from "react-router";
import type { Platform, RuntimeInfo, ServerConfig } from "@/api/servers";

/** What every tab gets from the page. */
export type ServerTabContext = { server: ServerConfig; runtime: RuntimeInfo };

export function useServerTab() {
  return useOutletContext<ServerTabContext>();
}

/** The plugins/mods tab is named after what the platform runs. */
export function contentTabName(platform: Platform) {
  return { paper: "Plugins", fabric: "Mods", vanilla: "Data packs" }[platform];
}
