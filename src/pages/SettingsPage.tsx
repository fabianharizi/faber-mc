import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FileTextIcon, FolderOpenIcon, Loader2Icon, ScrollTextIcon } from "lucide-react";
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
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { OptionCard } from "@/components/choice";
import ErrorState from "@/components/ErrorState";
import { Row, Section } from "@/components/SettingsSection";
import ConnectPlayitDialog from "@/components/sharing/ConnectPlayitDialog";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/api/errors";
import {
  keys,
  useAppInfo,
  useAutostart,
  useJavaRuntimes,
  usePlayit,
  useRemoveJavaRuntime,
  useSetAutostart,
  useSettings,
  useUpdateSettings,
} from "@/api/queries";
import { api, type AppSettings } from "@/api/servers";
import { formatBytes } from "@/lib/format";
import { EULA_URL, PLAYIT_DASHBOARD_URL } from "@/lib/links";
import { START_AT_LOGIN_LABEL } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { maxMemoryGb } from "@/pages/create/wizard";

const SECTIONS = [
  { id: "general", name: "General" },
  { id: "servers", name: "Servers" },
  { id: "java", name: "Java" },
  { id: "playit", name: "playit.gg" },
  { id: "about", name: "About" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

export default function SettingsPage() {
  const [active, setActive] = useState<SectionId>("general");

  // Highlight the section at the top of the view while scrolling.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length > 0) setActive(visible[0].target.id.slice(4) as SectionId);
      },
      { rootMargin: "0px 0px -75% 0px" },
    );
    for (const s of SECTIONS) {
      const el = document.getElementById(`set-${s.id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  function jump(id: SectionId) {
    setActive(id);
    document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="px-10 pt-8 pb-10">
      <h1 className="text-[28px] leading-tight font-extrabold">Settings</h1>
      <p className="text-muted-foreground mt-1.5">
        These apply to the whole app. Each server's own settings are on its page.
      </p>

      <div className="mt-7 flex items-start gap-6">
        <nav
          aria-label="Settings sections"
          className="sticky top-6 flex w-34 shrink-0 flex-col gap-0.5"
        >
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={active === s.id ? "true" : undefined}
              onClick={() => jump(s.id)}
              className={cn(
                "rounded px-2.5 py-2 text-left text-[13px] font-bold transition-colors",
                active === s.id
                  ? "bg-tile text-white"
                  : "text-muted-foreground hover:bg-tile/50 hover:text-white",
              )}
            >
              {s.name}
            </button>
          ))}
        </nav>

        <div className="flex max-w-[680px] min-w-0 flex-1 flex-col gap-4">
          <GeneralSection />
          <ServersSection />
          <JavaSection />
          <PlayitSection />
          <AboutSection />
        </div>
      </div>
    </div>
  );
}

/** Saves app settings, merging in one change. */
function useSaveSettings() {
  const settings = useSettings();
  const update = useUpdateSettings();
  return {
    settings: settings.data,
    saving: update.isPending,
    save: (changes: Partial<AppSettings>) => {
      if (!settings.data) return;
      update.mutate(
        { ...settings.data, ...changes },
        { onError: (e) => toast.error(errorMessage(e)) },
      );
    },
  };
}

// ---- Sections ---------------------------------------------------------------

function GeneralSection() {
  const { settings, saving, save } = useSaveSettings();
  const closeToTray = settings?.closeToTray ?? true;
  const options = [
    {
      tray: true,
      name: "Keep running in the tray",
      description: "Servers stay online. Open the app again from the tray icon.",
    },
    {
      tray: false,
      name: "Quit and stop servers",
      description: "Every server is stopped safely before the app closes.",
    },
  ];

  return (
    <Section id="set-general" title="General">
      <Row
        title="When you close the window"
        description="Running servers keep going in the tray unless you choose to quit."
      >
        <div
          role="radiogroup"
          aria-label="When you close the window"
          className="grid gap-2.5 sm:grid-cols-2"
        >
          {options.map((o) => (
            <OptionCard
              key={o.name}
              role="radio"
              aria-pressed={undefined}
              aria-checked={closeToTray === o.tray}
              selected={closeToTray === o.tray}
              disabled={!settings || saving}
              onClick={() => save({ closeToTray: o.tray })}
              className="gap-1 p-3.5"
            >
              <b className="text-sm font-extrabold">{o.name}</b>
              <span className="text-muted-foreground text-xs leading-snug">{o.description}</span>
            </OptionCard>
          ))}
        </div>
      </Row>
      <StartAtLogin />
      <Row
        title="Install updates automatically"
        description="When Faber opens and a new version is out, it installs it before any server starts. When this is off, an update button shows in the bar on the left."
        control={
          <Switch
            size="lg"
            aria-label="Install updates automatically"
            checked={settings?.autoUpdate ?? true}
            disabled={!settings || saving}
            onCheckedChange={(autoUpdate) => save({ autoUpdate })}
          />
        }
      />
      <Row
        title="Language"
        description="More languages will come from the community."
        control={
          <select
            aria-label="Language"
            disabled
            className="bg-rail border-border-strong h-10 w-32 rounded border px-3 text-sm"
          >
            <option>English</option>
          </select>
        }
      />
    </Section>
  );
}

function StartAtLogin() {
  const enabled = useAutostart();
  const set = useSetAutostart();
  return (
    <Row
      title={START_AT_LOGIN_LABEL}
      description={`Opens Faber in the tray when you log in. Servers set to "Start when Faber opens" then start by themselves.`}
      control={
        <Switch
          size="lg"
          aria-label={START_AT_LOGIN_LABEL}
          checked={set.isPending ? set.variables : (enabled.data ?? false)}
          disabled={enabled.isPending || set.isPending}
          onCheckedChange={(on) => set.mutate(on, { onError: (e) => toast.error(errorMessage(e)) })}
        />
      }
    />
  );
}

function ServersSection() {
  const info = useAppInfo();
  const { settings, save } = useSaveSettings();
  const maxGb = maxMemoryGb(info.data?.totalMemoryMb);
  const savedGb = Math.round((settings?.defaultMemoryMb ?? 4096) / 1024);
  // While dragging, show the slider's value; save when let go.
  const [dragGb, setDragGb] = useState<number | null>(null);
  const shownGb = Math.min(dragGb ?? savedGb, maxGb);
  const dataDir = info.data?.dataDir;
  const separator = dataDir?.includes("\\") ? "\\" : "/";

  return (
    <Section id="set-servers" title="Servers">
      <Row title="Server folder" description="Where worlds, plugins and backups are saved.">
        <div className="flex flex-wrap items-center gap-2">
          <code className="bg-rail border-border min-w-0 flex-1 truncate rounded border px-3 py-2 font-mono text-xs">
            {dataDir ? `${dataDir}${separator}servers` : "…"}
          </code>
          <Button variant="outline" disabled title="Moving the folder comes in a later update">
            Change
          </Button>
          <Button
            variant="outline"
            onClick={() => api.openDataFolder(true).catch((e) => toast.error(errorMessage(e)))}
          >
            <FolderOpenIcon />
            Open
          </Button>
        </div>
      </Row>
      <Row
        title="Default memory for new servers"
        description="You can still change it per server."
        control={
          <>
            <Slider
              aria-label="Default memory"
              className="w-36"
              min={1}
              max={maxGb}
              step={1}
              disabled={!settings}
              value={[shownGb]}
              onValueChange={([gb]) => setDragGb(gb)}
              onValueCommit={([gb]) => {
                setDragGb(null);
                save({ defaultMemoryMb: gb * 1024 });
              }}
            />
            <b className="w-11 text-right text-sm font-extrabold">{shownGb} GB</b>
          </>
        }
      />
      <Row
        title="Back up before updating a server"
        description="Saves a copy of the world before changing its Minecraft version. Restore it from the server's Backups tab."
        control={
          <Switch
            size="lg"
            aria-label="Back up before updating a server"
            checked={settings?.backupBeforeUpdate ?? true}
            disabled={!settings}
            onCheckedChange={(backupBeforeUpdate) => save({ backupBeforeUpdate })}
          />
        }
      />
      <Row
        title="Ask before stopping running servers"
        description="Shows a warning when you quit the app with servers running. Always on for now."
        control={
          <Switch size="lg" aria-label="Ask before stopping running servers" checked disabled />
        }
      />
    </Section>
  );
}

function JavaSection() {
  const runtimes = useJavaRuntimes();
  const remove = useRemoveJavaRuntime();

  return (
    <Section id="set-java" title="Java">
      <Row
        title="Java runtimes"
        description="Downloaded automatically when a server needs them. Shared between servers."
      >
        {runtimes.error ? (
          <ErrorState error={runtimes.error} onRetry={() => runtimes.refetch()} />
        ) : runtimes.data?.length === 0 ? (
          <p className="text-faint text-[13px]">
            None yet. Starting a server for the first time downloads the Java it needs.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {runtimes.data?.map((r) => {
              const used = r.usedBy.length > 0;
              return (
                <li
                  key={r.major}
                  className="bg-app flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 rounded px-3.5 py-2"
                >
                  <b className="w-16 text-sm">Java {r.major}</b>
                  <span
                    className="text-muted-foreground flex-1 text-xs"
                    title={r.usedBy.join(", ")}
                  >
                    Temurin {r.version ?? r.major} · {formatBytes(r.sizeBytes)} ·{" "}
                    {used
                      ? `used by ${r.usedBy.length} server${r.usedBy.length === 1 ? "" : "s"}`
                      : "not used"}
                  </span>
                  {used ? (
                    <span className="text-green-text text-[11px] font-extrabold tracking-[0.08em] uppercase">
                      In use
                    </span>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={remove.isPending}
                      onClick={() =>
                        remove.mutate(r.major, {
                          onSuccess: () => toast.success(`Removed Java ${r.major}`),
                          onError: (e) => toast.error(errorMessage(e)),
                        })
                      }
                    >
                      Remove
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Row>
      <Row
        title="Download Java automatically"
        description="Always on for now. Picking your own Java install comes later."
        control={<Switch size="lg" aria-label="Download Java automatically" checked disabled />}
      />
    </Section>
  );
}

function PlayitSection() {
  const { data: playit } = usePlayit();
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const connected = playit?.connected ?? false;
  // Only known while the agent runs (e.g. "Please verify your email address").
  const notices = connected ? (playit?.agent.notices ?? []) : [];

  const disconnect = () => {
    setBusy(true);
    api
      .playitDisconnect()
      .then(() => toast.success("Disconnected from playit.gg"))
      .catch((e: unknown) => toast.error(errorMessage(e)))
      .finally(() => setBusy(false));
  };

  return (
    <Section id="set-playit" title="playit.gg">
      <Row
        title={connected ? "Connected" : "Not connected"}
        description={
          connected
            ? "Each server shared through playit.gg gets its own tunnel and address on your account."
            : "Connect a free playit.gg account to share servers without touching your router. You can also do this the first time you share a server."
        }
        control={
          connected ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => void openUrl(PLAYIT_DASHBOARD_URL)}>
                Open playit.gg
              </Button>
              <Button
                variant="destructive-outline"
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                Disconnect
              </Button>
            </div>
          ) : (
            <Button variant="outline" onClick={() => setConnecting(true)}>
              Connect
            </Button>
          )
        }
      />
      {notices.length > 0 && (
        <ul className="bg-amber-bg text-amber-text flex flex-col gap-1 rounded px-3.5 py-2.5 text-[13px]">
          {notices.map((n) => (
            <li key={n}>playit.gg: {n}</li>
          ))}
        </ul>
      )}
      <ConnectPlayitDialog open={connecting} onOpenChange={setConnecting} />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect playit.gg?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes your servers' tunnels from your playit.gg account, so their current
              addresses stop working. If you connect again, each server gets a new address.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={disconnect}>Disconnect</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Row
        title="Keep the tunnel agent running only while servers are"
        description="Stops playit.gg in the background when no server that uses it is running."
        control={
          <Switch
            size="lg"
            aria-label="Keep the tunnel agent running only while servers are"
            checked
            disabled
          />
        }
      />
    </Section>
  );
}

function AboutSection() {
  const info = useAppInfo();
  return (
    <Section id="set-about" title="About">
      <Row
        title={`Faber ${info.data?.version ?? ""}`}
        description="Faber looks for updates when it opens and twice a day."
        control={<CheckForUpdatesButton />}
      />
      <Row
        title="Logs"
        description="Something went wrong? Export the app's logs and attach the file to a bug report. They hold no passwords or keys."
        control={<ExportLogsButton />}
      />
      <Row
        title="Licenses"
        description="Faber is built with open-source software, and bundles the playit.gg agent."
        control={<LicensesButton />}
      />
      <Row
        title="App data"
        description="Servers, downloaded Java and settings. Useful for bug reports."
        control={
          <Button
            variant="outline"
            onClick={() => api.openDataFolder().catch((e) => toast.error(errorMessage(e)))}
          >
            <FolderOpenIcon />
            Open folder
          </Button>
        }
      />
      <p className="text-faint border-border border-t px-5 py-4 text-xs leading-normal">
        Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
        Running a server means accepting the{" "}
        <button
          type="button"
          onClick={() => void openUrl(EULA_URL)}
          className="text-soft underline underline-offset-2 hover:text-white"
        >
          Minecraft EULA
        </button>
        .
      </p>
    </Section>
  );
}

function ExportLogsButton() {
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    api
      .exportLogs()
      .then((path) => toast.success("Logs saved to your Downloads folder", { description: path }))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Button variant="outline" disabled={busy} onClick={run}>
      {busy ? <Loader2Icon className="animate-spin" /> : <FileTextIcon />}
      Export logs
    </Button>
  );
}

function LicensesButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <ScrollTextIcon />
        View licenses
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Open-source licenses</DialogTitle>
            <DialogDescription>
              Faber is free software under the GNU GPL, version 3. Below is the software it's built
              with, and the license each one comes with.
            </DialogDescription>
          </DialogHeader>
          {open && <Notices />}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** `public/third-party-notices.txt`, written by `pnpm notices` for releases. */
function Notices() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/third-party-notices.txt")
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      // Vite answers unknown paths with the app's page in development.
      .then((t) => (t.trimStart().startsWith("<") ? Promise.reject(new Error("missing")) : t))
      .catch(() => "The license list is added when the app is built for release (pnpm notices).")
      .then((t) => !cancelled && setText(t));
    return () => {
      cancelled = true;
    };
  }, []);
  if (text === null) {
    return <Loader2Icon className="text-muted-foreground mx-auto size-5 animate-spin" />;
  }
  return (
    <pre className="bg-rail min-h-0 flex-1 overflow-auto rounded-md p-4 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
      {text}
    </pre>
  );
}

function CheckForUpdatesButton() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const check = () => {
    setBusy(true);
    api
      .checkForUpdate()
      .then((update) => {
        client.setQueryData(keys.update, update);
        if (update) {
          toast.success(`Faber ${update.version} is out`, {
            description: "Install it with the green button in the bar on the left.",
          });
        } else {
          toast.success("Faber is up to date");
        }
      })
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Button variant="outline" disabled={busy} onClick={check}>
      {busy && <Loader2Icon className="animate-spin" />}
      Check for updates
    </Button>
  );
}
