// What the address bar shows for a server: the address friends use and how
// sharing is doing, worked out from the server's sharing method, the
// playit.gg state, port forwarding and the LAN address.
import { useLanAddress, usePlayit, usePortForward, useRuntime } from "@/api/queries";
import { isActive, type ServerConfig } from "@/api/servers";
import { IS_WINDOWS } from "@/lib/platform";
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
  /** Which help dialog the button next to the status opens, if any. */
  help?: "portForward" | "lan";
};

const DEFAULT_PORT = 25565;

function withPort(host: string, port: number) {
  return port === DEFAULT_PORT ? host : `${host}:${port}`;
}

export function useShareInfo(server: ServerConfig): ShareInfo {
  const runtime = useRuntime(server.id);
  const playit = usePlayit();
  const lan = useLanAddress();
  const forwards = usePortForward();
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
        // The firewall is what usually blocks LAN players, and only Windows needs a rule.
        help: IS_WINDOWS ? "lan" : undefined,
      };
    }

    case "portForward": {
      const label = `Friends join with · ${sharingName("portForward")}`;
      const forward = forwards.data?.servers[server.id];
      const ip = forward?.publicIp ?? forwards.data?.lastPublicIp;
      const base = {
        label,
        address: ip ? withPort(ip, server.port) : null,
        action: "copy" as const,
        help: "portForward" as const,
      };
      if (!active || !forward) {
        return { ...base, tone: "off", status: "Opens on your router when the server starts" };
      }
      switch (forward.phase) {
        case "checking":
          return { ...base, tone: "busy", status: "Opening the port on your router…" };
        case "open":
          return { ...base, tone: "good", status: "Port open on your router" };
        case "manual":
          return { ...base, tone: "warn", status: "Forward the port on your router by hand" };
        case "blocked":
          return {
            ...base,
            address: null,
            tone: "warn",
            status: "Your network can't accept players from outside. Use playit.gg instead.",
          };
        default: // "error"
          return { ...base, tone: "warn", status: forward.detail ?? "Couldn't open the port" };
      }
    }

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
            ? "Address offline until the server starts"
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
        return { ...base, tone: "warn", status: view.agent.error ?? "The address stopped working" };
      }
      if (view.agent.phase !== "running") {
        return { ...base, tone: "busy", status: "Connecting to playit.gg…" };
      }
      if (!tunnel) return { ...base, tone: "busy", status: "Setting up the address…" };
      if (tunnel.disabled) {
        return { ...base, tone: "warn", status: "playit.gg turned off this address" };
      }
      return { ...base, tone: "good", status: "Address online" };
    }
  }
}
