import {
  CheckIcon,
  CloudIcon,
  MinusIcon,
  RouterIcon,
  WifiIcon,
  type LucideIcon,
} from "lucide-react";
import type { Sharing } from "@/api/servers";
import { cn } from "@/lib/utils";
import { RecommendedBadge, StepHeading } from "./parts";
import type { WizardProps } from "./wizard";

const METHODS: {
  id: Sharing;
  name: string;
  icon: LucideIcon;
  recommended?: boolean;
  tagline: string;
  pros: string[];
  cons: string[];
  next: { title: string; body: string };
}[] = [
  {
    id: "playit",
    name: "playit.gg tunnel",
    icon: CloudIcon,
    recommended: true,
    tagline: "Friends join with a short address. Works on almost any network.",
    pros: ["No router setup", "Your home IP stays hidden", "Works behind CGNAT, hotspots, dorms"],
    cons: ["Needs a free playit.gg account", "A little extra ping"],
    next: {
      title: "First time only: connect playit.gg",
      body: "The first time you share a server, we open playit.gg in your browser so you can approve this computer. It takes about a minute.",
    },
  },
  {
    id: "portForward",
    name: "Port forwarding",
    icon: RouterIcon,
    tagline: "Friends connect straight to your computer. For people who know their network.",
    pros: ["Lowest ping", "No third-party service"],
    cons: ["Shows your home IP to every player", "Doesn't work behind CGNAT", "Your IP can change"],
    next: {
      title: "We'll check your router when the server starts",
      body: "If your router supports UPnP, we open the port automatically and close it when the server stops. If your network can't be reached from outside, we'll tell you and suggest playit.gg.",
    },
  },
  {
    id: "lan",
    name: "Local network only",
    icon: WifiIcon,
    tagline: "Only devices on your Wi-Fi or LAN can join.",
    pros: ["Nothing exposed to the internet", "Best ping"],
    cons: ["Friends must be on the same network"],
    next: {
      title: "Your address will look like 192.168.1.23:25565",
      body: "Anyone on the same network can join with it. Nothing is opened to the internet.",
    },
  },
];

export default function SharingStep({ state, update }: WizardProps) {
  const current = METHODS.find((m) => m.id === state.sharing) ?? METHODS[0];

  return (
    <>
      <StepHeading title="How will friends connect?">
        You can switch any time from the server page, even while it's running.
      </StepHeading>

      <div role="radiogroup" aria-label="How friends connect" className="flex flex-col gap-2.5">
        {METHODS.map((m) => {
          const selected = m.id === state.sharing;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => update({ sharing: m.id })}
              className={cn(
                "flex w-full flex-col gap-3.5 rounded border-2 p-4.5 text-left transition-colors outline-none",
                "focus-visible:ring-ring/60 focus-visible:ring-3",
                selected
                  ? "border-green bg-card-hover"
                  : "border-border hover:border-border-strong bg-[#2c2c2c] hover:bg-[#313131]",
              )}
            >
              <span className="flex items-start gap-4">
                <span className="bg-rail grid size-10 shrink-0 place-items-center rounded">
                  <m.icon className="size-5" />
                </span>
                <span className="flex flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <b className="text-[17px] font-extrabold">{m.name}</b>
                    {m.recommended && <RecommendedBadge />}
                  </span>
                  <span className="text-[13px] text-[#d0d0d0]">{m.tagline}</span>
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "grid size-5.5 shrink-0 place-items-center rounded-full border-2",
                    selected ? "border-green-bright" : "border-[#5a5a5a]",
                  )}
                >
                  {selected && <span className="bg-green-bright size-2.5 rounded-full" />}
                </span>
              </span>
              <span className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-6 gap-y-1.5 pl-14 text-[13px] leading-snug text-[#e0e0e0]">
                <span className="flex flex-col gap-1.5">
                  {m.pros.map((text) => (
                    <span key={text} className="flex gap-2">
                      <CheckIcon
                        className="text-green-bright mt-0.5 size-3.5 shrink-0"
                        strokeWidth={3}
                      />
                      {text}
                    </span>
                  ))}
                </span>
                <span className="flex flex-col gap-1.5">
                  {m.cons.map((text) => (
                    <span key={text} className="flex gap-2">
                      <MinusIcon className="text-amber mt-0.5 size-3.5 shrink-0" strokeWidth={3} />
                      {text}
                    </span>
                  ))}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="bg-card border-green flex flex-col gap-1 rounded border-l-4 p-4 text-[13px] leading-normal text-[#d8d8d8]">
        <b className="text-sm font-extrabold text-white">{current.next.title}</b>
        <span>{current.next.body}</span>
      </div>
    </>
  );
}
