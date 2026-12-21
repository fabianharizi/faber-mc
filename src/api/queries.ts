// TanStack Query hooks: they cache backend data, track loading/error state,
// and refresh the server list automatically after a change.
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  api,
  stoppedRuntime,
  type AppSettings,
  type NewServer,
  type ServerSetup,
  type PlayerAction,
  type Sharing,
  type Platform,
  type AddonSort,
  type WorldType,
  type Property,
  type RuntimeInfo,
  type ServerConfig,
} from "./servers";

export const keys = {
  servers: ["servers"] as const,
  server: (id: string) => ["servers", id] as const,
  versions: (platform: Platform, snapshots: boolean) => ["versions", platform, snapshots] as const,
  properties: (id: string) => ["properties", id] as const,
  appInfo: ["appInfo"] as const,
  autostart: ["autostart"] as const,
  /** Kept fresh by `update-available` events. */
  update: ["update"] as const,
  settings: ["settings"] as const,
  javaRuntimes: ["javaRuntimes"] as const,
  /** Kept fresh by `playit-update` events. */
  playit: ["playit"] as const,
  lanAddress: ["lanAddress"] as const,
  /** Kept fresh by `port-forward-update` events. */
  portForward: ["portForward"] as const,
  firewall: (port: number) => ["firewall", port] as const,
  players: (id: string) => ["players", id] as const,
  backups: (id: string) => ["backups", id] as const,
  addons: (id: string) => ["addons", id] as const,
  worlds: (id: string) => ["worlds", id] as const,
  singleplayerWorlds: ["singleplayerWorlds"] as const,
  addonSearch: (id: string, query: string, sort: AddonSort) =>
    ["addonSearch", id, query, sort] as const,
  logFiles: (id: string) => ["logFiles", id] as const,
  logFile: (id: string, path: string) => ["logFiles", id, path] as const,
  /** Live state of all servers, keyed by id. Kept fresh by `server-runtime` events. */
  runtimes: ["runtimes"] as const,
};

export type RuntimeMap = Record<string, RuntimeInfo>;

async function fetchRuntimes(): Promise<RuntimeMap> {
  const list = await api.listRuntimes();
  return Object.fromEntries(list.map((r) => [r.id, r]));
}

/** Live state of every server. Never refetched: events keep it current. */
export function useRuntimes() {
  return useQuery({ queryKey: keys.runtimes, queryFn: fetchRuntimes, staleTime: Infinity });
}

/** Live state of one server ("stopped" if it hasn't run this session). */
export function useRuntime(id: string): RuntimeInfo {
  const { data } = useRuntimes();
  return data?.[id] ?? stoppedRuntime(id);
}

export function useServers() {
  return useQuery({ queryKey: keys.servers, queryFn: api.listServers });
}

export function useServer(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.server(id),
    queryFn: () => api.getServer(id),
    enabled: enabled && id !== "",
  });
}

/** A server's uploaded icon as a data URL (only for `icon: "custom"`). */
export function useServerIcon(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ["serverIcon", id],
    queryFn: async () => {
      const bytes = await api.getServerIcon(id);
      if (!bytes) return null;
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return `data:image/png;base64,${btoa(binary)}`;
    },
    enabled,
    staleTime: Infinity,
  });
}

export function useVersions(platform: Platform, includeSnapshots = false) {
  return useQuery({
    queryKey: keys.versions(platform, includeSnapshots),
    queryFn: () => api.listVersions(platform, includeSnapshots),
    // The version list changes rarely; don't refetch it on every visit.
    staleTime: 30 * 60 * 1000,
  });
}

export function useAppInfo() {
  return useQuery({ queryKey: keys.appInfo, queryFn: api.appInfo, staleTime: Infinity });
}

export function useCreateServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ server, setup }: { server: NewServer; setup?: ServerSetup }) =>
      api.createServer(server, setup),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.servers }),
  });
}

export function useImportServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ source, server }: { source: string; server: NewServer }) =>
      api.importServer(source, server),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.servers }),
  });
}

export function useRenameServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.renameServer(id, name),
    onSuccess: (server: ServerConfig) => {
      client.setQueryData(keys.server(server.id), server);
      return client.invalidateQueries({ queryKey: keys.servers });
    },
  });
}

export function useDeleteServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteServer(id),
    onSuccess: (_result, id) => {
      client.removeQueries({ queryKey: keys.server(id) });
      return client.invalidateQueries({ queryKey: keys.servers });
    },
  });
}

