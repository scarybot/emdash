import type { SessionMcp } from '@emdash/core/primitives/session-containers/api';
import { ComboboxPopover } from '@emdash/ui/react/components';
import { Button, Input } from '@emdash/ui/react/primitives';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getSessionMcpProfiles } from '@core/features/settings/api/browser/app-settings-client';
import { listEnabledRegistrations } from './use-profile-registrations';

type Props = {
  taskPreset?: string | null;
  providerId: string;
  value?: SessionMcp;
  onChange: (value: SessionMcp) => void;
};

export function SessionMcpPicker({ taskPreset, providerId, value, onChange }: Props) {
  const [query, setQuery] = useState('');
  const {
    data: catalog,
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: [
      'mcp',
      'conversation-options',
      providerId,
      taskPreset === undefined ? { default: true } : taskPreset,
    ],
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const settings = await getSessionMcpProfiles(providerId, taskPreset);
      if (!settings) return null;
      const registrations = await listEnabledRegistrations(providerId);
      return {
        ...settings,
        registrations: registrations
          .map((r) => ({
            server: r.server,
            profiles: settings.profiles
              .filter((p) => p.server === r.server && p.http === r.http)
              .map((p) => p.name),
          }))
          .sort(
            (a, b) =>
              Number(!!b.profiles.length) - Number(!!a.profiles.length) ||
              a.server.localeCompare(b.server)
          ),
      };
    },
  });
  if (isPending)
    return taskPreset ? (
      <p role="status" className="text-xs text-foreground-muted">
        Loading MCP servers…
      </p>
    ) : null;
  if (isError)
    return (
      <div role="alert" className="flex items-center justify-between gap-2 text-xs">
        Could not load MCP registrations.
        <Button size="xs" variant="secondary" onClick={() => void refetch()}>
          Retry
        </Button>
      </div>
    );
  if (!catalog) return null;
  const selected = value?.servers ?? [];
  const available = catalog.registrations;
  const filter = available.length > 4 ? query.trim().toLowerCase() : '';
  const matches = available.filter(({ server, profiles }) =>
    [server, ...profiles].some((text) => text.toLowerCase().includes(filter))
  );
  const invalid = selected.filter(
    (item) =>
      !available.some(
        (r) => r.server === item.server && (!item.profile || r.profiles.includes(item.profile))
      )
  );
  return (
    <section
      className="my-2 grid min-w-0 gap-2 rounded-md border p-3 text-sm"
      aria-label="MCP servers"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">MCP servers</span>
        <span className="mr-auto text-xs text-foreground-muted">{selected.length} enabled</span>
        {selected.length > 0 && (
          <Button
            variant="secondary"
            size="xs"
            onClick={() => onChange({ preset: catalog.preset, servers: [] })}
          >
            Turn all off
          </Button>
        )}
        <Button variant="secondary" size="xs" onClick={() => void refetch()}>
          Refresh
        </Button>
      </div>
      {invalid.length > 0 && (
        <p role="alert" className="text-xs text-foreground-error">
          Unavailable selection for {invalid.map((s) => s.server).join(', ')}. Restore the
          registration or turn it off before starting.
        </p>
      )}
      {available.length === 0 ? (
        <p className="text-xs text-foreground-muted">
          No enabled registrations for this agent. Add a server in Settings → MCP or choose another
          agent.
        </p>
      ) : (
        <>
          <p className="text-xs text-foreground-muted">
            Choose a profile or use Original to share registered credentials. The {catalog.preset}{' '}
            network policy still applies.
          </p>
          {available.length > 4 && (
            <Input
              aria-label="Filter MCP servers"
              placeholder="Search servers or profiles…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          <div className="max-h-48 min-w-0 divide-y overflow-y-auto">
            {matches.length === 0 && (
              <p className="py-2 text-xs text-foreground-muted">No matching servers or profiles.</p>
            )}
            {matches.map(({ server, profiles }) => {
              const current = selected.find((s) => s.server === server);
              const options = [
                { id: 'off', label: 'Off', detail: 'No access' },
                ...profiles.map((name) => ({
                  id: 'profile:' + name,
                  label: name,
                  detail: 'Saved profile',
                })),
                { id: 'original', label: 'Original', detail: 'Includes registered credentials' },
              ];
              return (
                <div key={server} className="flex min-w-0 items-center justify-between gap-3 py-2">
                  <div className="grid min-w-0 gap-0.5">
                    <span className="truncate font-medium" title={server}>
                      {server}
                    </span>
                    {profiles.length > 0 && (
                      <span
                        className="truncate text-xs text-foreground-muted"
                        title={profiles.join(', ')}
                      >
                        {profiles.join(' · ')}
                      </span>
                    )}
                  </div>
                  <ComboboxPopover
                    items={options}
                    value={
                      current?.profile ? 'profile:' + current.profile : current ? 'original' : 'off'
                    }
                    itemToKey={(o) => o.id}
                    itemToLabel={(o) => o.label}
                    appearance="input"
                    className="w-40 max-w-[50%]"
                    contentWidth="content-at-least-trigger"
                    triggerTitle={() => 'MCP profile for ' + server}
                    renderTrigger={(o) => (
                      <span className="flex min-w-0 items-center gap-2">
                        {current && (
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-foreground-success"
                          />
                        )}
                        <span className="truncate">{o?.label ?? 'Unavailable'}</span>
                      </span>
                    )}
                    renderItem={(o) => (
                      <span className="grid min-w-0">
                        <span className="truncate">{o.label}</span>
                        <span className="text-xs text-foreground-muted">{o.detail}</span>
                      </span>
                    )}
                    searchPlaceholder="Find a profile…"
                    onValueChange={(next) => {
                      const servers = selected.filter((s) => s.server !== server);
                      if (next === 'original') servers.push({ server });
                      else if (next.startsWith('profile:'))
                        servers.push({ server, profile: next.slice(8) });
                      onChange({ preset: catalog.preset, servers });
                    }}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
