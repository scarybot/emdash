import type { ContainerPreset, McpProfile } from '@emdash/core/primitives/session-containers/api';
import { ComboboxPopover } from '@emdash/ui/react/components';
import { Button, Input } from '@emdash/ui/react/primitives';
import { ArrowLeft, Copy, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useProfileRegistrations } from '@core/features/mcp/contributions/browser/use-profile-registrations';

export function profileDraft(profile: McpProfile) {
  return {
    name: profile.name,
    server: profile.server,
    provider: profile.provider,
    http: !!profile.endpoint,
    endpoint: profile.endpoint ?? '',
    bindings: Object.entries(profile.headers ?? profile.environment ?? {}).map(([key, source]) => ({
      key,
      source,
    })),
  };
}
type Draft = ReturnType<typeof profileDraft>;

function profileError(draft: Draft, profiles: Draft[]) {
  const name = draft.name.trim();
  if (!name) return 'Give this connection a name so you can find it when starting a task.';
  if (name.length > 80 || /^(off|original)$/i.test(name))
    return 'Choose a profile name of up to 80 characters other than Off or Original.';
  if (
    profiles.some(
      (other) =>
        other !== draft &&
        other.name.trim() === name &&
        other.server === draft.server &&
        other.provider === draft.provider
    )
  )
    return 'This server already has a profile with that name.';
  const validSource = (s: string) => /^MCP_\w+$/.test(s.trim());
  if (draft.http && !validSource(draft.endpoint))
    return 'Use an MCP_ variable for the endpoint URL.';
  const keys = new Set<string>();
  for (const binding of draft.bindings) {
    const key = binding.key.trim();
    if (draft.http ? !/^[A-Za-z0-9_-]+$/.test(key) : !/^(?!AWS_|EMDASH_)[A-Za-z_]\w*$/.test(key))
      return draft.http
        ? 'Enter a valid header name.'
        : 'Enter a valid environment key outside AWS_ and EMDASH_.';
    const unique = draft.http ? key.toLowerCase() : key;
    if (keys.has(unique)) return 'Each mapping needs a different key.';
    keys.add(unique);
    if (!validSource(binding.source))
      return 'Choose a host variable starting with MCP_ for each mapping.';
  }
}

export class McpProfileError extends Error {}

export function parseProfile(draft: Draft, _index: number, profiles: Draft[]): McpProfile {
  const error = profileError(draft, profiles);
  if (error) throw new McpProfileError(draft.server + ' · ' + error);
  const bindings = Object.fromEntries(
    draft.bindings.map(({ key, source }) => [key.trim(), source.trim()])
  );
  return {
    name: draft.name.trim(),
    provider: draft.provider,
    server: draft.server,
    ...(draft.http
      ? { endpoint: draft.endpoint.trim(), headers: bindings }
      : { environment: bindings }),
  };
}

type Props = {
  profiles: Draft[];
  saved: ContainerPreset[];
  onChange: (profiles: Draft[]) => void;
};

export function SessionMcpProfiles(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">
        MCP profiles · {props.profiles.length}
      </summary>
      {open && <ProfileEditor {...props} />}
    </details>
  );
}

