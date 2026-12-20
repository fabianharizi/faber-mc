// The grey cards with a caps heading and divided rows, used by the app
// settings and a server's Properties tab.
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Section({
  id,
  title,
  className,
  children,
}: {
  /** DOM id, for jump links. */
  id?: string;
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className={cn("bg-card scroll-mt-6 rounded", className)}>
      <h2 className="label-caps border-border border-b px-5 py-3.5">{title}</h2>
      {children}
    </section>
  );
}

/** A setting's real name (like `white-list`), shown small next to its label. */
export function KeyName({ children }: { children: ReactNode }) {
  return <code className="text-faint font-mono text-[11px] font-normal">{children}</code>;
}

export function Row({
  title,
  keyName,
  description,
  badge,
  control,
  className,
  children,
}: {
  title?: string;
  /** The setting's real name, if it has one. */
  keyName?: string;
  description?: ReactNode;
  badge?: ReactNode;
  /** Shown on the right (a switch, buttons). */
  control?: ReactNode;
  className?: string;
  /** Shown under the text, full width. */
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "border-border flex flex-col gap-3 px-5 py-4 not-first-of-type:border-t",
        className,
      )}
    >
      {title && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-50 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2">
              <b className="text-[15px] font-extrabold">{title}</b>
              {keyName && <KeyName>{keyName}</KeyName>}
              {badge}
            </span>
            {description && (
              <span className="text-muted-foreground text-[13px] leading-snug">{description}</span>
            )}
          </div>
          {control && <div className="flex shrink-0 items-center gap-2">{control}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

/** A caps field label with the setting's real name on the right. */
export function KeyLabel({
  keyName,
  className,
  children,
  ...props
}: ComponentProps<"label"> & { keyName?: string }) {
  return (
    <label className={cn("flex items-baseline justify-between gap-2", className)} {...props}>
      <span className="label-caps">{children}</span>
      {keyName && <KeyName>{keyName}</KeyName>}
    </label>
  );
}
