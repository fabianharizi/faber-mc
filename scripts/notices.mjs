// Writes public/third-party-notices.txt: the license of every library the
// app is built from (Rust crates for this target, npm packages) plus the
// bundled playit agent, with each one's own license files where it has them.
// The About section in Settings shows it. The release workflow runs this
// before building; the file isn't committed.
//
// Usage: pnpm notices
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLAYIT_VERSION = "v2.1.1"; // keep in step with fetch-playit.mjs
const LICENSE_FILE = /^(licen[cs]e|copying|notice|unlicense)/i;

/** The license files in a package folder, as text. */
function licenseTexts(dir) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => LICENSE_FILE.test(name))
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      // Some keep one file per license in a LICENSES/ folder.
      const files = statSync(path).isDirectory()
        ? readdirSync(path).map((f) => join(path, f))
        : [path];
      return files.filter((f) => statSync(f).isFile()).map((f) => readFileSync(f, "utf8").trim());
    });
}

// pnpm is a .cmd script on Windows, which only runs through the shell.
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    shell: cmd === "pnpm" && process.platform === "win32",
  });

// ---- Rust crates: the ones the app links (normal dependencies, this target).
const tauriDir = join(root, "src-tauri");
const metadata = JSON.parse(run("cargo", ["metadata", "--format-version", "1"], tauriDir));
const crateDirs = new Map(
  metadata.packages.map((p) => [`${p.name} v${p.version}`, dirname(p.manifest_path)]),
);
const crates = new Map();
for (const line of run(
  "cargo",
  ["tree", "-e", "normal", "--prefix", "none", "--format", "{p};;{l}"],
  tauriDir,
).split("\n")) {
  const [pkg, license] = line.trim().split(";;");
  // "name v1.2.3 (path)" for local crates: that's Faber itself.
  if (!pkg || pkg.includes("(")) continue;
  const id = pkg.replace(/ \(.*\)$/, "");
  if (!crates.has(id)) crates.set(id, { license: license || "unknown", dir: crateDirs.get(id) });
}

// ---- npm packages that ship with the app (production dependencies).
const npm = new Map();
const byLicense = JSON.parse(run("pnpm", ["licenses", "list", "--prod", "--json"], root));
for (const [license, packages] of Object.entries(byLicense)) {
  for (const p of packages) {
    p.versions.forEach((version, i) =>
      npm.set(`${p.name} ${version}`, { license, dir: p.paths?.[i] }),
    );
  }
}

// ---- The playit agent, bundled as a separate program.
const playitLicense = await (
  await fetch(
    `https://raw.githubusercontent.com/playit-cloud/playit-agent/${PLAYIT_VERSION}/LICENSE.txt`,
  )
).text();

const section = (title, license, texts) =>
  [
    `${"=".repeat(78)}\n${title} (${license})\n${"=".repeat(78)}`,
    texts.length > 0 ? texts.join("\n\n---\n\n") : `License: ${license}`,
  ].join("\n");

const parts = [
  "Faber is free software under the GNU General Public License, version 3. Its source code is at\n" +
    "https://github.com/fabianharizi/faber-mc.\n\n" +
    "Faber is built with the open-source software below. Thank you to everyone who made it.\n" +
    "Minecraft is a trademark of Mojang Synergies AB; Faber isn't affiliated with Mojang or Microsoft.",
  section(`playit agent (playitd) ${PLAYIT_VERSION}`, "BSD-2-Clause", [playitLicense.trim()]),
  ...[...crates]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, c]) => section(`${id} (Rust)`, c.license, licenseTexts(c.dir))),
  ...[...npm]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, p]) => section(`${id} (npm)`, p.license, licenseTexts(p.dir))),
];

const out = join(root, "public", "third-party-notices.txt");
writeFileSync(out, parts.join("\n\n\n") + "\n");
console.log(`Wrote ${out}: ${crates.size} crates, ${npm.size} npm packages`);
