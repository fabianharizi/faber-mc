// Errors from Rust commands arrive as `{ kind, message }` (see src-tauri/src/error.rs).
// Older dev commands still reject with a plain string.

export type CommandErrorKind = "notFound" | "invalid" | "internal";
export type CommandError = { kind: CommandErrorKind; message: string };

export function isCommandError(e: unknown): e is CommandError {
  return typeof e === "object" && e !== null && "kind" in e && "message" in e;
}

/** A human-readable message for any error a command can throw. */
export function errorMessage(e: unknown): string {
  if (isCommandError(e)) return capitalize(e.message);
  if (e instanceof Error) return e.message;
  return String(e);
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
