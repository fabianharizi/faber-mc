import { useRef, type ChangeEvent } from "react";
import { InfoIcon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import Banner from "@/components/Banner";
import ErrorState from "@/components/ErrorState";
import type { McVersion } from "@/api/servers";
import { PLATFORMS, platformName } from "@/api/servers";
import { BANNERS, SERVER_ICONS, type BannerName, type ServerIconName } from "@/lib/art";
import { cn } from "@/lib/utils";
import {
  FIELD_CLASS,
  FieldLabel,
  Hint,
  Legend,
  OptionCard,
  RecommendedBadge,
  StepHeading,
} from "./parts";
import { iconPng, type WizardProps } from "./wizard";

/** Pictures bigger than this are refused before decoding. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const pickRing = (selected: boolean) =>
  cn(
    "overflow-hidden rounded border-2 bg-rail outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
    selected ? "border-white" : "border-border hover:border-border-strong",
  );

export default function BasicsStep({
  state,
  update,
  versions,
  selectedVersion,
}: WizardProps & {
  versions: { data?: McVersion[]; error: Error | null; isPending: boolean; refetch: () => void };
  selectedVersion: string;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const iconUrl =
    state.icon === "custom" && state.customIcon
      ? state.customIcon.url
      : SERVER_ICONS[state.icon as ServerIconName];

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so picking the same file again still fires
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error("That picture is too big. Pick one under 10 MB.");
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      update({ icon: "custom", customIcon: await iconPng(url, true) });
    } catch {
      toast.error("Couldn't read that picture. Try a PNG or JPEG.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return (
    <>
      <StepHeading title="Let's set up your server">
        Give it a name and a look, and pick what runs it. You can change everything later except the
        software.
      </StepHeading>

      <Banner banner={state.banner} className="h-36 rounded" gradient="from-black/0 to-black/60">
        <span className="bg-console/85 text-soft absolute top-3 right-3 rounded-[3px] px-2 py-0.5 text-[10px] font-extrabold tracking-[0.1em] uppercase">
          Preview
        </span>
        <div className="absolute inset-x-5 bottom-4 flex items-end gap-3">
          <img
            src={iconUrl}
            alt=""
            draggable={false}
            className="pixelated size-11 shrink-0 border-3 border-white"
          />
          <div className="min-w-0">
            <p className="truncate text-2xl leading-tight font-extrabold [text-shadow:0_2px_12px_rgba(0,0,0,0.5)]">
              {state.name.trim() || "My server"}
            </p>
            <p className="text-soft text-xs">
              {platformName(state.platform)} {selectedVersion}
            </p>
          </div>
        </div>
      </Banner>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="name">Server name</FieldLabel>
          <Input
            id="name"
            autoFocus
            maxLength={48}
            placeholder="Survival with friends"
            value={state.name}
            onChange={(e) => update({ name: e.target.value })}
            className={FIELD_CLASS}
          />
          <Hint>Only you see this. Players see the server message.</Hint>
        </div>
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="version">Minecraft version</FieldLabel>
          {versions.error ? (
            <ErrorState error={versions.error} onRetry={() => versions.refetch()} />
          ) : (
            <Select
              value={selectedVersion}
              onValueChange={(version) => update({ version })}
              disabled={versions.isPending}
            >
              <SelectTrigger
                id="version"
                className={cn(FIELD_CLASS, "w-full data-[size=default]:h-11")}
              >
                <SelectValue placeholder={versions.isPending ? "Loading versions…" : "Pick one"} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {versions.data?.map((v, i) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.id}
                    {i === 0 && <span className="text-muted-foreground"> (latest)</span>}
                    {v.kind !== "release" && (
                      <span className="text-muted-foreground"> (snapshot)</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <label className="text-muted-foreground flex w-fit items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={state.snapshots}
              onChange={(e) => update({ snapshots: e.target.checked })}
              className="accent-green size-3.5"
            />
            Show snapshots
          </label>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <fieldset className="flex flex-col">
          <Legend>Server icon</Legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SERVER_ICONS) as ServerIconName[]).map((name) => (
              <button
                key={name}
                type="button"
                aria-label={`${name} icon`}
                aria-pressed={state.icon === name}
                onClick={() => update({ icon: name })}
                className={cn(pickRing(state.icon === name), "p-1")}
              >
                <img src={SERVER_ICONS[name]} alt="" className="pixelated size-8" />
              </button>
            ))}
            {state.customIcon && (
              <button
                type="button"
                aria-label="Your picture"
                aria-pressed={state.icon === "custom"}
                onClick={() => update({ icon: "custom" })}
                className={cn(pickRing(state.icon === "custom"), "p-1")}
              >
                <img src={state.customIcon.url} alt="" className="size-8" />
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="border-border-strong text-soft hover:border-faint flex h-11 items-center gap-1.5 rounded border-2 border-dashed px-3 text-[13px] font-bold"
            >
              <UploadIcon className="size-3.5" />
              Upload
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={upload}
            />
          </div>
          <Hint className="mt-2">Shown in Minecraft's server list. We resize it to 64×64.</Hint>
        </fieldset>
        <fieldset className="flex flex-col">
          <Legend>Banner</Legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(BANNERS) as BannerName[]).map((name) => (
              <button
                key={name}
                type="button"
                aria-label={`${name} banner`}
                aria-pressed={state.banner === name}
                onClick={() => update({ banner: name })}
                className={pickRing(state.banner === name)}
              >
                <img
                  src={BANNERS[name]}
                  alt=""
                  className="pixelated block h-10 w-13 object-cover"
                />
              </button>
            ))}
          </div>
          <Hint className="mt-2">Only shown in this app, at the top of the server page.</Hint>
        </fieldset>
      </div>

      <fieldset>
        <Legend>Server software</Legend>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {PLATFORMS.map((p) => (
            <OptionCard
              key={p.id}
              selected={state.platform === p.id}
              onClick={() => update({ platform: p.id })}
              className="min-h-32 gap-2"
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-base font-extrabold">{p.name}</b>
                {p.recommended && <RecommendedBadge />}
              </span>
              <span className="text-[13px] leading-snug text-[#d0d0d0]">{p.description}</span>
              <span className="text-faint mt-auto text-xs">{p.extras}</span>
            </OptionCard>
          ))}
        </div>
      </fieldset>

      <p className="bg-card text-muted-foreground flex items-center gap-2.5 rounded px-4 py-3 text-xs">
        <InfoIcon className="size-4 shrink-0" />
        No Java install needed. We download the right Java for {selectedVersion ||
          "this version"}{" "}
        the first time you start the server.
      </p>
    </>
  );
}
