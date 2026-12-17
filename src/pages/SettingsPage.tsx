import { FolderOpenIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import { errorMessage } from "@/api/errors";
import { useAppInfo } from "@/api/queries";
import { api } from "@/api/servers";
import { setTheme, useTheme, type Theme } from "@/lib/theme";

const THEMES: { id: Theme; label: string; icon: typeof SunIcon }[] = [
  { id: "light", label: "Light", icon: SunIcon },
  { id: "dark", label: "Dark", icon: MoonIcon },
  { id: "system", label: "System", icon: MonitorIcon },
];

export default function SettingsPage() {
  const theme = useTheme();
  const info = useAppInfo();

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Appearance</CardTitle>
          </CardHeader>
          <CardContent className="flex gap-2">
            {THEMES.map(({ id, label, icon: Icon }) => (
              <Button
                key={id}
                variant={theme === id ? "default" : "outline"}
                onClick={() => setTheme(id)}
                aria-pressed={theme === id}
              >
                <Icon />
                {label}
              </Button>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Storage</CardTitle>
            <CardDescription>
              Servers, worlds and downloaded Java versions are stored here.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex items-center gap-3">
            <code className="bg-muted min-w-0 flex-1 truncate rounded px-2 py-1.5 text-sm">
              {info.data?.dataDir ?? "…"}
            </code>
            <Button
              variant="outline"
              onClick={() => api.openDataFolder().catch((e) => toast.error(errorMessage(e)))}
            >
              <FolderOpenIcon />
              Open
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>About</CardTitle>
            <CardDescription>
              MC Server GUI {info.data?.version ?? ""}. Not affiliated with Mojang or Microsoft.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    </>
  );
}