/** Replace the cached server config with one a command returned. */
function useSetServer() {
  const client = useQueryClient();
  return (server: ServerConfig) => {
    client.setQueryData(keys.server(server.id), server);
    return client.invalidateQueries({ queryKey: keys.servers, exact: true });
  };
}

export function useInstallServer() {
  const setServer = useSetServer();
  return useMutation({ mutationFn: api.installServer, onSuccess: setServer });
}

export function useAcceptEula() {
  const setServer = useSetServer();
  return useMutation({ mutationFn: api.acceptEula, onSuccess: setServer });
}

/** Starting updates "last played", so the server list is refreshed. */
function useRefreshServersAfter<T>(mutationFn: (id: string) => Promise<T>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (_result, id) =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.servers, exact: true }),
        client.invalidateQueries({ queryKey: keys.server(id) }),
      ]),
  });
}

export function useStartServer() {
  return useRefreshServersAfter(api.startServer);
}

export function useRestartServer() {
  return useRefreshServersAfter(api.restartServer);
}

export function useStopServer() {
  return useMutation({ mutationFn: api.stopServer });
}

export function useForceStopServer() {
  return useMutation({ mutationFn: api.forceStopServer });
}

export function useSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: api.getSettings, staleTime: Infinity });
}

export function useUpdateSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (settings: AppSettings) => api.updateSettings(settings),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

export function usePlayit() {
  return useQuery({ queryKey: keys.playit, queryFn: api.playitStatus, staleTime: Infinity });
}

export function useLanAddress() {
  // The network can change (Wi-Fi to cable); check again now and then.
  return useQuery({ queryKey: keys.lanAddress, queryFn: api.lanAddress, staleTime: 60_000 });
}

export function usePortForward() {
  return useQuery({
    queryKey: keys.portForward,
    queryFn: api.portForwardStatus,
    staleTime: Infinity,
  });
}

export function useFirewallStatus(port: number) {
  return useQuery({ queryKey: keys.firewall(port), queryFn: () => api.firewallStatus(port) });
}

export function usePlayers(id: string) {
  return useQuery({ queryKey: keys.players(id), queryFn: () => api.getPlayers(id) });
}

/** Whitelist, op, ban, kick...; the backend returns the new lists. */
export function usePlayerAction(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, action }: { name: string; action: PlayerAction }) =>
      api.playerAction(id, name, action),
    onSuccess: (view) => client.setQueryData(keys.players(id), view),
  });
}

export function useSetWhitelistEnabled(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => api.setWhitelistEnabled(id, enabled),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.properties(id) }),
  });
}

export function useDismissNotice() {
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({ id, notice }: { id: string; notice: string }) => api.dismissNotice(id, notice),
    onSuccess: setServer,
  });
}

export function useSetSharing() {
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({ id, sharing }: { id: string; sharing: Sharing }) => api.setSharing(id, sharing),
    onSuccess: setServer,
  });
}

export function useJavaRuntimes() {
  return useQuery({ queryKey: keys.javaRuntimes, queryFn: api.listJavaRuntimes });
}

export function useRemoveJavaRuntime() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (major: number) => api.removeJavaRuntime(major),
    onSettled: () => client.invalidateQueries({ queryKey: keys.javaRuntimes }),
  });
}

export function useLogFiles(id: string) {
  return useQuery({ queryKey: keys.logFiles(id), queryFn: () => api.listLogFiles(id) });
}

export function useLogFile(id: string, path: string | null) {
  return useQuery({
    queryKey: keys.logFile(id, path ?? ""),
    queryFn: () => api.readLogFile(id, path!),
    enabled: path !== null,
  });
}

export function useBackups(id: string) {
  return useQuery({ queryKey: keys.backups(id), queryFn: () => api.listBackups(id) });
}

/** Back up, delete or restore; all refresh the list (a restore adds a backup). */
export function useBackupAction(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: { kind: "create" } | { kind: "delete" | "restore"; file: string }) =>
      action.kind === "create"
        ? api.createBackup(id).then(() => undefined)
        : action.kind === "delete"
          ? api.deleteBackup(id, action.file)
          : api.restoreBackup(id, action.file),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.backups(id) });
      // A restore brings back the old settings and lists, and maybe the version.
      void client.invalidateQueries({ queryKey: keys.servers });
      void client.invalidateQueries({ queryKey: keys.properties(id) });
      void client.invalidateQueries({ queryKey: keys.players(id) });
    },
  });
}

export function useSetAutoRestart() {
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.setAutoRestart(id, enabled),
    onSuccess: setServer,
  });
}

export function useSetStartWithApp() {
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.setStartWithApp(id, enabled),
    onSuccess: setServer,
  });
}

