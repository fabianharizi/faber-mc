import { FolderOpenIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import { errorMessage } from "@/api/errors";
import { useAppInfo, useSettings, useUpdateSettings } from "@/api/queries";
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
  const settings = useSettings();
  const updateSettings = useUpdateSettings();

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
            <CardTitle>Window</CardTitle>
          </CardHeader>
          <CardContent className="flex items-start justify-between gap-6">
            <div className="space-y-1">
              <Label htmlFor="close-to-tray">Keep running in the tray when closed</Label>
              <p className="text-muted-foreground text-sm">
                Closing the window hides the app to the tray (next to the clock), so servers keep
                running. Click the tray icon to bring it back, or right-click it to quit.
              </p>
            </div>
            <Switch
              id="close-to-tray"
              checked={settings.data?.closeToTray ?? true}
              disabled={!settings.data || updateSettings.isPending}
              onCheckedChange={(closeToTray) =>
                settings.data &&
                updateSettings.mutate(
                  { ...settings.data, closeToTray },
                  { onError: (e) => toast.error(errorMessage(e)) },
                )
              }
            />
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
