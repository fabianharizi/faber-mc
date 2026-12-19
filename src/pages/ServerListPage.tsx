import { Link } from "react-router";
import { PlusIcon, ServerIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import StatusBadge from "@/components/StatusBadge";
import { useRuntime, useServers } from "@/api/queries";
import { platformName, type ServerConfig } from "@/api/servers";
import { formatMemory } from "@/lib/format";

function NewServerButton() {
  return (
    <Button asChild>
      <Link to="/servers/new">
        <PlusIcon />
        New server
      </Link>
    </Button>
  );
}

function ServerCard({ server }: { server: ServerConfig }) {
  const runtime = useRuntime(server.id);
  return (
    <Link to={`/servers/${server.id}`} className="group rounded-xl focus-visible:outline-none">
      <Card className="group-hover:border-foreground/20 group-focus-visible:ring-ring h-full transition-colors group-focus-visible:ring-2">
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="truncate">{server.name}</CardTitle>
            <StatusBadge status={runtime.status} />
          </div>
          <CardDescription className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {platformName(server.platform)} {server.mcVersion}
            </Badge>
            <span>{formatMemory(server.memoryMb)}</span>
            <span>·</span>
            <span>Port {server.port}</span>
            {runtime.status === "running" && (
              <>
                <span>·</span>
                <span>
                  {runtime.players.length} {runtime.players.length === 1 ? "player" : "players"}
                </span>
              </>
            )}
          </CardDescription>
        </CardHeader>
      </Card>
    </Link>
  );
}

export default function ServerListPage() {
  const { data: servers, isPending, error, refetch } = useServers();

  return (
    <>
      <PageHeader
        title="Servers"
        description="Each server has its own world, version and settings."
        actions={servers && servers.length > 0 && <NewServerButton />}
      />

      {isPending && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      )}

      {error && <ErrorState error={error} onRetry={() => refetch()} />}

      {servers && servers.length === 0 && (
        <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-16 text-center">
          <ServerIcon className="text-muted-foreground size-10" />
          <h2 className="mt-4 text-lg font-medium">No servers yet</h2>
          <p className="text-muted-foreground mt-1 mb-6 max-w-sm text-sm">
            Create your first server: pick a name and a Minecraft version, and the app takes care of
            the rest.
          </p>
          <NewServerButton />
        </div>
      )}

      {servers && servers.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {servers.map((server) => (
            <ServerCard key={server.id} server={server} />
          ))}
        </div>
      )}
    </>
  );
}
