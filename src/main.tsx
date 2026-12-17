import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router/dom";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { applyTheme } from "@/lib/theme";
import { router } from "@/router";
import "./index.css";

// Set the theme class before the first render, so there's no flash of light theme.
applyTheme();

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
