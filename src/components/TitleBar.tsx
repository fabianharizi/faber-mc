// Custom window bar (the native one is turned off in tauri.conf.json).
// Left: logo, app name and where you are. Right: how many servers run, and
// on Windows/Linux the window buttons. On macOS the real traffic lights stay
// (overlay title bar), so the brand is centered and the left is kept free.
// Design: docs/design/window-bar/WINDOW-BAR.md.
import { useEffect, useState } from "react";
import { useMatch } from "react-router";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useRuntimes, useServer, useSettings } from "@/api/queries";
import { SERVER_ICONS } from "@/lib/art";
import { cn } from "@/lib/utils";

const IS_MAC = navigator.userAgent.includes("Mac");

/** "Survival with friends", "New server", "Settings", or nothing on the list. */
function useContextLabel() {
  const serverMatch = useMatch("/servers/:id/*");
  const id = serverMatch?.params.id;
  const isNew = id === "new";
  const server = useServer(id ?? "", !!id && !isNew);
  const settings = useMatch("/settings") !== null;
  const dev = useMatch("/dev") !== null;
  if (isNew) return "New server";
  if (id) return server.data?.name ?? "";
  if (settings) return "Settings";
  if (dev) return "Dev";
  return "";
}

function RunningPill() {
  const { data } = useRuntimes();
  const count = Object.values(data ?? {}).filter((r) =>
    ["starting", "running", "stopping"].includes(r.status),
  ).length;
  if (count === 0) return null;
  return (
    <span
      title="Servers keep running when the window is closed to the tray"
      className="mr-2.5 flex h-5.5 items-center gap-1.5 rounded-full bg-[#1f2a1b] px-2.25 font-bold whitespace-nowrap text-[#9fe07f]"
    >
      <span aria-hidden className="bg-green-bright size-1.5 rounded-full" />
      {count === 1 ? "1 server running" : `${count} servers running`}
    </span>
  );
}

function WindowButton({
  label,
  title,
  danger,
  onClick,
  children,
}: {
  label: string;
  title?: string;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      className={cn(
        "text-muted-foreground grid h-full w-11.5 place-items-center hover:text-white",
        danger ? "hover:bg-[#c42b1c]" : "hover:bg-[#2a2a2a]",
      )}
    >
      {children}
    </button>
  );
}

function WindowButtons() {
  const appWindow = getCurrentWindow();
  const settings = useSettings();
  const [maximized, setMaximized] = useState(false);

  // Keep the maximize/restore icon in step with the window (also when it's
  // maximized by double-clicking the bar or by Windows itself).
  useEffect(() => {
    const update = () => void appWindow.isMaximized().then(setMaximized);
    update();
    const unlisten = appWindow.onResized(update);
    return () => void unlisten.then((stop) => stop());
  }, [appWindow]);

  const closeToTray = settings.data?.closeToTray ?? true;
  return (
    <div className="flex h-full shrink-0">
      <WindowButton label="Minimize" onClick={() => void appWindow.minimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0 5.5h10" stroke="currentColor" strokeWidth="1" />
        </svg>
      </WindowButton>
      <WindowButton
        label={maximized ? "Restore" : "Maximize"}
        onClick={() => void appWindow.toggleMaximize()}
      >
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
            <rect x="0.5" y="2.5" width="7" height="7" stroke="currentColor" />
            <path d="M2.5 2.5V0.5h7v7h-2" stroke="currentColor" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
            <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" />
          </svg>
        )}
      </WindowButton>
      {/* Goes through the backend's close handling: hide to the tray, or ask
          before quitting while servers run. */}
      <WindowButton
        label={closeToTray ? "Close to tray" : "Close"}
        title={closeToTray ? "Close to tray (servers keep running)" : "Quit MC Server GUI"}
        danger
        onClick={() => void appWindow.close()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" strokeWidth="1" />
        </svg>
      </WindowButton>
    </div>
  );
}

export default function TitleBar() {
  const context = useContextLabel();
  return (
    // `data-tauri-drag-region` makes empty parts drag the window; a double
    // click maximizes. Only the element itself counts, not its children,
    // so the text spans carry it too.
    <div
      data-tauri-drag-region
      className="bg-console text-muted-foreground relative flex h-9 shrink-0 items-center border-b border-[#2a2a2a] text-xs select-none"
    >
      <div
        data-tauri-drag-region
        className={cn(
          "flex min-w-0 items-center gap-2",
          IS_MAC ? "pointer-events-none absolute left-1/2 -translate-x-1/2" : "pr-3 pl-3.5",
        )}
      >
        <img
          src={SERVER_ICONS.grass}
          alt=""
          draggable={false}
          className="pixelated pointer-events-none size-4 shrink-0"
        />
        <b data-tauri-drag-region className="text-soft font-extrabold tracking-[0.02em]">
          MC Server GUI
        </b>
        {context && (
          <>
            <span aria-hidden data-tauri-drag-region className="text-[#5a5a5a]">
              /
            </span>
            <span data-tauri-drag-region className="text-faint truncate">
              {context}
            </span>
          </>
        )}
      </div>
      <div data-tauri-drag-region className="flex-1 self-stretch" />
      <RunningPill />
      {!IS_MAC && <WindowButtons />}
    </div>
  );
}
