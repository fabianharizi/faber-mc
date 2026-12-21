// Editor for server.properties: a grouped "Simple" form with each setting's
// real name next to its label, and an "All keys" list. Only changed keys are
// sent to the backend, which keeps comments and unknown keys as they are.
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { CopyIcon, InfoIcon, LoaderCircleIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import ErrorState from "@/components/ErrorState";
import ServerIcon from "@/components/ServerIcon";
import { KeyLabel, Row, Section } from "@/components/SettingsSection";
import { errorMessage } from "@/api/errors";
import { useProperties, useRestartServer, useSetProperties } from "@/api/queries";
import { api, type ServerConfig, type ServerStatus } from "@/api/servers";
import { useCopy } from "@/lib/address";
import { cn } from "@/lib/utils";
import WhitelistDialog from "./WhitelistDialog";

/** Inputs here: the design's 44px fields on the darkest grey. */
const FIELD = "h-11 rounded border-border-strong bg-rail px-3 text-sm dark:bg-rail md:text-sm";

/** Minecraft's defaults, shown before the file exists. */
const DEFAULTS: Record<string, string> = {
  motd: "A Minecraft Server",
  gamemode: "survival",
  "force-gamemode": "false",
  difficulty: "easy",
  "max-players": "20",
  "white-list": "false",
  "online-mode": "true",
  pvp: "true",
  "allow-flight": "false",
  "level-seed": "",
  "spawn-protection": "16",
  "generate-structures": "true",
  "allow-nether": "true",
  "spawn-monsters": "true",
  "view-distance": "10",
  "player-idle-timeout": "0",
};

/**
 * Settings every supported version has, so they're shown before the first
 * start creates the file. The others (`pvp`, `simulation-distance`, ...)
 * depend on the version and only show once the file has them.
 */
const CORE = new Set(Object.keys(DEFAULTS).filter((k) => k !== "pvp"));

type Option = { value: string; label: string };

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

const IDLE_TIMEOUTS: Option[] = [
  { value: "0", label: "Never" },
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
];

const WORLD_TYPES: Record<string, string> = {
  default: "Default",
  normal: "Default",
  flat: "Superflat",
  large_biomes: "Large biomes",
  largebiomes: "Large biomes",
  amplified: "Amplified",
};

function worldTypeName(value: string) {
  const id = value.replace(/^minecraft:/, "").toLowerCase();
  return WORLD_TYPES[id] ?? value;
}

/** The MOTD without Minecraft's § color codes, for the preview. */
function plainMotd(motd: string) {
  return motd.replace(/§[0-9a-fk-or]/gi, "");
}

// ---- Editing state, shared with the fields through context ---------------

type Editor = {
  value: (key: string) => string;
  set: (key: string, value: string) => void;
  /** Shown in the Simple view: in the file, or core before the first start. */
  shows: (key: string) => boolean;
  /** Minecraft has written the full file (and created the world). */
  exists: boolean;
};

const EditorContext = createContext<Editor | null>(null);

function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor outside PropertiesEditor");
  return editor;
}

// ---- Field components -----------------------------------------------------

function Toggle({
  k,
  title,
  description,
  invert = false,
  children,
}: {
  k: string;
  title: string;
  description: string;
  /** On means the setting is false (like "Allow cracked players" = online-mode false). */
  invert?: boolean;
  children?: (on: boolean) => ReactNode;
}) {
  const editor = useEditor();
  if (!editor.shows(k)) return null;
  const on = (editor.value(k) === "true") !== invert;
  return (
    <Row
      title={title}
      keyName={invert ? `${k} = false` : k}
      description={description}
      control={
        <Switch
          size="lg"
          aria-label={title}
          checked={on}
          onCheckedChange={(checked) => editor.set(k, String(checked !== invert))}
        />
      }
    >
      {children?.(on)}
    </Row>
  );
}

/**
 * Old versions store game mode and difficulty as numbers (0–3). Show them by
 * name, and write a number back when the file uses numbers.
 */
