// Editor for server.properties: a form for the common settings, plus every
// key in an "All settings" list. Only changed keys are sent to the backend,
// which keeps comments and unknown keys as they are.
import { useMemo, useState } from "react";
import { ChevronDownIcon, InfoIcon, LoaderCircleIcon, SearchIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import ErrorState from "@/components/ErrorState";
import { errorMessage } from "@/api/errors";
import { useProperties, useSetProperties } from "@/api/queries";
import { api, type ServerStatus } from "@/api/servers";
import { cn } from "@/lib/utils";

type Option = { value: string; label: string };

type Field = {
  key: string;
  label: string;
  hint?: string;
  /** Shown under the field while it has this value. */
  warnWhen?: { value: string; text: string };
  kind: "text" | "number" | "bool" | "select";
  options?: Option[];
  min?: number;
  max?: number;
  /** Minecraft's default, shown before the file exists. */
  fallback: string;
  /** Exists in every Minecraft version, so it's shown before the first start. */
  core: boolean;
};

const GAMEMODES: Option[] = [
  { value: "survival", label: "Survival" },
  { value: "creative", label: "Creative" },
  { value: "adventure", label: "Adventure" },
  { value: "spectator", label: "Spectator" },
];

const DIFFICULTIES: Option[] = [
  { value: "peaceful", label: "Peaceful" },
  { value: "easy", label: "Easy" },
  { value: "normal", label: "Normal" },
  { value: "hard", label: "Hard" },
];

const FIELDS: Field[] = [
  {
    key: "motd",
    label: "Message of the day",
    hint: "Shown under the server's name in the multiplayer list.",
    kind: "text",
    fallback: "A Minecraft Server",
    core: true,
  },
  {
    key: "gamemode",
    label: "Game mode",
    hint: "For players joining for the first time. Players who joined before keep theirs, unless “Force game mode” is on.",
    kind: "select",
    options: GAMEMODES,
    fallback: "survival",
    core: true,
  },
  {
    key: "force-gamemode",
    label: "Force game mode",
    hint: "Puts every player in the game mode above each time they join, including players who joined before.",
    kind: "bool",
    fallback: "false",
    core: true,
  },
  {
    key: "difficulty",
    label: "Difficulty",
    kind: "select",
    options: DIFFICULTIES,
    fallback: "easy",
    core: true,
  },
  {
    key: "max-players",
    label: "Max players",
    kind: "number",
    min: 1,
    max: 1000,
    fallback: "20",
    core: true,
  },
  {
    key: "view-distance",
    label: "View distance",
    hint: "In chunks (3–32). Higher values need more memory and CPU.",
    kind: "number",
    min: 3,
    max: 32,
    fallback: "10",
    core: true,
  },
  {
    key: "white-list",
    label: "Whitelist",
    hint: "Only players on the whitelist can join. Add them with “whitelist add <name>” in the console.",
    kind: "bool",
    fallback: "false",
    core: true,
  },
  {
    key: "pvp",
    label: "PvP",
    hint: "Players can hurt each other.",
    kind: "bool",
    fallback: "true",
    // Newer versions moved PvP to a game rule; only shown if the file has it.
    core: false,
  },
  {
    key: "online-mode",
    label: "Check accounts (online mode)",
    hint: "Players need a real Minecraft account, checked with Mojang.",
    warnWhen: {
      value: "false",
      text: "Anyone can join with any name, including yours or an operator's. Only turn this off for offline play on your own network.",
    },
    kind: "bool",
    fallback: "true",
    core: true,
  },
];

/**
 * Old versions store game mode and difficulty as numbers (0–3). Show them by
 * name, and write a number back when the file uses numbers.
 */
function selectValue(field: Field, value: string) {
  const index = Number(value);
  if (field.options && /^\d$/.test(value) && field.options[index]) {
    return field.options[index].value;
  }
  return value;
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = `prop-${field.key}`;
  const label = (
    <div className="space-y-0.5">
      <Label htmlFor={id}>{field.label}</Label>
      {field.hint && <p className="text-muted-foreground text-xs">{field.hint}</p>}
    </div>
  );
  const warning = field.warnWhen && value === field.warnWhen.value && (
    <p className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-xs">
      {field.warnWhen.text}
    </p>
  );

  if (field.kind === "bool") {
    return (
      <div className="space-y-2 sm:col-span-2">
        <div className="flex items-start justify-between gap-4">
          {label}
          <Switch
            id={id}
            checked={value === "true"}
            onCheckedChange={(checked) => onChange(String(checked))}
          />
        </div>
        {warning}
      </div>
    );
  }

  if (field.kind === "select" && field.options) {
    const numeric = /^\d$/.test(value);
    return (
      <div className="space-y-2">
        {label}
        <Select
          value={selectValue(field, value)}
          onValueChange={(next) => {
            const index = field.options!.findIndex((o) => o.value === next);
            onChange(numeric ? String(index) : next);
          }}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {field.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  }

  return (
    <div className={cn("space-y-2", field.kind === "text" && "sm:col-span-2")}>
      {label}
      <Input
        id={id}
        type={field.kind === "number" ? "number" : "text"}
        min={field.min}
        max={field.max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function AllSettings({
  values,
  managed,
  draft,
  setValue,
}: {
  values: Map<string, string>;
  managed: string[];
  draft: Record<string, string>;
  setValue: (key: string, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const keys = [...values.keys()].filter((k) => k.includes(filter.trim().toLowerCase())).sort();

  return (
    <div className="border-t pt-4">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm font-medium"
        aria-expanded={open}
      >
        <ChevronDownIcon className={cn("size-4 transition-transform", !open && "-rotate-90")} />
        All settings ({values.size})
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="relative max-w-xs">
            <SearchIcon className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              placeholder="Filter"
              className="pl-8"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="divide-y rounded-md border">
            {keys.map((key) => {
              const isManaged = managed.includes(key);
              return (
                <div
                  key={key}
                  className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 px-3 py-1.5"
                >
                  <code className="truncate text-xs" title={key}>
                    {key}
                  </code>
                  {isManaged ? (
                    <span className="text-muted-foreground text-xs">
                      {values.get(key)} (set by the app)
                    </span>
                  ) : (
                    <Input
                      className="h-7 font-mono text-xs"
                      value={draft[key] ?? values.get(key) ?? ""}
                      onChange={(e) => setValue(key, e.target.value)}
                    />
                  )}
                </div>
              );
            })}
            {keys.length === 0 && (
              <p className="text-muted-foreground px-3 py-2 text-sm">No matching settings.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function PropertiesEditor({ id, status }: { id: string; status: ServerStatus }) {
  const properties = useProperties(id);
  const save = useSetProperties();
  // Edited values by key; everything else shows what's in the file.
  const [draft, setDraft] = useState<Record<string, string>>({});

  const values = useMemo(
    () => new Map(properties.data?.values.map((p) => [p.key, p.value])),
    [properties.data],
  );

  if (properties.isPending) return <Skeleton className="h-96 rounded-xl" />;
  if (properties.error) {
    return <ErrorState error={properties.error} onRetry={() => properties.refetch()} />;
  }

  const { exists, managed } = properties.data;
  const current = (key: string, fallback = "") => values.get(key) ?? fallback;
  const shown = FIELDS.filter((f) => values.has(f.key) || (!exists && f.core));
  const fallbackFor = (key: string) => FIELDS.find((f) => f.key === key)?.fallback ?? "";
  const changes = Object.entries(draft)
    .filter(([key, value]) => value !== current(key, fallbackFor(key)))
    .map(([key, value]) => ({ key, value }));
  const running = status !== "stopped" && status !== "crashed";

  function setValue(key: string, value: string) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function submit() {
    save.mutate(
      { id, changes },
      {
        onSuccess: () => {
          setDraft({});
          const gamemode = changes.find((c) => c.key === "gamemode")?.value;
          if (gamemode && status === "running") {
            // The setting only affects new players; offer to switch everyone
            // online now, and make it the default right away.
            toast.success("Saved. Restart the server to apply.", {
              description: "Players who are online keep their current game mode.",
              duration: 10_000,
              action: {
                label: "Switch them now",
                onClick: () => {
                  const send = (command: string) => api.sendCommand(id, command);
                  send(`defaultgamemode ${gamemode}`)
                    .then(() => send(`gamemode ${gamemode} @a`))
                    .catch((e) => toast.error(errorMessage(e)));
                },
              },
            });
            return;
          }
          toast.success(running ? "Saved. Restart the server to apply." : "Settings saved");
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Game settings</CardTitle>
        <CardDescription>Stored in the server's server.properties file.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {(running || !exists) && (
          <p className="bg-muted text-muted-foreground flex gap-2 rounded-md px-3 py-2 text-sm">
            <InfoIcon className="mt-0.5 size-4 shrink-0" />
            {running
              ? "Changes apply the next time the server starts."
              : "Minecraft creates the full list of settings on the first start. These ones can be set already."}
          </p>
        )}

        <div className="grid gap-5 sm:grid-cols-2">
          {shown.map((field) => (
            <FieldInput
              key={field.key}
              field={field}
              value={draft[field.key] ?? current(field.key, field.fallback)}
              onChange={(value) => setValue(field.key, value)}
            />
          ))}
        </div>

        {exists && (
          <AllSettings values={values} managed={managed} draft={draft} setValue={setValue} />
        )}

        <div className="flex gap-2">
          <Button onClick={submit} disabled={changes.length === 0 || save.isPending}>
            {save.isPending && <LoaderCircleIcon className="animate-spin" />}
            Save changes
          </Button>
          <Button
            variant="ghost"
            onClick={() => setDraft({})}
            disabled={Object.keys(draft).length === 0}
          >
            Discard
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
