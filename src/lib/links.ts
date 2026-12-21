// Outside links the app opens in the browser.
export const EULA_URL = "https://aka.ms/MinecraftEULA";
export const PLAYIT_DASHBOARD_URL = "https://playit.gg/account/tunnels";

/** A project's page on Modrinth, where Faber gets mods and plugins. */
export function modrinthUrl(projectType: "mod" | "plugin" | "datapack", slug: string) {
  return `https://modrinth.com/${projectType}/${slug}`;
}
