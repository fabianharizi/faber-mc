import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { platformName } from "@/api/servers";
import { cn } from "@/lib/utils";
import { FIELD_CLASS, FieldLabel, Legend, OptionCard, StepHeading } from "./parts";
import {
  MIN_MEMORY_GB,
  memoryVerdict,
  type Difficulty,
  type GameMode,
  type WizardProps,
  type WorldType,
} from "./wizard";

const MODES: { id: GameMode; name: string; description: string }[] = [
  { id: "survival", name: "Survival", description: "Gather, build and stay alive." },
  { id: "creative", name: "Creative", description: "Unlimited blocks and flying." },
  { id: "adventure", name: "Adventure", description: "For maps: players can't break blocks." },
  { id: "hardcore", name: "Hardcore", description: "Survival with one life." },
];

const DIFFICULTIES: { id: Difficulty; name: string }[] = [
  { id: "peaceful", name: "Peaceful" },
  { id: "easy", name: "Easy" },
  { id: "normal", name: "Normal" },
  { id: "hard", name: "Hard" },
];

const WORLD_TYPES: { id: WorldType; name: string }[] = [
  { id: "default", name: "Default" },
  { id: "flat", name: "Superflat" },
  { id: "largeBiomes", name: "Large biomes" },
  { id: "amplified", name: "Amplified" },
];

export default function GameplayStep({
  state,
  update,
  maxMemoryGb,
  totalMemoryMb,
}: WizardProps & { maxMemoryGb: number; totalMemoryMb: number | null }) {
  const hardcore = state.mode === "hardcore";
  const difficulty = hardcore ? "hard" : state.difficulty;
  const verdict = memoryVerdict(state.memoryGb, platformName(state.platform));

  return (
    <>
      <StepHeading title="How do you want to play?">
        These go into server.properties. You can change them any time on the Properties tab.
      </StepHeading>

      <fieldset>
        <Legend>Game mode</Legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5">
          {MODES.map((m) => (
            <OptionCard
              key={m.id}
              selected={state.mode === m.id}
              onClick={() => update({ mode: m.id })}
            >
              <b className="text-base font-extrabold">{m.name}</b>
              <span className="text-[13px] leading-snug text-[#d0d0d0]">{m.description}</span>
            </OptionCard>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <Legend>Difficulty</Legend>
        <div
          role="radiogroup"
          aria-label="Difficulty"
          className="bg-rail border-border grid grid-cols-4 gap-1 rounded border p-1"
        >
          {DIFFICULTIES.map((d) => {
            const selected = difficulty === d.id;
            const locked = hardcore && d.id !== "hard";
            return (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={locked}
                onClick={() => update({ difficulty: d.id })}
                className={cn(
                  "focus-visible:ring-ring/60 h-10 rounded-[3px] text-sm font-bold outline-none focus-visible:ring-3",
                  selected
                    ? "bg-green text-white"
                    : locked
                      ? "cursor-not-allowed text-[#6a6a6a]"
                      : "hover:bg-tile text-[#d0d0d0]",
                )}
              >
                {d.name}
              </button>
            );
          })}
        </div>
        {hardcore && (
          <p className="text-muted-foreground mt-2 text-[13px]">Hardcore always plays on Hard.</p>
        )}
      </fieldset>

      <div className="bg-card flex flex-col gap-3 rounded p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <FieldLabel id="memory-label">Memory</FieldLabel>
          <b className="text-[26px] font-extrabold">{state.memoryGb} GB</b>
        </div>
        <Slider
          aria-labelledby="memory-label"
          min={MIN_MEMORY_GB}
          max={maxMemoryGb}
          step={1}
          value={[Math.min(state.memoryGb, maxMemoryGb)]}
          onValueChange={([memoryGb]) => update({ memoryGb })}
        />
        <div className="text-faint flex justify-between text-xs">
          <span>{MIN_MEMORY_GB} GB</span>
          {totalMemoryMb !== null && <span>This PC has {Math.round(totalMemoryMb / 1024)} GB</span>}
          <span>{maxMemoryGb} GB</span>
        </div>
        <p className="text-muted-foreground flex items-start gap-2.5 text-[13px] leading-snug">
          <span
            aria-hidden
            className={cn(
              "mt-1 size-2.5 shrink-0 rounded-full",
              verdict.good ? "bg-green-bright" : "bg-amber",
            )}
          />
          {verdict.text}
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="world-type">World type</FieldLabel>
          <Select
            value={state.worldType}
            onValueChange={(worldType) => update({ worldType: worldType as WorldType })}
          >
            <SelectTrigger
              id="world-type"
              className={cn(FIELD_CLASS, "w-full data-[size=default]:h-11")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WORLD_TYPES.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="seed" optional>
            Seed
          </FieldLabel>
          <Input
            id="seed"
            maxLength={100}
            placeholder="Leave empty for a random world"
            value={state.seed}
            onChange={(e) => update({ seed: e.target.value })}
            className={FIELD_CLASS}
          />
        </div>
      </div>
    </>
  );
}
