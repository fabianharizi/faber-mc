// Subscriptions to events the Rust side sends (see `app.emit` in src-tauri).
import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useQueryClient } from "@tanstack/react-query";
import { keys, type RuntimeMap } from "./queries";
import {
  api,
  type InstallProgress,
  type LogLine,
  type PlayitView,
  type PortForwardView,
  type RuntimeInfo,
  type UpdateInfo,
} from "./servers";

/**
 * Listen to a Tauri event while the component is mounted. `listen` is async,
 * so the cleanup waits for it before unsubscribing.
 */
function useTauriEvent<T>(event: string, handler: (payload: T) => void) {
  useEffect(() => {
    const unlisten = listen<T>(event, (e) => handler(e.payload));
    return () => {
      unlisten.then((stop) => stop());
    };
    // Re-subscribing on every render would drop events; callers pass handlers
    // that only use stable values (setters, query client, ids).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);
}

/** Mounted once in the layout: keeps the runtime cache in step with the backend. */
export function useRuntimeEvents() {
  const client = useQueryClient();
  useTauriEvent<RuntimeInfo>("server-runtime", (info) => {
    client.setQueryData<RuntimeMap>(keys.runtimes, (old) => ({ ...old, [info.id]: info }));
    // Joins add to usercache.json ("players who have joined").
    void client.invalidateQueries({ queryKey: keys.players(info.id) });
    // Minecraft (re)writes server.properties while starting.
    if (info.status === "running") {
      void client.invalidateQueries({ queryKey: keys.properties(info.id) });
    }
  });
  useTauriEvent<PlayitView>("playit-update", (view) => {
    client.setQueryData(keys.playit, view);
  });
  useTauriEvent<PortForwardView>("port-forward-update", (view) => {
    client.setQueryData(keys.portForward, view);
  });
  useTauriEvent<UpdateInfo>("update-available", (info) => {
    client.setQueryData(keys.update, info);
  });
  // The backend changed a server.json by itself (e.g. saved a tunnel address).
  useTauriEvent<null>("servers-changed", () => {
    void client.invalidateQueries({ queryKey: keys.servers });
  });
}

/** The backend asks before closing the window while servers run. */
export function useCloseRequested(onRequest: () => void) {
  useTauriEvent<null>("close-requested", onRequest);
}

/** The tray menu asks to show a page (like "/settings"). */
export function useNavigateRequested(onNavigate: (path: string) => void) {
  useTauriEvent<string>("navigate", onNavigate);
}

/**
 * Download progress while server `id` installs; null until the first update.
 * Mount it only during an install, so each install starts fresh.
 */
export function useInstallProgress(id: string) {
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  useTauriEvent<InstallProgress>("install-progress", (p) => {
    if (p.id === id) setProgress(p);
  });
  return progress;
}

const MAX_LINES = 1000;

/**
 * The server's console: recent lines from the backend, then new ones as they
 * arrive. `clear` empties this view only (the server keeps its log).
 */
export function useServerLog(id: string) {
  const [lines, setLines] = useState<string[]>([]);

  useEffect(() => {
    let loaded = false;
    // Lines arriving before the backlog loads are held back, then appended.
    let early: string[] = [];
    const append = (more: string[]) => setLines((old) => [...old, ...more].slice(-MAX_LINES));

    const unlisten = listen<LogLine>("server-log", (e) => {
      if (e.payload.id !== id) return;
      if (loaded) append([e.payload.line]);
      else early.push(e.payload.line);
    });
    let cancelled = false;
    // Wait for the subscription first, so no line falls between the two.
    unlisten
      .then(() => api.getLog(id))
      .then((backlog) => {
        if (cancelled) return;
        // A line can be in both the backlog and `early`; drop the overlap.
        const last = backlog[backlog.length - 1];
        const start = last === undefined ? 0 : early.lastIndexOf(last) + 1;
        setLines([...backlog, ...early.slice(start)].slice(-MAX_LINES));
        early = [];
        loaded = true;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten.then((stop) => stop());
    };
  }, [id]);

  const clear = useCallback(() => setLines([]), []);
  return { lines, clear };
}
