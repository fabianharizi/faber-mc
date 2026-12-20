// Selectable cards and small caps badges, shared by the create wizard and
// the settings screen.
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function RecommendedBadge() {
  return (
    <span className="bg-green rounded-[3px] px-1.5 py-0.5 text-[10px] font-extrabold tracking-[0.08em] text-white uppercase">
      Recommended
    </span>
  );
}

export function ComingSoonBadge() {
  return (
    <span className="bg-tile text-soft rounded-[3px] px-1.5 py-0.5 text-[10px] font-extrabold tracking-[0.08em] uppercase">
      Coming soon
    </span>
  );
}

/** A big selectable card (game mode, software, sharing method). */
export function OptionCard({
  selected,
  className,
  ...props
}: ComponentProps<"button"> & { selected: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "flex flex-col gap-1.5 rounded border-2 p-4 text-left transition-colors outline-none",
        "focus-visible:ring-ring/60 focus-visible:ring-3",
        selected
          ? "border-green bg-card-hover"
          : "border-border bg-[#2c2c2c] hover:border-border-strong hover:bg-[#313131]",
        className,
      )}
      {...props}
    />
  );
}
