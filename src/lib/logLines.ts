// Reading Minecraft console lines: time, message and a color by log level.
// Used by the live console and the Logs tab.

export type LineKind = "normal" | "good" | "warn" | "error" | "command";

export const KIND_CLASS: Record<LineKind, string> = {
  normal: "text-soft",
  good: "text-green-text",
  warn: "text-amber",
  error: "text-red-bright",
  command: "text-[#8fc7ff]",
};

// Vanilla and Fabric: `[16:02:11] [Server thread/INFO]: message`
const VANILLA_LINE = /^\[(\d{2}:\d{2}:\d{2})\] \[[^\]]*?\/([A-Z]+)\]: ?(.*)$/;
// Paper: `[16:02:11 INFO]: message`
const PAPER_LINE = /^\[(\d{2}:\d{2}:\d{2}) ([A-Z]+)\]: ?(.*)$/;
// Color codes some servers write even into a pipe.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

/** Split a console line into time and message, and pick its color. */
export function parseLine(raw: string): { time: string; message: string; kind: LineKind } {
  const line = raw.replace(ANSI, "");
  if (line.startsWith("> ")) return { time: "", message: line, kind: "command" };
  const match = VANILLA_LINE.exec(line) ?? PAPER_LINE.exec(line);
  const [time, level, message] = match ? [match[1], match[2], match[3]] : ["", "", line];
  let kind: LineKind = "normal";
  if (level === "ERROR" || level === "FATAL") kind = "error";
  else if (level === "WARN") kind = "warn";
  else if (/^Done \(|joined the game$/.test(message.replace(/^System chat: /, ""))) kind = "good";
  return { time, message, kind };
}

/**
 * Parse a whole log. Lines without a time stamp (stack traces, wrapped
 * messages) continue the line above, so they get its color.
 */
export function parseLog(raw: string[]) {
  let previous: LineKind = "normal";
  return raw.map((line) => {
    const parsed = parseLine(line);
    if (!parsed.time && parsed.kind === "normal") parsed.kind = previous;
    if (parsed.time) previous = parsed.kind === "good" ? "normal" : parsed.kind;
    return parsed;
  });
}
