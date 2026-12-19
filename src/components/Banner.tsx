import type { ReactNode } from "react";
import { bannerUrl } from "@/lib/art";
import { cn } from "@/lib/utils";

/**
 * A server's pixel-art banner with a dark gradient, so white text on top
 * reads on any picture. `children` are laid over it.
 */
export default function Banner({
  banner,
  className,
  gradient = "from-black/10 to-black/70",
  children,
}: {
  banner: string;
  className?: string;
  gradient?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("relative overflow-hidden", className)}>
      <img
        src={bannerUrl(banner)}
        alt=""
        draggable={false}
        className="pixelated absolute inset-0 size-full object-cover"
      />
      <div aria-hidden className={cn("absolute inset-0 bg-linear-to-b", gradient)} />
      {children}
    </div>
  );
}
