// TanStack Query hooks: they cache backend data, track loading/error state,
// and refresh the server list automatically after a change.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  stoppedRuntime,
  type AppSettings,
  type NewServer,
  type ServerSetup,
  type Sharing,
  type Platform,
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
  settings: ["settings"] as const,
  javaRuntimes: ["javaRuntimes"] as const,
  /** Kept fresh by `playit-update` events. */
  playit: ["playit"] as const,
  lanAddress: ["lanAddress"] as const,
  /** Kept fresh by `port-forward-update` events. */
  portForward: ["portForward"] as const,
  firewall: (port: number) => ["firewall", port] as const,
  whitelist: (id: string) => ["whitelist", id] as const,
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

export function useWhitelist(id: string) {
  return useQuery({ queryKey: keys.whitelist(id), queryFn: () => api.getWhitelist(id) });
}

/** Add or remove a player; the backend returns the new list. */
export function useEditWhitelist(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, add }: { name: string; add: boolean }) =>
      add ? api.whitelistAdd(id, name) : api.whitelistRemove(id, name),
    onSuccess: (list) => client.setQueryData(keys.whitelist(id), list),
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
  const setServer = useSetServer();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: string }) =>
      api.changeVersion(id, version),
    onSuccess: setServer,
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