function ChoiceField({ k, label, options }: { k: string; label: string; options: Option[] }) {
  const editor = useEditor();
  if (!editor.shows(k)) return null;
  const value = editor.value(k);
  const numeric = /^\d$/.test(value) && (k === "gamemode" || k === "difficulty");
  const shown = numeric ? (options[Number(value)]?.value ?? value) : value;
  const id = `prop-${k}`;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <KeyLabel htmlFor={id} keyName={k}>
        {label}
      </KeyLabel>
      <Select
        value={shown}
        onValueChange={(next) => {
          const index = options.findIndex((o) => o.value === next);
          editor.set(k, numeric ? String(index) : next);
        }}
      >
        <SelectTrigger id={id} className={cn(FIELD, "w-full data-[size=default]:h-11")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {/* Keep an unknown value selectable instead of showing nothing. */}
          {!options.some((o) => o.value === shown) && (
            <SelectItem value={shown}>{shown}</SelectItem>
          )}
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function NumberField({
  k,
  label,
  min,
  max,
  suffix,
}: {
  k: string;
  label: string;
  min: number;
  max: number;
  suffix?: string;
}) {
  const editor = useEditor();
  if (!editor.shows(k)) return null;
  const id = `prop-${k}`;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <KeyLabel htmlFor={id} keyName={k}>
        {label}
      </KeyLabel>
      <div className="flex items-center gap-3">
        <Input
          id={id}
          inputMode="numeric"
          value={editor.value(k)}
          onChange={(e) => editor.set(k, e.target.value.replace(/[^\d-]/g, ""))}
          aria-invalid={!inRange(editor.value(k), min, max)}
          className={cn(FIELD, suffix ? "w-24" : "w-full")}
        />
        {suffix && <span className="text-muted-foreground text-xs leading-snug">{suffix}</span>}
      </div>
    </div>
  );
}

function inRange(value: string, min: number, max: number) {
  const n = Number(value);
  return value !== "" && Number.isInteger(n) && n >= min && n <= max;
}

function ChunkSlider({ k, label }: { k: string; label: string }) {
  const editor = useEditor();
  if (!editor.shows(k)) return null;
  const value = Number(editor.value(k)) || 10;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <KeyLabel keyName={k}>{label}</KeyLabel>
      <div className="flex items-center gap-4">
        <Slider
          aria-label={label}
          min={3}
          max={32}
          step={1}
          value={[Math.min(32, Math.max(3, value))]}
          onValueChange={([v]) => editor.set(k, String(v))}
        />
        <b className="w-20 shrink-0 text-right text-sm">{value} chunks</b>
      </div>
    </div>
  );
}

// ---- Views ----------------------------------------------------------------

