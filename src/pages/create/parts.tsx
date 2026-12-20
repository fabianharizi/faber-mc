// Small building blocks shared by the wizard's steps.
import type { ComponentProps, ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export { ComingSoonBadge, OptionCard, RecommendedBadge } from "@/components/choice";

/** Inputs in the wizard: taller, on the darkest grey (the design's 44px fields). */
export const FIELD_CLASS =
  "h-11 rounded border-border-strong bg-rail px-3 text-sm dark:bg-rail md:text-sm";

export function StepHeading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-[28px] leading-tight font-extrabold">{title}</h1>
      <p className="text-muted-foreground leading-normal">{children}</p>
    </div>
  );
}

export function FieldLabel({
  className,
  optional,
  children,
  ...props
}: ComponentProps<"label"> & { optional?: boolean }) {
  return (
    <label className={cn("label-caps block", className)} {...props}>
      {children}
      {optional && (
        <span className="text-faint ml-1 font-medium tracking-normal normal-case">(optional)</span>
      )}
    </label>
  );
}

/** Same look as `FieldLabel`, for a group of buttons (a fieldset's legend). */
export function Legend({ children }: { children: ReactNode }) {
  return <legend className="label-caps mb-2.5 p-0">{children}</legend>;
}

export function Hint({ className, children }: { className?: string; children: ReactNode }) {
  return <p className={cn("text-faint text-xs leading-normal", className)}>{children}</p>;
}

/** One row of the switch list on the Players step. */
export function SwitchRow({
  title,
  badge,
  description,
  checked,
  onCheckedChange,
  disabled,
  children,
}: {
  title: string;
  badge?: ReactNode;
  description: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Shown under the row (a warning, for example). */
  children?: ReactNode;
}) {
  return (
    <div className="border-border flex flex-col gap-3.5 px-5 py-4.5 not-first:border-t">
      <div className="flex items-start gap-4">
        <div className="flex flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <b className="text-[15px] font-extrabold">{title}</b>
            {badge}
          </span>
          <span className="text-muted-foreground text-[13px] leading-snug">{description}</span>
        </div>
        <Switch
          size="lg"
          aria-label={title}
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
        />
      </div>
      {children}
    </div>
  );
}
