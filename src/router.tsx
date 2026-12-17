// Pages and their URLs. A *hash* router (`#/servers/...`) because the
// installed app loads its pages from local files, where hash URLs always work.
import { createHashRouter, Link, Navigate, useRouteError } from "react-router";
import Layout from "@/components/Layout";
import ErrorState from "@/components/ErrorState";
import { Button } from "@/components/ui/button";
import CreateServerPage from "@/pages/CreateServerPage";
import ServerDetailPage from "@/pages/ServerDetailPage";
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
      { path: "servers/new", element: <CreateServerPage /> },
      { path: "servers/:id", element: <ServerDetailPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "dev", element: <DevPage /> },
      { path: "*", element: <Navigate to="/servers" replace /> },
    ],
  },
]);
