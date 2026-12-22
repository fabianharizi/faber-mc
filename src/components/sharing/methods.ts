// The three ways to share a server, with the pros and cons from
// ARCHITECTURE.md. Used by the create wizard and the server page.
import { CloudIcon, RouterIcon, WifiIcon, type LucideIcon } from "lucide-react";
import type { Sharing } from "@/api/servers";

export type SharingMethod = {
  id: Sharing;
  name: string;
  icon: LucideIcon;
  recommended?: boolean;
  tagline: string;
  pros: string[];
  cons: string[];
  /** "What happens next", shown under the cards for the selected method. */
  next: { title: string; body: string };
};

export const SHARING_METHODS: SharingMethod[] = [
  {
    id: "playit",
    name: "Free address from playit.gg",
    icon: CloudIcon,
    recommended: true,
    tagline: "Friends join with a short address. Works on almost any network.",
    pros: ["No router setup", "Your home IP stays hidden", "Works behind CGNAT, hotspots, dorms"],
    cons: ["Needs a free playit.gg account", "A little extra ping"],
    next: {
      title: "First time only: connect playit.gg",
      body: "The first time you share a server, we open playit.gg in your browser so you can approve this computer. It takes about a minute.",
    },
  },
  {
    id: "portForward",
    name: "Port forwarding",
    icon: RouterIcon,
    tagline: "Friends connect straight to your computer. For people who know their network.",
    pros: ["Lowest ping", "No third-party service"],
    cons: ["Shows your home IP to every player", "Doesn't work behind CGNAT", "Your IP can change"],
    next: {
      title: "We'll check your router when the server starts",
      body: "If your router supports UPnP, we open the port automatically and close it when the server stops. If your network can't be reached from outside, we'll tell you and suggest playit.gg.",
    },
  },
  {
    id: "lan",
    name: "Local network only",
    icon: WifiIcon,
    tagline: "Only devices on your Wi-Fi or LAN can join.",
    pros: ["Nothing exposed to the internet", "Best ping"],
    cons: ["Friends must be on the same network"],
    next: {
      title: "Your address will look like 192.168.1.23:25565",
      body: "Anyone on the same network can join with it. Nothing is opened to the internet.",
    },
  },
];

export function sharingName(sharing: Sharing) {
  return SHARING_METHODS.find((m) => m.id === sharing)?.name ?? sharing;
}