function SimpleView({ server }: { server: ServerConfig }) {
  const editor = useEditor();
  const copy = useCopy();
  const motd = editor.value("motd");
  const seed = editor.value("level-seed");
  const levelType = editor.value("level-type");

  return (
    <>
      <Section title="General">
        <Row>
          <KeyLabel htmlFor="prop-motd" keyName="motd">
            Server message
          </KeyLabel>
          <Input
            id="prop-motd"
            maxLength={200}
            value={motd}
            onChange={(e) => editor.set("motd", e.target.value)}
            className={FIELD}
          />
          <div className="bg-console flex items-center gap-3 rounded px-3 py-2.5">
            <ServerIcon server={server} className="size-8 shrink-0" />
            <div className="min-w-0 flex-1 font-mono text-xs leading-relaxed">
              <p className="truncate text-white">{server.name}</p>
              <p className="text-faint truncate">{plainMotd(motd) || " "}</p>
            </div>
            <span className="text-faint hidden text-[11px] sm:block">
              How it looks in Minecraft
            </span>
          </div>
        </Row>
        <Row>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4">
            <ChoiceField k="gamemode" label="Game mode" options={GAMEMODES} />
            <ChoiceField k="difficulty" label="Difficulty" options={DIFFICULTIES} />
            <NumberField k="max-players" label="Max players" min={1} max={100000} />
          </div>
        </Row>
        <Toggle
          k="force-gamemode"
          title="Force game mode"
          description="Game mode only applies to new players. Turn this on to put everyone in it each time they join."
        />
      </Section>

      <Section title="Players and security">
        <Toggle
          k="white-list"
          title="Whitelist"
          description="Only players on the whitelist can join."
        >
          {() => <WhitelistButton server={server} />}
        </Toggle>
        <Toggle
          k="online-mode"
          invert
          title="Allow cracked players"
          description="Skips Mojang's account check. Anyone can use any username, including yours."
        >
          {(on) =>
            on && (
              <p className="bg-amber-bg border-amber text-amber-text flex gap-2.5 rounded border-l-4 px-3.5 py-3 text-[13px] leading-snug">
                <TriangleAlertIcon className="text-amber mt-0.5 size-4 shrink-0" />
                Anyone can join as you or an operator and get their rights. The whitelist can't stop
                this. Only use it with people you trust, ideally on your local network.
              </p>
            )
          }
        </Toggle>
        <Toggle k="pvp" title="Player vs player" description="Players can hurt each other." />
        <Toggle
          k="allow-flight"
          title="Allow flight"
          description="Stops the server kicking players for flying. Turn on if mods or plugins let people fly."
        />
      </Section>

      <Section title="World">
        <Row>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <KeyLabel htmlFor="prop-level-seed" keyName="level-seed">
                Seed
              </KeyLabel>
              <div className="flex gap-2">
                <Input
                  id="prop-level-seed"
                  readOnly={editor.exists}
                  placeholder={editor.exists ? "Random" : "Leave empty for a random world"}
                  value={seed}
                  onChange={(e) => editor.set("level-seed", e.target.value)}
                  className={cn(FIELD, editor.exists && "text-muted-foreground")}
                />
                {editor.exists && seed && (
                  <Button variant="outline" className="h-11" onClick={() => copy.copy(seed)}>
                    <CopyIcon />
                    {copy.copied ? "Copied" : "Copy"}
                  </Button>
                )}
              </div>
            </div>
            <NumberField
              k="spawn-protection"
              label="Spawn protection"
              min={0}
              max={1000}
              suffix="blocks around spawn only operators can edit"
            />
          </div>
          <p className="text-muted-foreground text-[13px] leading-snug">
            {editor.exists
              ? "The seed and world type are set when a world is created. To change them, start a new world."
              : "The world is created on the first start, from this seed."}
            {levelType && ` World type: ${worldTypeName(levelType)}.`}
          </p>
        </Row>
        <Toggle
          k="generate-structures"
          title="Generate structures"
          description="Villages, temples and other structures. Only affects new chunks."
        />
        <Toggle
          k="allow-nether"
          title="Allow the Nether"
          description="Turn off to stop players from building Nether portals that work."
        />
        <Toggle
          k="spawn-monsters"
          title="Spawn monsters"
          description="Turn off for a peaceful building server without changing the difficulty."
        />
      </Section>

      <Section title="Performance">
        <Row>
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <ChunkSlider k="view-distance" label="View distance" />
            <ChunkSlider k="simulation-distance" label="Simulation distance" />
          </div>
          <p className="text-muted-foreground text-[13px] leading-snug">
            Lower these first if players see lag. View distance is how far players can see.
            Simulation distance is how far away crops grow and mobs move.
          </p>
        </Row>
      </Section>

      <Section title="Network">
        <Row>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <KeyLabel htmlFor="prop-port" keyName="server-port">
                Port
              </KeyLabel>
              <div className="flex items-center gap-3">
                <Input
                  id="prop-port"
                  readOnly
                  value={server.port}
                  className={cn(FIELD, "text-muted-foreground w-24")}
                />
                <span className="text-muted-foreground text-xs leading-snug">
                  Picked automatically, so your servers never clash.
                </span>
              </div>
            </div>
            <ChoiceField
              k="player-idle-timeout"
              label="Kick idle players after"
              options={IDLE_TIMEOUTS}
            />
          </div>
        </Row>
        <Toggle
          k="enforce-secure-profile"
          title="Require signed chat"
          description="Players must have chat signing on. Turn off if some players can't join because of chat errors."
        />
        <Toggle
          k="hide-online-players"
          title="Hide the player list"
          description="Don't show who is online in the multiplayer server list."
        />
      </Section>
    </>
  );
}

