// TanStack Query hooks: they cache backend data, track loading/error state,
// and refresh the server list automatically after a change.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type NewServer, type ServerConfig } from "./servers";

export const keys = {
  servers: ["servers"] as const,
  server: (id: string) => ["servers", id] as const,
  versions: (snapshots: boolean) => ["versions", snapshots] as const,
  appInfo: ["appInfo"] as const,
};

export function useServers() {
  return useQuery({ queryKey: keys.servers, queryFn: api.listServers });
}

export function useServer(id: string) {
  return useQuery({ queryKey: keys.server(id), queryFn: () => api.getServer(id) });
}

export function useVersions(includeSnapshots = false) {
  return useQuery({
    queryKey: keys.versions(includeSnapshots),
    queryFn: () => api.listVersions(includeSnapshots),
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
    mutationFn: (server: NewServer) => api.createServer(server),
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
