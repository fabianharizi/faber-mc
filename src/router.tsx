// Pages and their URLs. A *hash* router (`#/servers/...`) because the
// installed app loads its pages from local files, where hash URLs always work.
import { createHashRouter, Link, Navigate, useRouteError } from "react-router";
import Layout, { PaddedPage } from "@/components/Layout";
import ErrorState from "@/components/ErrorState";
import { Button } from "@/components/ui/button";
import CreateServerPage from "@/pages/CreateServerPage";
import ComingSoonTab from "@/pages/server/ComingSoonTab";
import ConsoleTab from "@/pages/server/ConsoleTab";
import OverviewTab from "@/pages/server/OverviewTab";
import PropertiesTab from "@/pages/server/PropertiesTab";
import ServerPage from "@/pages/server/ServerPage";
import ServerListPage from "@/pages/ServerListPage";
import SettingsPage from "@/pages/SettingsPage";
import DevPage from "@/pages/dev/DevPage";

/** Shown if a page crashes while rendering, instead of a blank window. */
function RouteError() {
  const error = useRouteError();
  return (
    <div className="mx-auto max-w-xl space-y-4 p-8">
      <ErrorState error={error} />
      <Button variant="outline" asChild>
        <Link to="/servers">Back to servers</Link>
      </Button>
    </div>
  );
}

export const router = createHashRouter([
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/servers" replace /> },
      { path: "servers", element: <ServerListPage /> },
      {
        path: "servers/:id",
        element: <ServerPage />,
        children: [
          { index: true, element: <Navigate to="server" replace /> },
          { path: "server", element: <OverviewTab /> },
          { path: "console", element: <ConsoleTab /> },
          {
            path: "logs",
            element: (
              <ComingSoonTab
                title="Logs"
                description="Past sessions and crash reports, with a plain-language explanation of what went wrong."
              />
            ),
          },
          { path: "properties", element: <PropertiesTab /> },
          {
            path: "worlds",
            element: (
              <ComingSoonTab
                title="Worlds"
                description="Switch between worlds, download them, and import your singleplayer worlds."
              />
            ),
          },
          {
            path: "content",
            element: (
              <ComingSoonTab
                title={(platform) =>
                  ({ paper: "Plugins", fabric: "Mods" })[platform] ?? "Data packs"
                }
                description="Browse, install and update add-ons for this server, filtered to its version."
              />
            ),
          },
          {
            path: "players",
            element: (
              <ComingSoonTab
                title="Players"
                description="Whitelist, operators and bans, with players added by their username."
              />
            ),
          },
          {
            path: "backups",
            element: (
              <ComingSoonTab
                title="Backups"
                description="Automatic backups on a schedule, and one-click restore."
              />
            ),
          },
        ],
      },
      {
        element: <PaddedPage />,
        children: [
          { path: "servers/new", element: <CreateServerPage /> },
          { path: "settings", element: <SettingsPage /> },
          { path: "dev", element: <DevPage /> },
        ],
      },
      { path: "*", element: <Navigate to="/servers" replace /> },
    ],
  },
]);