function WhitelistButton({ server }: { server: ServerConfig }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Manage whitelist
        </Button>
      </div>
      <WhitelistDialog server={server} open={open} onOpenChange={setOpen} />
    </>
  );
}

function AllKeysView({ values, managed }: { values: Map<string, string>; managed: string[] }) {
  const editor = useEditor();
  const [filter, setFilter] = useState("");
  const keys = [...values.keys()].filter((k) => k.includes(filter.trim().toLowerCase())).sort();

  return (
    <Section title={`All keys (${values.size})`}>
      <Row>
        <div className="relative max-w-xs">
          <SearchIcon className="text-faint absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            placeholder="Filter"
            aria-label="Filter keys"
            className={cn(FIELD, "h-10 pl-9")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </Row>
      <div className="border-border divide-border divide-y border-t">
        {keys.map((key) => (
          <div
            key={key}
            className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-4 px-5 py-1.5"
          >
            <code className="truncate font-mono text-xs" title={key}>
              {key}
            </code>
            {managed.includes(key) ? (
              <span className="text-faint py-1.5 text-xs">{values.get(key)} (set by the app)</span>
            ) : (
              <Input
                aria-label={key}
                className="bg-rail dark:bg-rail border-border-strong h-8 rounded font-mono text-xs"
                value={editor.value(key)}
                onChange={(e) => editor.set(key, e.target.value)}
              />
            )}
          </div>
        ))}
        {keys.length === 0 && (
          <p className="text-muted-foreground px-5 py-3 text-sm">No matching keys.</p>
        )}
      </div>
    </Section>
  );
}

// ---- The editor -----------------------------------------------------------

export default function PropertiesEditor({
  server,
  status,
}: {
  server: ServerConfig;
  status: ServerStatus;
}) {
  const id = server.id;
  const properties = useProperties(id);
  const save = useSetProperties();
  const restart = useRestartServer();
  const [view, setView] = useState<"simple" | "all">("simple");
  // Edited values by key; everything else shows what's in the file.
  const [draft, setDraft] = useState<Record<string, string>>({});
  // Saved while running, so the running server still has the old values.
  const [savedWhileRunning, setSavedWhileRunning] = useState(false);

  const values = useMemo(
    () => new Map(properties.data?.values.map((p) => [p.key, p.value])),
    [properties.data],
  );

  const running = status === "running" || status === "starting";
  // A restart (or stop) applies what was saved.
  const needsRestart = savedWhileRunning && running;
  if (savedWhileRunning && !running) setSavedWhileRunning(false);

  if (properties.isPending) return <Skeleton className="h-150 rounded" />;
  if (properties.error) {
    return <ErrorState error={properties.error} onRetry={() => properties.refetch()} />;
  }

  const { exists, managed } = properties.data;
  // The create wizard writes a few keys up front; Minecraft fills in the rest
  // (and creates the world) on the first start.
  const generated = exists && (server.lastStartedAt !== null || values.size > 20);
  const fileValue = (key: string) => values.get(key) ?? DEFAULTS[key] ?? "";
  const changes = Object.entries(draft)
    .filter(([key, value]) => value !== fileValue(key))
    .map(([key, value]) => ({ key, value }));
  const invalid = changes.some(
    (c) =>
      (c.key === "max-players" && !inRange(c.value, 1, 100000)) ||
      (c.key === "spawn-protection" && !inRange(c.value, 0, 1000)),
  );

  const editor: Editor = {
    value: (key) => draft[key] ?? fileValue(key),
    set: (key, value) => setDraft((d) => ({ ...d, [key]: value })),
    shows: (key) => values.has(key) || (!generated && CORE.has(key)),
    exists: generated,
  };

  function submit(thenRestart: boolean) {
    save.mutate(
      { id, changes },
      {
        onSuccess: () => {
          setDraft({});
          if (thenRestart) {
            restart.mutate(id, { onError: (e) => toast.error(errorMessage(e)) });
            toast.success("Saved. Restarting the server…");
            return;
          }
          if (running) setSavedWhileRunning(true);
          const gamemode = changes.find((c) => c.key === "gamemode")?.value;
          if (gamemode && status === "running") {
            // The setting only affects new players; offer to switch everyone
            // online now, and make it the default right away.
            toast.success("Saved", {
              description: "Players who are online keep their current game mode.",
              duration: 10_000,
              action: {
                label: "Switch them now",
                onClick: () => {
                  const mode = /^\d$/.test(gamemode) ? GAMEMODES[Number(gamemode)].value : gamemode;
                  const send = (command: string) => api.sendCommand(id, command);
                  send(`defaultgamemode ${mode}`)
                    .then(() => send(`gamemode ${mode} @a`))
                    .catch((e) => toast.error(errorMessage(e)));
                },
              },
            });
            return;
          }
          toast.success("Settings saved");
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  }

  const busy = save.isPending || restart.isPending;
  const canSave = changes.length > 0 && !invalid && !busy;

  return (
    <EditorContext.Provider value={editor}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[22px] leading-tight font-extrabold">Properties</h2>
          <p className="text-muted-foreground mt-1 text-[13px]">
            The settings in server.properties, in plain words.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {exists && (
            <div
              role="radiogroup"
              aria-label="View"
              className="bg-rail border-border flex gap-0.5 rounded border p-0.5"
            >
              {(
                [
                  ["simple", "Simple"],
                  ["all", "All keys"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={view === value}
                  onClick={() => setView(value)}
                  className={cn(
                    "rounded-[3px] px-3 py-1.5 text-xs font-bold",
                    view === value
                      ? "bg-tile text-white"
                      : "text-muted-foreground hover:text-white",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <Button
            onClick={() => submit(false)}
            disabled={!canSave}
            className="h-9 rounded bg-white px-5 text-[13px] font-extrabold tracking-[0.06em] text-[#1b1b1b] uppercase hover:bg-[#e6e6e6]"
          >
            {save.isPending && <LoaderCircleIcon className="animate-spin" />}
            Save
          </Button>
        </div>
      </div>

      {running && (changes.length > 0 || needsRestart) && (
        <div className="bg-amber-bg border-amber flex flex-wrap items-center justify-between gap-3 rounded border-l-4 px-4 py-2.5">
          <p className="text-amber-text text-[13px]">
            {changes.length > 0
              ? `${changes.length} change${changes.length === 1 ? "" : "s"} apply the next time the server starts.`
              : "Saved changes apply the next time the server starts."}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || invalid || status !== "running"}
            onClick={() =>
              changes.length > 0
                ? submit(true)
                : restart.mutate(id, { onError: (e) => toast.error(errorMessage(e)) })
            }
            className="border-amber/60 text-amber-text hover:bg-amber/10 bg-transparent"
          >
            {changes.length > 0 ? "Save and restart" : "Restart now"}
          </Button>
        </div>
      )}

      {!generated && (
        <p className="bg-card text-muted-foreground flex items-center gap-2.5 rounded px-4 py-3 text-[13px]">
          <InfoIcon className="size-4 shrink-0" />
          Minecraft creates the full list of settings on the first start. These ones can be set
          already.
        </p>
      )}

      {view === "simple" || !exists ? (
        <SimpleView server={server} />
      ) : (
        <AllKeysView values={values} managed={managed} />
      )}
    </EditorContext.Provider>
  );
}
