// The "Players" tab: everyone who is online, whitelisted, an operator, banned
// or has joined before, with actions for each. Changes apply right away on a
// running server (console commands); otherwise they're saved to its files.
import { useMemo, useState, type FormEvent } from "react";
import { EllipsisIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import ErrorState from "@/components/ErrorState";
import { usePlayerAction, usePlayers, useProperties, useSetWhitelistEnabled } from "@/api/queries";
import type { PlayerAction } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { playerHeadUrl } from "@/lib/art";
import { cn } from "@/lib/utils";
import { useServerTab } from "./context";

type Row = {
  name: string;
  online: boolean;
  whitelisted: boolean;
  op: boolean;
  banned: boolean;
  reason: string | null;
};

const FILTERS = [
  { id: "all", label: "Everyone" },
  { id: "online", label: "Online" },
  { id: "whitelisted", label: "Whitelist" },
  { id: "op", label: "Operators" },
  { id: "banned", label: "Banned" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const DONE: Record<PlayerAction, string> = {
  whitelist: "added to the whitelist",
  unwhitelist: "removed from the whitelist",
  op: "is now an operator",
  deop: "is no longer an operator",
  ban: "is banned",
  pardon: "is no longer banned",
  kick: "was kicked",
};

export default function PlayersTab() {
  const { server, runtime } = useServerTab();
  const players = usePlayers(server.id);
  const properties = useProperties(server.id);
  const action = usePlayerAction(server.id);
  const setWhitelist = useSetWhitelistEnabled(server.id);
  const [filter, setFilter] = useState<Filter>("all");
  const [name, setName] = useState("");

  const prop = (key: string) => properties.data?.values.find((p) => p.key === key)?.value;
  const whitelistOn = prop("white-list") === "true";
  const cracked = prop("online-mode") === "false";
  const running = runtime.status === "running" || runtime.status === "starting";

  // One row per player, whatever lists they're on.
  const rows = useMemo(() => {
    const byName = new Map<string, Row>();
    const row = (n: string) => {
      const key = n.toLowerCase();
      let r = byName.get(key);
      if (!r) {
        r = { name: n, online: false, whitelisted: false, op: false, banned: false, reason: null };
        byName.set(key, r);
      }
      return r;
    };
    for (const p of runtime.players) row(p.name).online = true;
    for (const p of players.data?.ops ?? []) row(p.name).op = true;
    for (const p of players.data?.whitelist ?? []) row(p.name).whitelisted = true;
    for (const p of players.data?.banned ?? []) {
      const r = row(p.name);
      r.banned = true;
      r.reason = p.reason;
    }
    for (const p of players.data?.known ?? []) row(p.name);
    return [...byName.values()];
  }, [players.data, runtime.players]);

  const count = (f: Filter) => (f === "all" ? rows.length : rows.filter((r) => r[f]).length);
  const shown = filter === "all" ? rows : rows.filter((r) => r[filter]);

  const run = (player: string, act: PlayerAction, onDone?: () => void) =>
    action.mutate(
      { name: player, action: act },
      {
        onSuccess: () => {
          toast.success(`${player} ${DONE[act]}`);
          onDone?.();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const add = (e: FormEvent, act: PlayerAction) => {
    e.preventDefault();
    const player = name.trim();
    if (player) run(player, act, () => setName(""));
  };

  if (players.error) return <ErrorState error={players.error} onRetry={() => players.refetch()} />;

  return (
    <div className="flex flex-col gap-5">
      <section className="bg-card flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md p-4.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b>Whitelist</b>
          <span className="text-muted-foreground text-[13px]">
            {whitelistOn
              ? "Only whitelisted players can join."
              : "Off: anyone with the address can join."}
            {cracked &&
              " Cracked players are allowed, so names aren't checked: anyone can join as anyone."}
          </span>
        </div>
        <Switch
          size="lg"
          aria-label="Whitelist"
          checked={whitelistOn}
          disabled={setWhitelist.isPending || !properties.data}
          onCheckedChange={(on) =>
            setWhitelist.mutate(on, { onError: (e) => toast.error(errorMessage(e)) })
          }
        />
      </section>

      <form
        onSubmit={(e) => add(e, "whitelist")}
        className="flex flex-wrap items-center gap-2"
        aria-label="Add a player"
      >
        <Input
          placeholder="Minecraft name"
          maxLength={16}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-10 max-w-64"
        />
        <Button type="submit" variant="green" disabled={!name.trim() || action.isPending}>
          Add to whitelist
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!name.trim() || action.isPending}
          onClick={(e) => add(e, "op")}
        >
          Make operator
        </Button>
        {action.isPending && <Loader2Icon className="text-muted-foreground size-4 animate-spin" />}
      </form>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              "rounded px-3 py-1.5 text-[13px] font-bold transition-colors",
              filter === f.id
                ? "bg-tile text-white"
                : "text-muted-foreground hover:bg-card hover:text-white",
            )}
          >
            {f.label} <span className="text-muted-foreground font-medium">{count(f.id)}</span>
          </button>
        ))}
      </div>

      {players.isPending ? null : shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {filter === "all"
            ? "Nobody yet. Players show up here once they join, or when you add them."
            : "Nobody here."}
        </p>
      ) : (
        <ul className="bg-card flex flex-col rounded-md">
          {shown.map((r) => (
            <li
              key={r.name}
              className="flex items-center gap-3 border-b border-[#3d3d3d] px-4 py-2.5 last:border-b-0"
            >
              <img src={playerHeadUrl(r.name)} alt="" className="pixelated size-8 rounded-sm" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-bold">{r.name}</span>
                {r.banned && r.reason && (
                  <span className="text-muted-foreground truncate text-xs">{r.reason}</span>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-1.5">
                {r.online && <Tag className="bg-green/30 text-green-text">Online</Tag>}
                {r.op && <Tag className="bg-amber-bg text-amber-text">Operator</Tag>}
                {r.whitelisted && <Tag>Whitelisted</Tag>}
                {r.banned && <Tag className="bg-red-bg text-red-soft">Banned</Tag>}
              </div>
              <RowMenu row={r} running={running} onAction={(act) => run(r.name, act)} />
            </li>
          ))}
        </ul>
      )}

      {!running && (
        <p className="text-muted-foreground text-xs">
          The server is stopped: changes are saved to its files and apply when it starts.
        </p>
      )}
    </div>
  );
}

function Tag({ className, children }: { className?: string; children: string }) {
  return (
    <span
      className={cn(
        "bg-tile text-muted-foreground rounded px-2 py-0.5 text-[11px] font-extrabold tracking-[0.06em] uppercase",
        className,
      )}
    >
      {children}
    </span>
  );
}

function RowMenu({
  row,
  running,
  onAction,
}: {
  row: Row;
  running: boolean;
  onAction: (action: PlayerAction) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.name}`}>
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {row.whitelisted ? (
          <DropdownMenuItem onSelect={() => onAction("unwhitelist")}>
            Remove from whitelist
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => onAction("whitelist")}>
            Add to whitelist
          </DropdownMenuItem>
        )}
        {row.op ? (
          <DropdownMenuItem onSelect={() => onAction("deop")}>Remove operator</DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => onAction("op")}>Make operator</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {row.online && running && (
          <DropdownMenuItem onSelect={() => onAction("kick")}>Kick</DropdownMenuItem>
        )}
        {row.banned ? (
          <DropdownMenuItem onSelect={() => onAction("pardon")}>Unban</DropdownMenuItem>
        ) : (
          <DropdownMenuItem variant="destructive" onSelect={() => onAction("ban")}>
            Ban
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
