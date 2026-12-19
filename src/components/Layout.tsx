import { NavLink, Outlet } from "react-router";
import { FlaskConicalIcon, ServerIcon, SettingsIcon, type LucideIcon } from "lucide-react";
import QuitDialog from "@/components/QuitDialog";
import { useRuntimeEvents } from "@/api/events";
import { cn } from "@/lib/utils";

function NavItem({ to, icon: Icon, label }: { to: string; icon: LucideIcon; label: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
        )
      }
    >
      <Icon className="size-4" />
      {label}
    </NavLink>
  );
}

/** App shell: sidebar on the left, the current page on the right. */
export default function Layout() {
  useRuntimeEvents();
  return (
    <div className="flex h-screen">
      <aside className="bg-sidebar text-sidebar-foreground flex w-56 shrink-0 flex-col border-r p-3">
        <div className="px-3 py-2 text-base font-semibold">MC Server GUI</div>
        <nav className="mt-2 flex flex-col gap-1">
          <NavItem to="/servers" icon={ServerIcon} label="Servers" />
          <NavItem to="/settings" icon={SettingsIcon} label="Settings" />
        </nav>
        <nav className="mt-auto flex flex-col gap-1">
          <NavItem to="/dev" icon={FlaskConicalIcon} label="Dev" />
        </nav>
      </aside>
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl p-8">
          <Outlet />
        </div>
      </main>
      <QuitDialog />
    </div>
  );
}
