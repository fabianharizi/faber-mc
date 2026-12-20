import { useServerIcon } from "@/api/queries";
import type { ServerConfig } from "@/api/servers";
import { serverIconUrl } from "@/lib/art";
import { cn } from "@/lib/utils";

/** A server's icon: one of the app's pixel-art presets, or the user's own picture. */
export default function ServerIcon({
  server,
  className,
}: {
  server: Pick<ServerConfig, "id" | "icon">;
  className?: string;
}) {
  const custom = server.icon === "custom";
  const upload = useServerIcon(server.id, custom);
  return (
    <img
      src={custom && upload.data ? upload.data : serverIconUrl(server.icon)}
      alt=""
      draggable={false}
      // Presets are pixel art; uploads are usually photos.
      className={cn(!custom && "pixelated", className)}
    />
  );
}
