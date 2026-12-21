// The server page shell: banner with the header, the tab bar, the current tab
// and the address bar. Each tab is its own route (`/servers/:id/console`...).
// Design: DESIGN.md "Server page".
import { Fragment } from "react";
import { Link, NavLink, Outlet, useMatch, useParams } from "react-router";
import { ChevronLeftIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import AddressBar from "@/components/AddressBar";
import SecurityNotice from "@/components/server/SecurityNotice";
import Banner from "@/components/Banner";
import ErrorState from "@/components/ErrorState";
import ServerHeader, { InstallProgressBar } from "@/components/server/ServerHeader";
import { isCommandError } from "@/api/errors";
import { useRuntime, useServer } from "@/api/queries";
import type { Platform } from "@/api/servers";
import { cn } from "@/lib/utils";
import { contentTabName, type ServerTabContext } from "./context";

function tabGroups(platform: Platform) {
  return [
    [
      { path: "server", label: "Server" },
      { path: "console", label: "Console" },
      { path: "logs", label: "Logs" },
    ],
    [
      { path: "properties", label: "Properties" },
      { path: "worlds", label: "Worlds" },
      { path: "content", label: contentTabName(platform) },
      { path: "players", label: "Players" },
    ],
    [{ path: "backups", label: "Backups" }],
  ];
}

function TabBar({ platform }: { platform: Platform }) {
  return (
    <nav
      aria-label="Server"
      className="bg-bar border-border-bar flex flex-wrap items-stretch gap-1 border-b px-8 text-[13px] font-extrabold tracking-[0.06em] uppercase"
    >
      {tabGroups(platform).map((group, i) => (
        <Fragment key={i}>
          {i > 0 && <span role="separator" className="my-3.5 mx-2 w-px bg-[#444444]" />}
          {group.map((tab) => (
            <NavLink
              key={tab.path}
              to={tab.path}
              className={({ isActive }) =>
                cn(
                  "flex h-12 items-center border-b-3 px-3 pt-0.75 transition-colors",
                  "focus-visible:bg-card-hover focus-visible:outline-none",
                  isActive
                    ? "border-green text-foreground"
                    : "text-muted-foreground hover:text-foreground border-transparent",
                )
              }
            >
              {tab.label}
            </NavLink>
          ))}
        </Fragment>
      ))}
    </nav>
  );
}

function AllServersLink() {
  return (
    <Link
      to="/servers"
      className="absolute top-4.5 left-10 flex items-center gap-1.5 rounded-md bg-black/55 px-2.5 py-1.25 text-[13px] font-bold hover:bg-black/70"
    >
      <ChevronLeftIcon className="size-3.5" strokeWidth={3} />
      All servers
    </Link>
  );
}

export default function ServerPage() {
  const { id = "" } = useParams();
  const { data: server, isPending, error, refetch } = useServer(id);
  const runtime = useRuntime(id);
  // The banner is tall on the overview tab, compact everywhere else.
  const onOverview = useMatch("/servers/:id/server") !== null;

  if (isPending) return <Skeleton className="h-50 rounded-none" />;
  if (error) {
    const notFound = isCommandError(error) && error.kind === "notFound";
    return (
      <div className="space-y-4 p-10">
        <Link to="/servers" className="text-muted-foreground hover:text-foreground text-sm">
          ‹ All servers
        </Link>
        {notFound ? (
          <p className="text-muted-foreground">This server doesn't exist (anymore).</p>
        ) : (
          <ErrorState error={error} onRetry={() => refetch()} />
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <Banner
        banner={server.banner}
        className={cn("shrink-0 transition-[height]", onOverview ? "h-50" : "h-35")}
      >
        <AllServersLink />
        <div className="absolute inset-x-10 bottom-5">
          <ServerHeader server={server} runtime={runtime} />
        </div>
        {runtime.status === "installing" && <InstallProgressBar id={server.id} />}
      </Banner>
      <TabBar platform={server.platform} />
      <div className="flex-1 px-10 py-7">
        <Outlet context={{ server, runtime } satisfies ServerTabContext} />
      </div>
      <div className="sticky bottom-0">
        <SecurityNotice server={server} />
        <AddressBar server={server} />
      </div>
    </div>
  );
}
