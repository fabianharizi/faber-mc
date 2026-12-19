// The "Server" tab: players, uptime and memory at a glance, who's online,
// and what happened recently. Design: docs/design/screens/02-server-overview.png.
import type { ReactNode } from "react";
import { useProperties } from "@/api/queries";
import { playerHeadUrl } from "@/lib/art";
import { formatAgo, formatDuration, formatMemory } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { useServerTab } from "./context";

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="bg-card flex flex-col gap-1.5 rounded-md p-4">
      <span className="text-muted-foreground text-xs font-bold tracking-widest uppercase">
        {label}
      </span>
      <span className="text-[26px] leading-tight font-extrabold">{children}</span>
    </div>
  );
}

/** "/ 20" style suffix next to a big number. */
function Of({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground text-[15px] font-medium"> {children}</span>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-card flex flex-col gap-1 rounded-md p-4.5">
      <h2 className="label-caps mb-2">{title}</h2>
      {children}
    </section>
  );
}

export default function OverviewTab() {
  const { server, runtime } = useServerTab();
  const properties = useProperties(server.id);
  const now = useNow();
  const running = runtime.status === "running";
  const maxPlayers = properties.data?.values.find((p) => p.key === "max-players")?.value;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        <Stat label="Players">
          {running ? runtime.players.length : "–"}
          {maxPlayers && <Of>/ {maxPlayers}</Of>}
        </Stat>
        <Stat label="Uptime">
          {running && runtime.startedAt ? formatDuration(now - runtime.startedAt) : "–"}
        </Stat>
        <Stat label="Memory">
          {formatMemory(server.memoryMb)}
          <Of>allocated</Of>
        </Stat>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
        <Panel title="Online now">
          {!running ? (
            <p className="text-muted-foreground py-1.5">The server isn't running.</p>
          ) : runtime.players.length === 0 ? (
            <p className="text-muted-foreground py-1.5">
              Nobody is online yet. On this computer, join at{" "}
              <code className="text-foreground font-mono">localhost:{server.port}</code>.
            </p>
          ) : (
            runtime.players.map((player) => (
              <div key={player.name} className="flex items-center gap-3 py-1.5">
                <img
                  src={playerHeadUrl(player.name)}
                  alt=""
                  className="pixelated size-8 rounded-sm"
                />
                <span className="flex-1 truncate font-bold">{player.name}</span>
                <span className="text-muted-foreground text-[13px]">
                  {formatDuration(now - player.joinedAt)}
                </span>
              </div>
            ))
          )}
        </Panel>

        <Panel title="Recent activity">
          {runtime.activity.length === 0 ? (
            <p className="text-muted-foreground py-1.5">
              Starts, stops and players joining show up here.
            </p>
          ) : (
            runtime.activity.slice(0, 8).map((item, i, list) => (
              <div
                key={`${item.at}-${i}`}
                className={
                  i < list.length - 1
                    ? "flex gap-3 border-b border-[#3d3d3d] py-2"
                    : "flex gap-3 py-2"
                }
              >
                <span className="flex-1">{item.text}</span>
                <span className="text-muted-foreground text-[13px]">{formatAgo(item.at, now)}</span>
              </div>
            ))
          )}
        </Panel>
      </div>
    </div>
  );
}