export function useUpdate() {
  return useQuery({ queryKey: keys.update, queryFn: api.updateStatus });
}

export function useAutostart() {
  return useQuery({ queryKey: keys.autostart, queryFn: api.autostartEnabled });
}

export function useSetAutostart() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.setAutostart,
    onSettled: () => client.invalidateQueries({ queryKey: keys.autostart }),
  });
}

export function useUpdateLaunchSettings() {
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({
      id,
      memoryMb,
      jvmArgs,
    }: {
      id: string;
      memoryMb: number;
      jvmArgs: string | null;
    }) => api.updateLaunchSettings(id, memoryMb, jvmArgs),
    onSuccess: setServer,
  });
}

export function useChangeVersion() {
  const client = useQueryClient();
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: string }) =>
      api.changeVersion(id, version),
    onSuccess: (server) => {
      // It may have backed up the world first.
      void client.invalidateQueries({ queryKey: keys.backups(server.id) });
      return setServer(server);
    },
  });
}

export function useProperties(id: string) {
  return useQuery({ queryKey: keys.properties(id), queryFn: () => api.getProperties(id) });
}

export function useSetProperties() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: Property[] }) =>
      api.setProperties(id, changes),
    onSuccess: (_result, { id }) => client.invalidateQueries({ queryKey: keys.properties(id) }),
  });
}

export function useInstalledAddons(id: string) {
  return useQuery({ queryKey: keys.addons(id), queryFn: () => api.installedAddons(id) });
}

/** Modrinth search, 20 at a time; "load more" fetches the next page. */
export function useAddonSearch(id: string, query: string, sort: AddonSort) {
  return useInfiniteQuery({
    queryKey: keys.addonSearch(id, query, sort),
    queryFn: ({ pageParam }) => api.searchAddons(id, query, sort, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.hits.length, 0);
      return last.hits.length > 0 && loaded < last.total ? loaded : undefined;
    },
    // Keep the old results on screen while typing.
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

export type AddonAction =
  | { kind: "install"; projectId: string }
  | { kind: "enable" | "disable" | "remove" | "update"; file: string };

/** Every add-on change refreshes the installed list (and backups' add-on lists). */
export function useAddonAction(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: AddonAction): Promise<string[]> => {
      switch (action.kind) {
        case "install":
          return api.installAddon(id, action.projectId);
        case "enable":
        case "disable":
          await api.setAddonEnabled(id, action.file, action.kind === "enable");
          return [];
        case "remove":
          await api.removeAddon(id, action.file);
          return [];
        default:
          await api.updateAddon(id, action.file);
          return [];
      }
    },
    onSettled: () => void client.invalidateQueries({ queryKey: keys.addons(id) }),
  });
}

export function useWorlds(id: string) {
  return useQuery({ queryKey: keys.worlds(id), queryFn: () => api.listWorlds(id) });
}

export function useSingleplayerWorlds(enabled: boolean) {
  return useQuery({
    queryKey: keys.singleplayerWorlds,
    queryFn: api.singleplayerWorlds,
    enabled,
  });
}

export type WorldAction =
  | { kind: "activate" | "delete" | "export"; name: string }
  | { kind: "create"; name: string; seed: string; levelType: WorldType }
  | { kind: "import-singleplayer"; folder: string }
  | { kind: "import-zip" };

/** Resolves to a name or path for the toast (null when a pick was cancelled). */
export function useWorldAction(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: WorldAction): Promise<string | null> => {
      switch (action.kind) {
        case "activate":
          await api.setActiveWorld(id, action.name);
          return action.name;
        case "delete":
          await api.deleteWorld(id, action.name);
          return action.name;
        case "export":
          return api.exportWorld(id, action.name);
        case "create":
          await api.createWorld(id, {
            name: action.name,
            seed: action.seed,
            levelType: action.levelType,
          });
          return action.name;
        case "import-singleplayer":
          return api.importSingleplayerWorld(id, action.folder);
        default:
          return api.importWorldZip(id);
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.worlds(id) });
      // level-name (and maybe seed and type) changed.
      void client.invalidateQueries({ queryKey: keys.properties(id) });
      // Data packs live in the world.
      void client.invalidateQueries({ queryKey: keys.addons(id) });
    },
  });
}

/** Add files from the computer; `undefined` paths opens a file dialog. */
export function useAddAddonFiles(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (paths?: string[]) => api.addAddonFiles(id, paths),
    onSettled: () => void client.invalidateQueries({ queryKey: keys.addons(id) }),
  });
}
