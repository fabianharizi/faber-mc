import { NavLink, Outlet, useNavigate } from "react-router";
import { FlaskConicalIcon, ServerIcon, SettingsIcon, type LucideIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import QuitDialog from "@/components/QuitDialog";
import TitleBar from "@/components/TitleBar";
import { useNavigateRequested, useRuntimeEvents } from "@/api/events";
import { cn } from "@/lib/utils";

/** A 52×52 square in the rail; the active one gets a tile and a green bar. */
function RailItem({ to, icon: Icon, label }: { to: string; icon: LucideIcon; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NavLink
          to={to}
          aria-label={label}
          className={({ isActive }) =>
            cn(
              "relative grid size-13 place-items-center rounded-[6px] transition-colors",
              "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
              isActive ? "bg-tile text-foreground" : "text-muted-foreground hover:bg-tile/60",
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <span aria-hidden className="bg-green absolute top-2.5 -left-3 h-8 w-1" />
              )}
              <Icon className="size-5.5" />
            </>
          )}
        </NavLink>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** App shell: the icon rail on the left, the current page on the right. */
export default function Layout() {
  useRuntimeEvents();
  const navigate = useNavigate();
  useNavigateRequested((path) => navigate(path));
  return (
    <div className="flex h-screen flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="App"
          className="bg-rail flex w-21 shrink-0 flex-col items-center gap-2.5 px-3 py-4"
        >
          <RailItem to="/servers" icon={ServerIcon} label="Servers" />
          <RailItem to="/settings" icon={SettingsIcon} label="Settings" />
          <div className="flex-1" />
          {/* Temporary tunnel test page; only in development builds. */}
          {import.meta.env.DEV && <RailItem to="/dev" icon={FlaskConicalIcon} label="Dev" />}
          {/* The update button (Step 6) goes here. */}
          <div className="size-13" aria-hidden />
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
      <QuitDialog />
    </div>
  );
}

/** Centered, padded column for simple pages (Settings, Create, Dev). */
export function PaddedPage() {
  return (
    <div className="mx-auto max-w-4xl px-10 py-8">
      <Outlet />
    </div>
  );
}