function ProfileEditor({ profiles, saved, onChange }: Props) {
  const { entries, agentName, loading, failed, refresh } = useProfileRegistrations();
  const [editing, setEditing] = useState<number>();
  const copies = saved.flatMap((preset) =>
    (preset.mcpProfiles ?? [])
      .filter(
        (p) =>
          entries.some(
            (r) => r.provider === p.provider && r.server === p.server && r.http === !!p.endpoint
          ) &&
          !profiles.some(
            (other) =>
              other.provider === p.provider &&
              other.server === p.server &&
              other.name.trim() === p.name
          )
      )
      .map((p) => ({
        id: JSON.stringify([preset.name, p.provider, p.server, p.name]),
        preset: preset.name,
        profile: p,
      }))
  );
  const add = (profile: Draft) => {
    setEditing(profiles.length);
    onChange([...profiles, profile]);
  };
  return (
    <div className="mt-3 grid min-w-0 gap-3">
      <p className="text-xs text-foreground-muted">
        Add a profile for each cluster. Enable it in Create Task under MCP servers.
      </p>
      <div className="grid min-w-0 gap-2">
        {profiles.map((p, i) => {
          const registration = entries.find(
            (r) => r.provider === p.provider && r.server === p.server
          );
          const expanded = editing === i;
          const error = profileError(p, profiles);
          const edit = (patch: Partial<Draft>) =>
            onChange(profiles.map((item, j) => (j === i ? { ...p, ...patch } : item)));
          return (
            <div key={i} className="grid min-w-0 gap-2 rounded-md border p-3">
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium" title={p.name}>
                    {p.name || 'New profile'}
                  </div>
                  <div className="truncate text-xs text-foreground-muted" title={p.server}>
                    {p.server} · {agentName(p.provider)} · {p.http ? 'HTTP / SSE' : 'stdio'}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => setEditing(expanded ? undefined : i)}
                >
                  {expanded ? 'Close' : 'Edit'}
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  aria-label={'Duplicate ' + p.name}
                  title="Duplicate profile"
                  onClick={() => {
                    const base = p.name.trim().slice(0, 65) + ' copy';
                    let name = base;
                    let n = 2;
                    while (
                      profiles.some(
                        (other) =>
                          other.provider === p.provider &&
                          other.server === p.server &&
                          other.name.trim() === name
                      )
                    )
                      name = base + ' ' + n++;
                    add({ ...p, name });
                  }}
                >
                  <Copy size={14} />
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  aria-label={'Remove profile ' + p.name}
                  title="Remove profile"
                  onClick={() => {
                    setEditing(undefined);
                    onChange(profiles.filter((_, j) => j !== i));
                  }}
                >
                  <X size={14} />
                </Button>
              </div>
              {!loading && !failed && (!registration || registration.http !== p.http) && (
                <p role="alert" className="text-xs text-foreground-error">
                  This registration is missing, disabled or has changed transport. Restore it in MCP
                  or create a profile for another server.
                </p>
              )}
              {expanded && (
                <>
                  <label className="grid gap-1">
                    Profile name
                    <Input
                      value={p.name}
                      placeholder="e.g. Staging"
                      maxLength={80}
                      onChange={(e) => edit({ name: e.target.value })}
                    />
                  </label>
                  <p className="text-xs text-foreground-muted">
                    Use host variable names beginning with MCP_. Never enter secrets. These mappings
                    replace the registered {p.http ? 'headers' : 'environment'}.
                  </p>
                  {p.http && (
                    <label className="grid gap-1">
                      Endpoint URL variable
                      <Input
                        value={p.endpoint}
                        placeholder="MCP_STAGING_URL"
                        onChange={(e) => edit({ endpoint: e.target.value })}
                      />
                    </label>
                  )}
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-1.5">
                    {p.bindings.length > 0 && (
                      <>
                        <span className="text-xs font-medium">
                          {p.http ? 'HTTP header' : 'Server variable'}
                        </span>
                        <span />
                        <span className="col-span-2 text-xs font-medium">Host variable</span>
                      </>
                    )}
                    {p.bindings.map((row, j) => {
                      const update = (fields: Partial<typeof row>) =>
                        edit({
                          bindings: p.bindings.map((b, k) => (k === j ? { ...b, ...fields } : b)),
                        });
                      return (
                        <div className="contents" key={j}>
                          <Input
                            aria-label={'Mapping key ' + (j + 1)}
                            value={row.key}
                            placeholder={p.http ? 'Authorization' : 'GRAFANA_URL'}
                            onChange={(e) => update({ key: e.target.value })}
                          />
                          <ArrowLeft size={13} className="text-foreground-muted" />
                          <Input
                            aria-label={'Host variable ' + (j + 1)}
                            value={row.source}
                            placeholder="MCP_STAGING_URL"
                            onChange={(e) => update({ source: e.target.value })}
                          />
                          <Button
                            size="xs"
                            variant="secondary"
                            aria-label={'Remove mapping ' + (j + 1)}
                            onClick={() => edit({ bindings: p.bindings.filter((_, k) => k !== j) })}
                          >
                            <X size={13} />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {registration?.keys
                      .filter((key) => !p.bindings.some((b) => b.key === key))
                      .map((key) => (
                        <Button
                          key={key}
                          variant="secondary"
                          size="xs"
                          onClick={() => edit({ bindings: [...p.bindings, { key, source: '' }] })}
                        >
                          <Plus size={12} />
                          {key}
                        </Button>
                      ))}
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => edit({ bindings: [...p.bindings, { key: '', source: '' }] })}
                    >
                      <Plus size={12} />
                      Add mapping
                    </Button>
                  </div>
                </>
              )}
              {error && (
                <p
                  className={
                    p.name.trim()
                      ? 'text-xs text-foreground-error'
                      : 'text-xs text-foreground-muted'
                  }
                  role="status"
                >
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {loading && (
        <p role="status" className="text-xs">
          Looking up registrations…
        </p>
      )}
      {failed && (
        <p role="alert" className="text-xs">
          Some registrations could not be loaded.
        </p>
      )}
      {!loading && !failed && entries.length === 0 && (
        <p className="text-xs text-foreground-muted">
          No enabled servers found. Add a server in Settings → MCP, then refresh.
        </p>
      )}
      <div className="flex min-w-0 items-center gap-2">
        {entries.length > 0 && (
          <ComboboxPopover
            items={entries}
            value={null}
            appearance="input"
            className="min-w-0 flex-1"
            itemToKey={(r) => JSON.stringify([r.provider, r.server])}
            itemToLabel={(r) => r.server + ' ' + agentName(r.provider) + ' ' + r.provider}
            renderTrigger={() => 'Add profile from server'}
            triggerTitle={() => 'Add profile from server'}
            renderItem={(r) => (
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate font-medium">{r.server}</span>
                <span className="ml-auto shrink-0 text-xs text-foreground-muted">
                  {agentName(r.provider)} · {r.http ? 'HTTP / SSE' : 'stdio'}
                </span>
              </span>
            )}
            searchPlaceholder="Search servers or agents…"
            onValueChange={(id) => {
              const entry = entries.find((r) => JSON.stringify([r.provider, r.server]) === id);
              if (entry)
                add({
                  server: entry.server,
                  provider: entry.provider,
                  http: entry.http,
                  name: '',
                  endpoint: '',
                  bindings: [],
                });
            }}
          />
        )}
        <Button size="xs" variant="secondary" disabled={loading} onClick={refresh}>
          Refresh
        </Button>
      </div>
      {copies.length > 0 && (
        <ComboboxPopover
          items={copies}
          value={null}
          appearance="input"
          className="w-full"
          itemToKey={(r) => r.id}
          itemToLabel={(r) =>
            [r.profile.name, r.profile.server, agentName(r.profile.provider), r.preset].join(' ')
          }
          renderTrigger={() => 'Copy profile from another preset'}
          renderItem={({ preset, profile }) => (
            <span className="grid min-w-0">
              <span className="truncate">
                {profile.name} · {profile.server}
              </span>
              <span className="truncate text-xs text-foreground-muted">
                {agentName(profile.provider)} · {preset}
              </span>
            </span>
          )}
          searchPlaceholder="Search profiles, servers or presets…"
          onValueChange={(id) => {
            const copy = copies.find((item) => item.id === id);
            if (copy) add(profileDraft(copy.profile));
          }}
        />
      )}
    </div>
  );
}
