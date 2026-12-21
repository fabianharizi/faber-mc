import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router/dom";
import { error as logError } from "@tauri-apps/plugin-log";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { router } from "@/router";
import "./index.css";

// Errors the page doesn't handle go to the app's log file (Settings →
// About → Export logs), next to the backend's.
window.addEventListener("error", (e) => {
  void logError(`page: ${e.message} (${e.filename}:${e.lineno})`);
});
window.addEventListener("unhandledrejection", (e) => {
  void logError(`page: unhandled ${String(e.reason)}`);
});

// Dark-only: shadcn components style themselves with `dark:` variants.
document.documentElement.classList.add("dark");

// No browser right-click menu (Back, Reload, Inspect...): it makes the app
// feel like a web page. Text fields keep theirs for cut, copy and paste.
// Developers can still open the dev tools with F12 in `pnpm tauri dev`.
document.addEventListener("contextmenu", (e) => {
  const target = e.target as HTMLElement | null;
  const editable = target?.closest("input, textarea, [contenteditable='true']");
  if (!editable) e.preventDefault();
});

// Browser shortcuts that make no sense in an app: reload (it would also
// reset the page), print, find, save page, view source, downloads,
// history. F12 and Ctrl+Shift+I stay in dev builds for the dev tools.
const BLOCKED_KEYS = new Set(["r", "p", "f", "g", "s", "u", "j", "h"]);
document.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  const devTools = key === "f12" || (ctrl && e.shiftKey && key === "i");
  if (
    key === "f5" ||
    key === "f3" ||
    (ctrl && !e.altKey && BLOCKED_KEYS.has(key)) ||
    (devTools && !import.meta.env.DEV)
  ) {
    e.preventDefault();
  }
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Data comes from local Rust commands: retrying or refetching when the
      // window regains focus doesn't help here.
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

/** True inside the Tauri window, false when opened in a normal browser. */
const inTauri = "__TAURI_INTERNALS__" in window;

function BrowserNotice() {
  return (
    <div className="mx-auto max-w-lg p-8 text-center">
      <h1 className="text-xl font-semibold">Open the app window instead</h1>
      <p className="text-muted-foreground mt-2">
        This page only works inside the desktop app. Start it with <code>pnpm tauri dev</code>{" "}
        rather than <code>pnpm dev</code>.
      </p>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {inTauri ? (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    ) : (
      <BrowserNotice />
    )}
  </React.StrictMode>,
);
