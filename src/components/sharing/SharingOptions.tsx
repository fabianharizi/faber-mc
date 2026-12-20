// The three sharing methods as radio cards, with pros and cons.
import { CheckIcon, MinusIcon } from "lucide-react";
import { RecommendedBadge } from "@/components/choice";
import type { Sharing } from "@/api/servers";
import { cn } from "@/lib/utils";
import { SHARING_METHODS } from "./methods";

export default function SharingOptions({
  value,
  onChange,
}: {
  value: Sharing | null;
  onChange: (sharing: Sharing) => void;
}) {
  return (
    <div role="radiogroup" aria-label="How friends connect" className="flex flex-col gap-2.5">
      {SHARING_METHODS.map((m) => {
        const selected = m.id === value;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(m.id)}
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
  );
}
