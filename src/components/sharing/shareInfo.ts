// What the address bar shows for a server: the address friends use and how
// sharing is doing, worked out from the server's sharing method, the
// playit.gg state and the LAN address.
import { useLanAddress, usePlayit, useRuntime } from "@/api/queries";
import { isActive, type ServerConfig } from "@/api/servers";
import { sharingName } from "./methods";

export type ShareTone = "good" | "busy" | "warn" | "off";

export type ShareInfo = {
  /** Small text above the address. */
  label: string;
  /** null when there's nothing to copy yet. */
  address: string | null;
  tone: ShareTone;
  status: string;
  /** The main button: copy the address, or a step that's still needed. */
  action: "copy" | "share" | "connectPlayit";
};

const DEFAULT_PORT = 25565;

function withPort(host: string, port: number) {
  return port === DEFAULT_PORT ? host : `${host}:${port}`;
}

export function useShareInfo(server: ServerConfig): ShareInfo {
  const runtime = useRuntime(server.id);
  const playit = usePlayit();
  const lan = useLanAddress();
  const active = isActive(runtime.status);
  const local = `localhost:${server.port}`;

  switch (server.sharing) {
    case null:
      return {
        label: "Join from this computer",
        address: local,
        tone: "off",
        status: "Not shared yet",
        action: "share",
      };

    case "lan": {
      const ip = lan.data;
      return {
        label: `Friends on your network join with · ${sharingName("lan")}`,
        address: ip ? withPort(ip, server.port) : local,
        tone: ip ? (active ? "good" : "off") : "warn",
        status: ip ? (active ? "Open on your network" : "LAN only") : "Not connected to a network",
        action: "copy",
      };
    }

    case "portForward":
      return {
        label: `Join from this computer · ${sharingName("portForward")}`,
        address: local,
        tone: "off",
        status: "Port forwarding is coming soon",
        action: "copy",
      };

    case "playit": {
      const label = `Friends join with · ${sharingName("playit")}`;
      const view = playit.data;
      if (view && !view.connected) {
        return {
          label,
          address: server.playitAddress,
          tone: "warn",
          status: "playit.gg isn't connected",
          action: "connectPlayit",
        };
      }
      const tunnel = view?.agent.tunnels.find((t) => t.id === server.playitTunnelId);
      const address = tunnel?.address ?? server.playitAddress;
      const base = { label, address, action: "copy" as const };

      if (!active) {
        return {
          ...base,
          tone: "off",
          status: address
            ? "Tunnel offline until the server starts"
            : "Start the server to get an address",
        };
      }
      if (!view) return { ...base, tone: "busy", status: "Connecting…" };

      const error = view.tunnelErrors[server.id];
      if (error) return { ...base, tone: "warn", status: error };
      if (view.agent.phase === "has_invalid_secret") {
        return {
          ...base,
          tone: "warn",
          status: "playit.gg rejected this computer. Reconnect it in Settings.",
        };
      }
      if (view.agent.phase === "error") {
        return { ...base, tone: "warn", status: view.agent.error ?? "The tunnel stopped working" };
      }
      if (view.agent.phase !== "running") {
        return { ...base, tone: "busy", status: "Connecting to playit.gg…" };
      }
      if (!tunnel) return { ...base, tone: "busy", status: "Setting up the tunnel…" };
      if (tunnel.disabled) {
        return { ...base, tone: "warn", status: "playit.gg disabled this tunnel" };
      }
      return { ...base, tone: "good", status: "Tunnel online" };
    }
  }
}
