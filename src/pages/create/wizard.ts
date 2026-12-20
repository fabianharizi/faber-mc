// State and rules of the create wizard, kept apart from the screens so each
// step only deals with its own fields.
import type { Platform, Property, Sharing } from "@/api/servers";
import type { BannerName, ServerIconName } from "@/lib/art";

export type GameMode = "survival" | "creative" | "adventure" | "hardcore";
export type Difficulty = "peaceful" | "easy" | "normal" | "hard";
export type WorldType = "default" | "flat" | "largeBiomes" | "amplified";

/** An uploaded picture, already cut to 64×64. */
export type CustomIcon = { url: string; png: number[] };

export type WizardState = {
  // Basics
  name: string;
  platform: Platform;
  snapshots: boolean;
  /** `null` = the newest version, until the user picks one. */
  version: string | null;
  icon: ServerIconName | "custom";
  customIcon: CustomIcon | null;
  banner: BannerName;
  // Gameplay
  mode: GameMode;
  difficulty: Difficulty;
  memoryGb: number;
  worldType: WorldType;
  seed: string;
  // Players
  owner: string;
  maxPlayers: string;
  whitelist: boolean;
  cracked: boolean;
  // Sharing
  sharing: Sharing;
};

export type WizardProps = {
  state: WizardState;
  update: (changes: Partial<WizardState>) => void;
};

const USERNAME_KEY = "mc-server-gui.username";

export function rememberedUsername() {
  return localStorage.getItem(USERNAME_KEY) ?? "";
}

export function rememberUsername(name: string) {
  if (name) localStorage.setItem(USERNAME_KEY, name);
}

export function initialState(defaultMemoryGb = 4): WizardState {
  return {
    name: "",
    platform: "paper",
    snapshots: false,
    version: null,
    icon: "grass",
    customIcon: null,
    banner: "grass",
    mode: "survival",
    difficulty: "normal",
    memoryGb: defaultMemoryGb,
    worldType: "default",
    seed: "",
    owner: rememberedUsername(),
    maxPlayers: "20",
    whitelist: true,
    cracked: false,
    sharing: "playit",
  };
}

// ---- Validation -----------------------------------------------------------

/** Minecraft (Java) usernames: 3–16 letters, numbers or _. */
export function isUsername(name: string) {
  return /^[A-Za-z0-9_]{3,16}$/.test(name);
}

export const MAX_PLAYERS_LIMIT = 500;

export function validMaxPlayers(value: string) {
  const n = Number(value);
  return /^\d+$/.test(value) && n >= 1 && n <= MAX_PLAYERS_LIMIT;
}

export function playersStepValid(state: WizardState) {
  const owner = state.owner.trim();
  return (owner === "" || isUsername(owner)) && validMaxPlayers(state.maxPlayers);
}

// ---- Memory ---------------------------------------------------------------

export const MIN_MEMORY_GB = 1;

/** Slider maximum: three quarters of the computer's memory (12 GB if unknown). */
export function maxMemoryGb(totalMemoryMb: number | null | undefined) {
  if (!totalMemoryMb) return 12;
  return Math.max(2, Math.floor((totalMemoryMb / 1024) * 0.75));
}

export function memoryVerdict(gb: number, platformName: string) {
  if (gb < 3) {
    return {
      good: false,
      text: `That's tight for ${platformName}. Expect lag once a few players are exploring.`,
    };
  }
  if (gb > 8) {
    return {
      good: false,
      text: "More than this server needs, and it leaves less memory for your PC and the game itself.",
    };
  }
  return {
    good: true,
    text: `Good for ${platformName} with up to about 10 players, and leaves room for your PC.`,
  };
}

// ---- server.properties ----------------------------------------------------

/**
 * True for release versions older than 1.`minor` ("1.12.2" is before 1.13).
 * Newer numbering ("26.1") and snapshots count as new.
 */
function releaseBefore(version: string, minor: number) {
  const match = /^1\.(\d+)/.exec(version);
  return match !== null && Number(match[1]) < minor;
}

const MODES = ["survival", "creative", "adventure"] as const;
const DIFFICULTIES: Difficulty[] = ["peaceful", "easy", "normal", "hard"];

const LEVEL_TYPES: Record<Exclude<WorldType, "default">, { legacy: string; current: string }> = {
  flat: { legacy: "flat", current: "minecraft:flat" },
  largeBiomes: { legacy: "largeBiomes", current: "minecraft:large_biomes" },
  amplified: { legacy: "amplified", current: "minecraft:amplified" },
};

/** What the wizard writes to server.properties before the first start. */
export function wizardProperties(state: WizardState, version: string): Property[] {
  const hardcore = state.mode === "hardcore";
  const mode = state.mode === "hardcore" ? "survival" : state.mode;
  const difficulty = hardcore ? "hard" : state.difficulty;
  // Before 1.13 the server only understood numbers here.
  const numeric = releaseBefore(version, 13);
  const props: Property[] = [
    { key: "gamemode", value: numeric ? String(MODES.indexOf(mode)) : mode },
    {
      key: "difficulty",
      value: numeric ? String(DIFFICULTIES.indexOf(difficulty)) : difficulty,
    },
    { key: "hardcore", value: String(hardcore) },
    { key: "max-players", value: String(Number(state.maxPlayers)) },
    { key: "white-list", value: String(state.whitelist) },
    // Removing someone from the whitelist also kicks them.
    { key: "enforce-whitelist", value: String(state.whitelist) },
    { key: "online-mode", value: String(!state.cracked) },
  ];
  if (state.worldType !== "default") {
    const type = LEVEL_TYPES[state.worldType];
    props.push({
      key: "level-type",
      value: releaseBefore(version, 19) ? type.legacy : type.current,
    });
  }
  const seed = state.seed.trim();
  if (seed) props.push({ key: "level-seed", value: seed });
  return props;
}

// ---- Icons ----------------------------------------------------------------

/**
 * Draw a picture as a 64×64 PNG (what Minecraft's server list wants),
 * cropping it to a centered square. `smooth` off keeps pixel art sharp.
 */
export async function iconPng(src: string, smooth: boolean): Promise<CustomIcon> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("could not draw the icon");
  ctx.imageSmoothingEnabled = smooth;
  ctx.imageSmoothingQuality = "high";
  const width = image.naturalWidth || 64;
  const height = image.naturalHeight || 64;
  const side = Math.min(width, height);
  ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 64, 64);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("could not save the icon");
  return {
    url: canvas.toDataURL("image/png"),
    png: Array.from(new Uint8Array(await blob.arrayBuffer())),
  };
}
