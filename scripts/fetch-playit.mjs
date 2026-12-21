// Downloads the playit agent daemon (playitd) that the app bundles as a Tauri
// sidecar, verifies it against GitHub's published SHA-256, and stores it as
// src-tauri/binaries/playitd-<target-triple>[.exe], the name Tauri expects.
//
// Usage: pnpm fetch:playit            (for this machine)
//        pnpm fetch:playit <triple>   (e.g. in CI for another target)
//
// GitHub publishes a SHA-256 for every release asset; for macOS that's the
// .tar.gz, which is verified before playitd is unpacked from it.
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLAYIT_VERSION = "v2.1.1";

// Release asset for each Rust target triple. `inner` = the file to take out
// of a .tar.gz. On Linux, `playit-linux-*` is playitd itself (the same file
// the .deb installs as /opt/playit/playitd); macOS has one universal build.
const ASSETS = {
  "x86_64-pc-windows-msvc": { asset: "playitd-windows-x86_64-signed.exe" },
  "x86_64-unknown-linux-gnu": { asset: "playit-linux-amd64" },
  "aarch64-unknown-linux-gnu": { asset: "playit-linux-aarch64" },
  "x86_64-apple-darwin": {
    asset: "playit-macos-universal.tar.gz",
    inner: "playit-macos-universal/playitd",
  },
  "aarch64-apple-darwin": {
    asset: "playit-macos-universal.tar.gz",
    inner: "playit-macos-universal/playitd",
  },
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const triple =
  process.argv[2] ?? /host: (\S+)/.exec(execSync("rustc -vV", { encoding: "utf8" }))?.[1];
const { asset, inner } = ASSETS[triple] ?? {};
if (!asset) {
  console.error(`No playitd asset configured for target "${triple}" yet.`);
  process.exit(1);
}

const ext = triple.includes("windows") ? ".exe" : "";
const outDir = join(root, "src-tauri", "binaries");
const outFile = join(outDir, `playitd-${triple}${ext}`);

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const headers = { "User-Agent": "faber-build", Accept: "application/vnd.github+json" };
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

// Remembers which archive an unpacked binary came from, to skip re-downloads.
const stamp = `${outFile}.sha256`;
const present = inner
  ? existsSync(outFile) && existsSync(stamp) && readFileSync(stamp, "utf8") === expected
  : existsSync(outFile) && sha256(readFileSync(outFile)) === expected;
if (present) {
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
if (inner) {
  // `tar` ships with macOS, Linux and Windows 10+.
  const work = mkdtempSync(join(tmpdir(), "playit-"));
  const archive = join(work, asset);
  writeFileSync(archive, data);
  // Relative paths: GNU tar would read "C:\\..." as a remote host.
  execFileSync("tar", ["-xzf", asset, inner], { cwd: work });
  writeFileSync(outFile, readFileSync(join(work, inner)));
  writeFileSync(stamp, expected);
  rmSync(work, { recursive: true, force: true });
} else {
  writeFileSync(outFile, data);
}
if (!ext) chmodSync(outFile, 0o755);
console.log(`Saved ${outFile} (sha256 verified)`);
