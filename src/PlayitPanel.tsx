// Spike B UI: run the bundled playit agent and show the tunnel address.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Tunnel = { id: string; address: string; destination: string; disabled: boolean };
type PlayitView = {
  phase: string;
  accountStatus: string | null;
  tunnels: Tunnel[];
  notices: string[];
  error: string | null;
};

const PHASE_LABELS: Record<string, string> = {
  stopped: "Off",
  starting: "Connecting…",
  running: "Online",
  waiting_for_secret: "Not set up",
  has_invalid_secret: "Invalid setup",
  disabled_over_limit: "Over account limit",
  stopping: "Stopping…",
  error: "Error",
};

/** `serverPort`: the local port of the Minecraft server we want the address for. */
export default function PlayitPanel({ serverPort }: { serverPort: number }) {
  const [view, setView] = useState<PlayitView | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<PlayitView>("playit_status").then(setView);
    const unlisten = listen<PlayitView>("playit-update", (e) => setView(e.payload));
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  const phase = view?.phase ?? "stopped";
  const isOn = phase !== "stopped";
  // The tunnel that forwards to this server, e.g. destination "127.0.0.1:25565".
  const tunnel = view?.tunnels.find((t) => t.destination.endsWith(`:${serverPort}`));
  const otherTunnels = view?.tunnels.filter((t) => t !== tunnel) ?? [];

  async function toggle() {
    setError(null);
    try {
      await invoke(isOn ? "playit_stop" : "playit_start");
    } catch (e) {
      setError(String(e));
    }
  }

  async function copy(address: string) {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section>
      <h2>4. Share online (playit.gg)</h2>
      <div className="row">
        <button onClick={toggle}>{isOn ? "Stop tunnel" : "Start tunnel"}</button>
        <span
          className={`status status-${phase === "running" ? "running" : isOn ? "starting" : "stopped"}`}
        >
          {PHASE_LABELS[phase] ?? phase}
        </span>
      </div>

      {phase === "running" && (
        <div className="address-box">
          {tunnel ? (
            <>
              <div className="muted">Friends join with this address:</div>
              <div className="row">
                <code className="address">{tunnel.address}</code>
                <button onClick={() => copy(tunnel.address)}>{copied ? "Copied!" : "Copy"}</button>
              </div>
              {tunnel.disabled && <p className="error">This tunnel is disabled on playit.gg.</p>}
            </>
          ) : (
            <p className="muted">No tunnel points to port {serverPort} yet.</p>
          )}
          {otherTunnels.length > 0 && (
            <p className="muted">
              Other tunnels: {otherTunnels.map((t) => `${t.address} → ${t.destination}`).join(", ")}
            </p>
          )}
        </div>
      )}

      {view?.notices.map((n) => (
        <p key={n} className="notice">
          playit.gg: {n}
        </p>
      ))}
      {(error ?? view?.error) && <p className="error">{error ?? view?.error}</p>}
    </section>
  );
}
