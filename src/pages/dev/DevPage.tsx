// Temporary Dev page: the Step 0 experiments (download + run one vanilla
// server, live console, playit.gg tunnel address). Steps 2 and 4 rebuild
// these features properly per server; then this page is removed.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import PlayitPanel from "./PlayitPanel";
import "./dev.css";

/** Vanilla's default port; the spike doesn't change it. */
const SERVER_PORT = 25565;

type McVersion = { id: string; kind: string };
type Status = "stopped" | "starting" | "running" | "stopping" | "crashed";
type Progress = { label: string; downloaded: number; total: number | null };
type Prepared = { javaVersion: number; eulaAccepted: boolean; serverDir: string };

const EULA_URL = "https://aka.ms/MinecraftEULA";
const MAX_LOG_LINES = 2000;
/** False when the page is opened in a normal browser instead of the Tauri window. */
const IN_TAURI = "__TAURI_INTERNALS__" in window;

function formatProgress(p: Progress) {
  const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
  return p.total
    ? `${p.label}: ${mb(p.downloaded)} / ${mb(p.total)} MB`
    : `${p.label}: ${mb(p.downloaded)} MB`;
}

export default function DevPage() {
  const [versions, setVersions] = useState<McVersion[] | null>(IN_TAURI ? null : []);
  const [version, setVersion] = useState("");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [status, setStatus] = useState<Status>("stopped");
  const [memoryMb, setMemoryMb] = useState(2048);
  const [log, setLog] = useState<string[]>([]);
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(
    IN_TAURI
      ? null
      : "This page is open in a normal browser. Start the app with `pnpm tauri dev` instead of `pnpm dev`.",
  );
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!IN_TAURI) return;
    invoke<McVersion[]>("list_versions")
      .then((list) => {
        console.log(`list_versions returned ${list.length} versions`);
        setVersions(list);
        setVersion(list[0]?.id ?? "");
      })
      .catch((e) => {
        console.error("list_versions failed", e);
        setError(`Could not load versions: ${String(e)}`);
        setVersions([]);
      });
  }, []);

  useEffect(() => {
    const unlisten = [
      listen<string>("server-log", (e) =>
        setLog((lines) => [...lines.slice(-(MAX_LOG_LINES - 1)), e.payload]),
      ),
      listen<Status>("server-status", (e) => setStatus(e.payload)),
      listen<Progress>("download-progress", (e) => setProgress(e.payload)),
    ];
    return () => unlisten.forEach((p) => p.then((stop) => stop()));
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo(0, logRef.current.scrollHeight);
  }, [log]);

  async function run(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const isRunning = status === "starting" || status === "running" || status === "stopping";
  const canStart = !!prepared?.eulaAccepted && !isRunning && !busy;

  return (
    <div className="spike">
      <h1>Dev: test server and tunnel</h1>
      <p className="muted" style={{ marginBottom: "1.5rem" }}>
        Temporary playground from Step 0. It runs one test server outside your server list.
      </p>
      {error && <p className="error">{error}</p>}

      <section>
        <h2>1. Install</h2>
        <div className="row">
          <select
            value={version}
            disabled={isRunning || busy}
            onChange={(e) => {
              setVersion(e.target.value);
              setPrepared(null);
            }}
          >
            {versions === null && <option value="">Loading versions…</option>}
            {versions?.length === 0 && <option value="">No versions loaded</option>}
            {versions?.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id}
              </option>
            ))}
          </select>
          <button
            disabled={!version || isRunning || busy}
            onClick={() =>
              run(async () => setPrepared(await invoke<Prepared>("prepare_server", { version })))
            }
          >
            {prepared ? "Re-check files" : "Download server + Java"}
          </button>
        </div>
        {progress && <p className="muted">{formatProgress(progress)}</p>}
        {prepared && (
          <p className="muted">
            Ready: Java {prepared.javaVersion}, folder <code>{prepared.serverDir}</code>
          </p>
        )}
      </section>

      {prepared && !prepared.eulaAccepted && (
        <section>
          <h2>2. Minecraft EULA</h2>
          <p>
            To run a server you must agree to the{" "}
            <a href={EULA_URL} onClick={(e) => (e.preventDefault(), openUrl(EULA_URL))}>
              Minecraft End User License Agreement
            </a>
            .
          </p>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await invoke("accept_eula");
                setPrepared({ ...prepared, eulaAccepted: true });
              })
            }
          >
            I agree
          </button>
        </section>
      )}

      <section>
        <h2>3. Run</h2>
        <div className="row">
          <label>
            RAM (MB){" "}
            <input
              type="number"
              min={512}
              step={512}
              value={memoryMb}
              disabled={isRunning}
              onChange={(e) => setMemoryMb(Number(e.target.value))}
            />
          </label>
          <button
            disabled={!canStart}
            onClick={() =>
              run(async () => {
                setLog([]);
                await invoke("start_server", { memoryMb });
              })
            }
          >
            Start
          </button>
          <button
            disabled={status !== "starting" && status !== "running"}
            onClick={() => run(() => invoke("stop_server"))}
          >
            Stop
          </button>
          <span className={`status status-${status}`}>{status}</span>
        </div>

        <pre className="console" ref={logRef}>
          {log.join("\n")}
        </pre>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!command.trim()) return;
            const sent = command;
            setCommand("");
            run(() => invoke("send_command", { command: sent }));
          }}
        >
          <input
            className="grow"
            placeholder="Console command, e.g. say hello"
            value={command}
            disabled={status !== "running"}
            onChange={(e) => setCommand(e.target.value)}
          />
          <button type="submit" disabled={status !== "running"}>
            Send
          </button>
        </form>
      </section>

      {IN_TAURI && <PlayitPanel serverPort={SERVER_PORT} />}
    </div>
  );
}
