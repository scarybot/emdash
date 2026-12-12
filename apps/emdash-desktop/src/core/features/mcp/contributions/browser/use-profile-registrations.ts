import { LOCAL_HOST_REF } from '@emdash/core/primitives/host/api';
import { useQueries } from '@tanstack/react-query';
import { useAgents } from '@core/features/agents/api/browser/use-agents';
import { getMcpClient } from '@core/features/mcp/api/browser/client';
import { useInstalledMcpServersLiveModel } from '../../browser/live-model-hooks';

export async function listEnabledRegistrations(providerId: string) {
  const result = await (await getMcpClient()).listForAgent({ host: LOCAL_HOST_REF, providerId });
  if (!result.success) throw new Error('Could not read MCP registrations');
  const enabled = result.data.servers.filter((s) => s.enabled !== false);
  const counts = new Map<string, number>();
  for (const server of enabled) counts.set(server.name, (counts.get(server.name) ?? 0) + 1);
  return enabled
    .filter((s) => counts.get(s.name) === 1)
    .map((s) => ({
      provider: providerId,
      server: s.name,
      http: s.transport === 'http',
      keys: Object.keys((s.transport === 'http' ? s.headers : s.env) ?? {}),
    }));
}

export function useProfileRegistrations() {
  const installed = useInstalledMcpServersLiveModel(LOCAL_HOST_REF);
  const agents = useAgents(LOCAL_HOST_REF);
  const ids = [...new Set(installed.data.flatMap((s) => s.providers))];
  const lists = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['mcp', 'profile-registrations', id],
      queryFn: () => listEnabledRegistrations(id),
      retry: false,
    })),
  });
  const agentName = (id: string) => agents.data?.find((a) => a.id === id)?.name ?? id;
  const entries = lists
    .flatMap((list) => list.data ?? [])
    .sort((a, b) => a.server.localeCompare(b.server) || a.provider.localeCompare(b.provider));
  return {
    entries,
    agentName,
    loading: installed.isLoading || lists.some((list) => list.isPending),
    failed: !!installed.error || lists.some((list) => list.isError),
    refresh: () => {
      void installed.refresh();
      for (const list of lists) void list.refetch();
    },
  };
}
