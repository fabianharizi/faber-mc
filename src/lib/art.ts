// The app's own pixel art (no Mojang assets): world banners, server icons
// and placeholder player heads. Vite turns each import into a file URL.
import desert from "@/assets/banners/desert.svg";
import grass from "@/assets/banners/grass.svg";
import night from "@/assets/banners/night.svg";
import purple from "@/assets/banners/purple.svg";
import snow from "@/assets/banners/snow.svg";
import head1 from "@/assets/icons/player-head-1.svg";
import head2 from "@/assets/icons/player-head-2.svg";
import head3 from "@/assets/icons/player-head-3.svg";
import copper from "@/assets/icons/server-copper.svg";
import gem from "@/assets/icons/server-gem.svg";
import grassIcon from "@/assets/icons/server-grass.svg";
import island from "@/assets/icons/server-island.svg";
import stone from "@/assets/icons/server-stone.svg";

export const BANNERS = { grass, snow, desert, purple, night } as const;
export type BannerName = keyof typeof BANNERS;

export const SERVER_ICONS = { grass: grassIcon, stone, gem, copper, island } as const;
export type ServerIconName = keyof typeof SERVER_ICONS;

/** Banner URL for a name from server.json; unknown names get the default. */
export function bannerUrl(name: string | undefined) {
  return BANNERS[name as BannerName] ?? BANNERS.grass;
}

export function serverIconUrl(name: string | undefined) {
  return SERVER_ICONS[name as ServerIconName] ?? SERVER_ICONS.grass;
}

const HEADS = [head1, head2, head3];

/**
 * A placeholder head, picked from the name so a player always gets the same
 * one. (Real skins would need a skin service; that's for later.)
 */
export function playerHeadUrl(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return HEADS[Math.abs(hash) % HEADS.length];
}
