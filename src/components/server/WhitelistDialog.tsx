// Who's on the whitelist: add players by name, remove them. Works while the
// server is stopped too; a running server reloads the list right away.
import { useState, type FormEvent } from "react";
import { Loader2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePlayerAction, usePlayers } from "@/api/queries";
import type { ServerConfig } from "@/api/servers";
import { errorMessage } from "@/api/errors";

export default function WhitelistDialog({
  server,
  open,
  onOpenChange,
}: {
  server: ServerConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Whitelist</DialogTitle>
          <DialogDescription>
            When the whitelist is on, only these players can join {server.name}.
          </DialogDescription>
        </DialogHeader>
        <WhitelistEditor id={server.id} />
      </DialogContent>
    </Dialog>
  );
}

function WhitelistEditor({ id }: { id: string }) {
  const players = usePlayers(id);
  const list = { data: players.data?.whitelist, error: players.error };
  const edit = usePlayerAction(id);
  const [name, setName] = useState("");

  const add = (e: FormEvent) => {
    e.preventDefault();
    const player = name.trim();
    if (!player) return;
    edit.mutate({ name: player, action: "whitelist" }, { onSuccess: () => setName("") });
  };

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={add} className="flex gap-2">
        <Input
          autoFocus
          placeholder="Minecraft name"
          maxLength={16}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" variant="green" disabled={!name.trim() || edit.isPending}>
          {edit.isPending && edit.variables.action === "whitelist" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            "Add"
          )}
        </Button>
      </form>
      {edit.error && <p className="text-destructive text-sm">{errorMessage(edit.error)}</p>}

      {list.error ? (
        <p className="text-destructive text-sm">{errorMessage(list.error)}</p>
      ) : list.data?.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nobody yet. Add yourself too, or you can't join either.
        </p>
      ) : (
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {list.data?.map((p) => (
            <li
              key={p.uuid}
              className="bg-card flex items-center justify-between gap-2 rounded px-3 py-1.5"
            >
              <span className="truncate text-sm font-bold">{p.name}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${p.name}`}
                disabled={edit.isPending}
                onClick={() => edit.mutate({ name: p.name, action: "unwhitelist" })}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
