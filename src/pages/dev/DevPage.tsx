// Temporary Dev page: the playit.gg tunnel experiment from Step 0. Step 4
// replaces it with a sharing picker on each server; then this page goes.
import { useState } from "react";
import { useServers } from "@/api/queries";
import PlayitPanel from "./PlayitPanel";
import "./dev.css";

export default function DevPage() {
  const { data: servers = [] } = useServers();
  const [port, setPort] = useState<number | null>(null);
  const serverPort = port ?? servers[0]?.port ?? 25565;

  return (
    <div className="spike">
      <h1>Dev: tunnel</h1>
      <p className="muted" style={{ marginBottom: "1.5rem" }}>
        Temporary playground for the playit.gg tunnel. Start a server from the Servers page, then
        pick it here to see its public address.
      </p>
      <section>
        <h2>Server</h2>
        <div className="row">
          <select value={serverPort} onChange={(e) => setPort(Number(e.target.value))}>
            {servers.length === 0 && <option value={25565}>No servers (port 25565)</option>}
            {servers.map((s) => (
              <option key={s.id} value={s.port}>
                {s.name} (port {s.port})
              </option>
            ))}
          </select>
        </div>
      </section>
      <PlayitPanel serverPort={serverPort} />
    </div>
  );
}
