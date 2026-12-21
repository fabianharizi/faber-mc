// App home: the "last played" server as a big banner, then every server as
// a tile. Design: docs/design/screens/01-server-list.png.
import { useState } from "react";
import { Link } from "react-router";
import { CheckIcon, DownloadIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AddressLabel } from "@/components/AddressBar";
import { useShareInfo } from "@/components/sharing/shareInfo";
import Banner from "@/components/Banner";
import ErrorState from "@/components/ErrorState";
import ImportServerDialog from "@/components/ImportServerDialog";
import StatusDot from "@/components/StatusDot";
import { useRuntime, useServers } from "@/api/queries";
import { platformName, type RuntimeInfo, type ServerConfig } from "@/api/servers";
import { useCopy } from "@/lib/address";
import { SERVER_ICONS } from "@/lib/art";
import { STATUS_LABEL } from "@/lib/status";
import { cn } from "@/lib/utils";

/** "Running · 3 online", "Stopped · Paper 1.21.4", "Crashed · <reason>". */
function statusLine(server: ServerConfig, runtime: RuntimeInfo) {
  const label = STATUS_LABEL[runtime.status];
  const meta = `${platformName(server.platform)} ${server.mcVersion}`;
  switch (runtime.status) {
    case "running":
      return `${label} · ${runtime.players.length} online · ${meta}`;
    case "crashed":
      return runtime.lastError ? `${label} · ${runtime.lastError}` : label;
    default:
      return `${label} · ${meta}`;
  }
}

/** The server shown big at the top: the one started most recently. */
function pickHero(servers: ServerConfig[]) {
  const played = servers.filter((s) => s.lastStartedAt !== null);
  if (played.length === 0) return { server: servers[servers.length - 1], label: "Newest server" };
  const last = played.reduce((a, b) => ((b.lastStartedAt ?? 0) > (a.lastStartedAt ?? 0) ? b : a));
  return { server: last, label: "Last played" };
}

function Hero({ server, label }: { server: ServerConfig; label: string }) {
  const runtime = useRuntime(server.id);
  const { copied, copy } = useCopy();
  const info = useShareInfo(server);
  return (
    <>
      <Banner
        banner={server.banner}
        gradient="from-transparent from-35% to-black/75"
        className="h-85"
      >
        <div className="absolute inset-x-10 bottom-7 flex flex-col gap-2">
          <span className="w-fit rounded-sm bg-black/60 px-2 py-0.5 text-xs font-bold tracking-[0.12em] uppercase">
            {label}
          </span>
          <h1 className="truncate text-[40px] leading-tight font-extrabold [text-shadow:0_2px_12px_rgba(0,0,0,0.5)]">
            {server.name}
          </h1>
          <span className="flex items-center gap-2 text-[#e6e6e6]">
            <StatusDot status={runtime.status} />
            <span className="truncate">{statusLine(server, runtime)}</span>
          </span>
        </div>
      </Banner>
      <div className="bg-bar border-border-bar flex flex-wrap items-center justify-between gap-5 border-b px-10 py-4.5">
        <AddressLabel info={info} />
        <Button variant="green" size="play" asChild>
          <Link to={`/servers/${server.id}`}>Open server</Link>
        </Button>
        <Button
          variant="outline"
          size="xl"
          disabled={!info.address}
          onClick={() => info.address && copy(info.address)}
        >
          {copied && <CheckIcon />}
          {copied ? "Copied" : "Copy address"}
        </Button>
      </div>
    </>
  );
}

function ServerTile({ server }: { server: ServerConfig }) {
  const runtime = useRuntime(server.id);
  return (
    <Link
      to={`/servers/${server.id}`}
      className="bg-card flex flex-col overflow-hidden rounded-md outline-offset-0 hover:outline-2 hover:outline-white focus-visible:outline-2 focus-visible:outline-white"
    >
      <Banner
        banner={server.banner}
        gradient="from-transparent to-transparent"
        className="h-27.5"
      />
      <div className="flex min-w-0 flex-col gap-1 px-3.5 py-3">
        <b className="truncate text-[15px] font-bold">{server.name}</b>
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5 text-[13px]",
            runtime.status === "crashed" ? "text-[#ff8a80]" : "text-muted-foreground",
          )}
        >
          <StatusDot status={runtime.status} className="size-1.75" />
          <span className="truncate">{statusLine(server, runtime)}</span>
        </span>
      </div>
    </Link>
  );
}

function NewServerButton() {
  const [importing, setImporting] = useState(false);
  return (
    <div className="flex gap-2">
      <Button variant="outline" size="lg" className="h-9 px-3.5" onClick={() => setImporting(true)}>
        <DownloadIcon className="size-3.5" strokeWidth={3} />
        Import
      </Button>
      <Button variant="secondary" size="lg" className="h-9 px-3.5 font-bold" asChild>
        <Link to="/servers/new">
          <PlusIcon className="size-3.5" strokeWidth={3} />
          New server
        </Link>
      </Button>
      <ImportServerDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}

function Welcome() {
  const [importing, setImporting] = useState(false);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-8 py-24 text-center">
      <img src={SERVER_ICONS.grass} alt="" className="pixelated size-20" />
      <h1 className="mt-6 text-[28px] font-extrabold">No servers yet</h1>
      <p className="text-muted-foreground mt-2 mb-8">
        Create your first server: pick a name and a Minecraft version, and the app downloads
        everything it needs, Java included.
      </p>
      <Button variant="green" size="play" asChild>
        <Link to="/servers/new">Create a server</Link>
      </Button>
      <Button
        variant="link"
        className="text-muted-foreground mt-4"
        onClick={() => setImporting(true)}
      >
        Or import a server you already have
      </Button>
      <ImportServerDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}

export default function ServerListPage() {
  const { data: servers, isPending, error, refetch } = useServers();

  if (isPending) {
    return (
      <>
        <Skeleton className="h-85 rounded-none" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4 px-10 py-7">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      </>
    );
  }
  if (error) {
    return (
      <div className="p-10">
        <ErrorState error={error} onRetry={() => refetch()} />
      </div>
    );
  }
  if (servers.length === 0) return <Welcome />;

  const hero = pickHero(servers);
  return (
    <>
      <Hero server={hero.server} label={hero.label} />
      <section className="flex flex-col gap-4 px-10 pt-7 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="label-caps">All servers</h2>
          <NewServerButton />
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
          {servers.map((server) => (
            <ServerTile key={server.id} server={server} />
          ))}
        </div>
      </section>
    </>
  );
}
