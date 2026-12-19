import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeftIcon, FolderOpenIcon, PencilIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import ServerConsole from "@/components/ServerConsole";
import ServerControls from "@/components/ServerControls";
import StatusBadge from "@/components/StatusBadge";
import PropertiesEditor from "@/components/server/PropertiesEditor";
import ServerSetup from "@/components/server/ServerSetup";
import { errorMessage, isCommandError } from "@/api/errors";
import { useDeleteServer, useRenameServer, useRuntime, useServer } from "@/api/queries";
import { api, isActive, isInstalled, platformName, type ServerConfig } from "@/api/servers";
import { formatDate, formatMemory } from "@/lib/format";

function BackLink() {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 mb-4" asChild>
      <Link to="/servers">
        <ArrowLeftIcon />
        Servers
      </Link>
    </Button>
  );
}

function RenameDialog({ server }: { server: ServerConfig }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(server.name);
  const rename = useRenameServer();

  function submit(e: FormEvent) {
    e.preventDefault();
    rename.mutate(
      { id: server.id, name },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success("Server renamed");
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setName(server.name);
          rename.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <PencilIcon />
          Rename
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Rename server</DialogTitle>
          </DialogHeader>
          <Input autoFocus maxLength={48} value={name} onChange={(e) => setName(e.target.value)} />
          {rename.error && <p className="text-destructive text-sm">{errorMessage(rename.error)}</p>}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || rename.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteButton({ server, disabled }: { server: ServerConfig; disabled: boolean }) {
  const navigate = useNavigate();
  const deleteServer = useDeleteServer();

  function confirm() {
    deleteServer.mutate(server.id, {
      onSuccess: () => {
        toast.success(`Deleted “${server.name}”`);
        navigate("/servers", { replace: true });
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          className="text-destructive hover:text-destructive"
          disabled={disabled}
          title={disabled ? "Stop the server before deleting it" : undefined}
        >
          <Trash2Icon />
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{server.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently deletes the server folder, including its world and all its files. This
            can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            Delete server
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );
}

export default function ServerDetailPage() {
  const { id = "" } = useParams();
  const { data: server, isPending, error, refetch } = useServer(id);
  const runtime = useRuntime(id);

  if (isPending) {
    return (
      <>
        <BackLink />
        <Skeleton className="mb-6 h-9 w-64" />
        <Skeleton className="h-40 rounded-xl" />
      </>
    );
  }

  if (error) {
    const notFound = isCommandError(error) && error.kind === "notFound";
    return (
      <>
        <BackLink />
        {notFound ? (
          <p className="text-muted-foreground">This server doesn't exist (anymore).</p>
        ) : (
          <ErrorState error={error} onRetry={() => refetch()} />
        )}
      </>
    );
  }

  return (
    <>
      <BackLink />
      <PageHeader
        title={server.name}
        description={
          <span className="flex items-center gap-2">
            <StatusBadge status={runtime.status} />
            {platformName(server.platform)} {server.mcVersion}
          </span>
        }
        actions={
          <>
            <RenameDialog server={server} />
            <Button
              variant="outline"
              onClick={() =>
                api.openServerFolder(server.id).catch((e) => toast.error(errorMessage(e)))
              }
            >
              <FolderOpenIcon />
              Open folder
            </Button>
            <DeleteButton server={server} disabled={isActive(runtime.status)} />
          </>
        }
      />

      <div className="grid gap-4">
        <Card>
          <CardContent>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              <Detail label="Type" value={platformName(server.platform)} />
              <Detail label="Version" value={server.mcVersion} />
              <Detail label="Memory" value={formatMemory(server.memoryMb)} />
              <Detail label="Port" value={server.port} />
              <Detail
                label="Java"
                value={isInstalled(server) ? server.install?.javaMajor : "Not installed yet"}
              />
            </dl>
            <p className="text-muted-foreground mt-4 text-xs">
              Created {formatDate(server.createdAt)}
              {isInstalled(server) && server.install?.details && ` · ${server.install.details}`}
            </p>
          </CardContent>
        </Card>

        <Tabs defaultValue="console">
          <TabsList>
            <TabsTrigger value="console">Console</TabsTrigger>
            <TabsTrigger value="game">Game settings</TabsTrigger>
            <TabsTrigger value="server">Server</TabsTrigger>
          </TabsList>

          <TabsContent value="console" className="mt-2 grid gap-4">
            <Card>
              <CardContent className="space-y-4">
                <ServerControls server={server} runtime={runtime} />
                <ServerConsole id={server.id} canSend={runtime.status === "running"} />
              </CardContent>
            </Card>

            {runtime.status === "running" && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <UsersIcon className="size-4" />
                    Players online ({runtime.players.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {runtime.players.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      Nobody is online. Players on this computer can join at{" "}
                      <code className="text-foreground">localhost:{server.port}</code>.
                    </p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {runtime.players.map((name) => (
                        <li key={name} className="bg-muted rounded-md px-2 py-1 text-sm">
                          {name}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="game" className="mt-2">
            <PropertiesEditor id={server.id} status={runtime.status} />
          </TabsContent>

          <TabsContent value="server" className="mt-2">
            <ServerSetup server={server} status={runtime.status} />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
