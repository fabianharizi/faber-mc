// Downloads the playit agent daemon (playitd) that the app bundles as a Tauri
// sidecar, verifies it against GitHub's published SHA-256, and stores it as
// src-tauri/binaries/playitd-<target-triple>[.exe], the name Tauri expects.
//
// Usage: pnpm fetch:playit            (for this machine)
//        pnpm fetch:playit <triple>   (e.g. in CI for another target)
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLAYIT_VERSION = "v2.1.1";

// Release asset to use for each Rust target triple.
// TODO(step 0.5): macOS (inside playit-macos-universal.tar.gz) and Linux
// (check which asset contains playitd) still need to be worked out.
const ASSETS = {
  "x86_64-pc-windows-msvc": "playitd-windows-x86_64-signed.exe",
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const triple =
  process.argv[2] ?? /host: (\S+)/.exec(execSync("rustc -vV", { encoding: "utf8" }))?.[1];
const asset = ASSETS[triple];
if (!asset) {
  console.error(`No playitd asset configured for target "${triple}" yet.`);
  process.exit(1);
}

const ext = triple.includes("windows") ? ".exe" : "";
const outDir = join(root, "src-tauri", "binaries");
const outFile = join(outDir, `playitd-${triple}${ext}`);

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const headers = { "User-Agent": "mc-server-gui-build", Accept: "application/vnd.github+json" };
// In CI, use the workflow's token: GitHub limits anonymous API calls per IP,
// and CI runners share IPs.
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const release = await (
  await fetch(
    `https://api.github.com/repos/playit-cloud/playit-agent/releases/tags/${PLAYIT_VERSION}`,
    { headers },
  )
).json();
const meta = release.assets?.find((a) => a.name === asset);
if (!meta?.digest?.startsWith("sha256:")) {
  console.error(`Asset ${asset} (or its digest) not found in release ${PLAYIT_VERSION}.`);
  process.exit(1);
}
const expected = meta.digest.slice("sha256:".length);

if (existsSync(outFile) && sha256(readFileSync(outFile)) === expected) {
  console.log(`playitd ${PLAYIT_VERSION} already present: ${outFile}`);
  process.exit(0);
}

console.log(`Downloading ${asset} (${PLAYIT_VERSION})...`);
const res = await fetch(meta.browser_download_url, {
  headers: { "User-Agent": headers["User-Agent"] },
});
if (!res.ok) {
  console.error(`Download failed: HTTP ${res.status}`);
  process.exit(1);
}
const data = Buffer.from(await res.arrayBuffer());
const actual = sha256(data);
if (actual !== expected) {
  console.error(`Checksum mismatch: expected ${expected}, got ${actual}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, data);
if (!ext) chmodSync(outFile, 0o755);
console.log(`Saved ${outFile} (sha256 verified)`);
