import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { CheckIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/api/errors";
import { useAppInfo, useCreateServer, useSettings, useVersions } from "@/api/queries";
import { SERVER_ICONS } from "@/lib/art";
import { cn } from "@/lib/utils";
import BasicsStep from "./BasicsStep";
import GameplayStep from "./GameplayStep";
import PlayersStep from "./PlayersStep";
import SharingStep from "./SharingStep";
import {
  iconPng,
  initialState,
  maxMemoryGb,
  playersStepValid,
  rememberUsername,
  wizardProperties,
  type WizardState,
} from "./wizard";

const STEPS = ["Basics", "Gameplay", "Players", "Sharing"] as const;

export default function CreateServerPage() {
  const navigate = useNavigate();
  const createServer = useCreateServer();
  const info = useAppInfo();
  const settings = useSettings();
  // Settings are usually cached already (the title bar reads them).
  const [state, setState] = useState<WizardState>(() =>
    initialState(Math.round((settings.data?.defaultMemoryMb ?? 4096) / 1024)),
  );
  const [step, setStep] = useState(0);
  /** The furthest step reached, so the step bar can jump back and forth. */
  const [reached, setReached] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const update = (changes: Partial<WizardState>) => setState((s) => ({ ...s, ...changes }));

  const versions = useVersions(state.platform, state.snapshots);
  // A picked version stays only if the current list has it.
  const selectedVersion =
    (state.version && versions.data?.some((v) => v.id === state.version) ? state.version : null) ??
    versions.data?.[0]?.id ??
    "";

  const totalMemoryMb = info.data?.totalMemoryMb ?? null;
  const maxGb = maxMemoryGb(totalMemoryMb);

  const stepValid = [
    state.name.trim() !== "" && selectedVersion !== "",
    true,
    playersStepValid(state),
    true,
  ];
  const canContinue = stepValid[step];
  const allValid = stepValid.every(Boolean);
  const busy = preparing || createServer.isPending;
  const last = step === STEPS.length - 1;

  function goTo(next: number) {
    setStep(next);
    setReached((r) => Math.max(r, next));
    scroller.current?.scrollTo({ top: 0 });
  }

  async function create() {
    setPreparing(true);
    // Presets are drawn as 64×64 PNGs too, so Minecraft's server list shows them.
    let icon = state.icon === "custom" ? state.customIcon : null;
    if (state.icon !== "custom") {
      icon = await iconPng(SERVER_ICONS[state.icon], false).catch(() => null);
    }
    setPreparing(false);
    const owner = state.owner.trim();
    createServer.mutate(
      {
        server: {
          name: state.name.trim(),
          platform: state.platform,
          mcVersion: selectedVersion,
          memoryMb: Math.min(state.memoryGb, maxGb) * 1024,
          banner: state.banner,
          icon: icon ? state.icon : "grass",
          sharing: state.sharing,
        },
        setup: {
          properties: wizardProperties(state, selectedVersion),
          owner: owner || undefined,
          iconPng: icon?.png,
        },
      },
      {
        onSuccess: (server) => {
          rememberUsername(owner);
          toast.success(`Created “${server.name}”`);
          navigate(`/servers/${server.id}`, { replace: true });
        },
      },
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canContinue || busy) return;
    if (!last) goTo(step + 1);
    else if (allValid) void create();
  }

  return (
    <form onSubmit={submit} className="flex h-full flex-col">
      <div className="bg-rail border-border-bar flex shrink-0 items-center gap-2 border-b pr-6 pl-4">
        <nav aria-label="Steps" className="flex flex-1 flex-wrap">
          {STEPS.map((name, i) => {
            const current = i === step;
            const done = i < step || (i <= reached && i !== step && stepValid[i]);
            const reachable = i <= reached && stepValid.slice(0, i).every(Boolean);
            return (
              <button
                key={name}
                type="button"
                aria-current={current ? "step" : undefined}
                disabled={!reachable || current || busy}
                onClick={() => goTo(i)}
                className={cn(
                  "flex h-13 items-center gap-2 border-b-3 px-3.5 text-xs font-extrabold tracking-[0.1em] uppercase",
                  current ? "border-green text-white" : "border-transparent",
                  !current &&
                    (reachable ? "text-muted-foreground hover:text-white" : "text-[#8f8f8f]"),
                )}
              >
                <span
                  className={cn(
                    "grid size-5 place-items-center rounded-full text-[11px] tracking-normal",
                    current
                      ? "bg-white text-rail"
                      : done
                        ? "bg-green text-white"
                        : "border-2 border-[#5a5a5a]",
                  )}
                >
                  {done && !current ? <CheckIcon className="size-3" strokeWidth={3.5} /> : i + 1}
                </span>
                {name}
              </button>
            );
          })}
        </nav>
        <Link
          to="/servers"
          className="text-muted-foreground flex items-center gap-1.5 text-[13px] font-bold hover:text-white"
        >
          <XIcon className="size-3.5" strokeWidth={2.5} />
          Cancel
        </Link>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[880px] flex-col gap-7 px-10 pt-8 pb-10">
          {step === 0 && (
            <BasicsStep
              state={state}
              update={update}
              versions={versions}
              selectedVersion={selectedVersion}
            />
          )}
          {step === 1 && (
            <GameplayStep
              state={state}
              update={update}
              maxMemoryGb={maxGb}
              totalMemoryMb={totalMemoryMb}
            />
          )}
          {step === 2 && <PlayersStep state={state} update={update} />}
          {step === 3 && <SharingStep state={state} update={update} />}

          {createServer.error && (
            <p className="text-red-soft text-sm">{errorMessage(createServer.error)}</p>
          )}
        </div>
      </div>

      <div className="bg-rail border-border-bar grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-5 border-t px-10 py-4">
        <div>
          {step > 0 && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={busy}
              onClick={() => goTo(step - 1)}
            >
              Back
            </Button>
          )}
        </div>
        <Button type="submit" variant="green" size="play" disabled={!canContinue || busy}>
          {busy && <LoaderCircleIcon className="size-5 animate-spin" />}
          {last ? "Create server" : "Continue"}
        </Button>
        <span className="text-muted-foreground text-right text-[13px]">
          Step {step + 1} of {STEPS.length}
        </span>
      </div>
    </form>
  );
}
