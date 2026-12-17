import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeftIcon, FolderOpenIcon, PencilIcon, PlayIcon, Trash2Icon } from "lucide-react";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import { errorMessage, isCommandError } from "@/api/errors";
import { useDeleteServer, useRenameServer, useServer } from "@/api/queries";
import { api, platformName, type ServerConfig } from "@/api/servers";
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

function DeleteButton({ server }: { server: ServerConfig }) {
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
        <Button variant="outline" className="text-destructive hover:text-destructive">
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
        description={`${platformName(server.platform)} ${server.mcVersion}`}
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
            <DeleteButton server={server} />
          </>
        }
      />

      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Overview</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Detail label="Type" value={platformName(server.platform)} />
              <Detail label="Version" value={server.mcVersion} />
              <Detail label="Memory" value={formatMemory(server.memoryMb)} />
              <Detail label="Port" value={server.port} />
              <Detail label="Created" value={formatDate(server.createdAt)} />
            </dl>
          </CardContent>
        </Card>

        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PlayIcon className="size-4" />
              Run this server
            </CardTitle>
            <CardDescription>
              Installing, starting and the live console arrive in the next step. Until then, the Dev
              page can run a test server.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    </>
  );
}
