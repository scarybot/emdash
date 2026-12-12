import { LOCAL_HOST_REF } from '@emdash/core/primitives/host/api';
import type { SessionMcp, McpProfile } from '@emdash/core/primitives/session-containers/api';
import { Select } from '@emdash/ui/react/primitives';
import { useEffect, useState } from 'react';
import { getMcpClient } from '@core/features/mcp/api/browser/client';
import { getSessionMcpProfiles } from '@core/features/settings/api/browser/app-settings-client';

type Catalog = { preset: string; names: string[]; profiles: Pick<McpProfile, 'name' | 'server'>[] };
type Props = {
  taskPreset?: string | null;
  providerId: string;
  value?: SessionMcp;
  onChange: (value: SessionMcp) => void;
};

export function SessionMcpPicker({ taskPreset, providerId, value, onChange }: Props) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const settings = await getSessionMcpProfiles(providerId, taskPreset);
      if (!settings || cancelled) return;
      const result = await (
        await getMcpClient()
      ).listForAgent({ host: LOCAL_HOST_REF, providerId });
      if (cancelled) return;
      if (!result.success) {
        setFailed(true);
        return;
      }
      setCatalog({
        ...settings,
        names: result.data.servers.filter((s) => s.enabled !== false).map((s) => s.name),
      });
    }
    void load().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [providerId, taskPreset]);
  if (failed)
    return (
      <p role="status" className="text-muted-foreground text-xs">
        Could not load MCP registrations.
      </p>
    );
  if (!catalog?.names.length) return null;
  const selected = value?.servers ?? [];
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer">MCP servers · {selected.length} selected</summary>
      <p className="text-muted-foreground my-2 text-xs">
        The {catalog.preset} network policy still applies. Original shares the registered settings
        and credentials with this session.
      </p>
      <div className="max-h-48 space-y-2 overflow-y-auto">
        {catalog.names.map((server) => {
          const profiles = catalog.profiles.filter((p) => p.server === server);
          const current = selected.find((s) => s.server === server);
          const id = current
            ? current.profile
              ? 'profile:' + current.profile
              : 'original'
            : 'off';
          return (
            <div key={server} className="flex items-center justify-between gap-2">
              <span className="truncate">{server}</span>
              <Select.Root
                value={id}
                onValueChange={(next) => {
                  if (next === null) return;
                  const servers = selected.filter((s) => s.server !== server);
                  if (next === 'original') servers.push({ server });
                  else if (next.startsWith('profile:'))
                    servers.push({ server, profile: next.slice(8) });
                  onChange({ preset: catalog.preset, servers });
                }}
              >
                <Select.Trigger aria-label={'MCP profile for ' + server}>
                  <Select.Value>{current?.profile ?? (current ? 'Original' : 'Off')}</Select.Value>
                </Select.Trigger>
                <Select.Content>
                  <Select.Item value="off">Off</Select.Item>
                  <Select.Item value="original">Original</Select.Item>
                  {profiles.map((p) => (
                    <Select.Item key={p.name} value={'profile:' + p.name}>
                      {p.name}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </div>
          );
        })}
      </div>
    </details>
  );
}
