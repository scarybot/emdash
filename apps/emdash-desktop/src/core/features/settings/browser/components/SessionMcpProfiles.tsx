import type { McpProfile } from '@emdash/core/primitives/session-containers/api';
import { Button, Input, Switch, Textarea } from '@emdash/ui/react/primitives';

export function profileDraft(profile: McpProfile) {
  return {
    name: profile.name,
    server: profile.server,
    provider: profile.provider,
    http: !!profile.endpoint,
    endpoint: profile.endpoint ?? '',
    bindings: Object.entries(profile.headers ?? profile.environment ?? {})
      .map(([key, source]) => key + '=' + source)
      .join('\n'),
  };
}
type Draft = ReturnType<typeof profileDraft>;
export function parseProfile(draft: Draft): McpProfile {
  const pairs = draft.bindings
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [key, source, ...extra] = line.split('=');
      if (!key.trim() || !source?.trim() || extra.length)
        throw new SyntaxError('Invalid MCP binding');
      return [key.trim(), source.trim()];
    });
  const bindings = Object.fromEntries(pairs);
  if (Object.keys(bindings).length !== pairs.length) throw new SyntaxError('Duplicate MCP binding');
  return {
    name: draft.name,
    provider: draft.provider,
    server: draft.server,
    ...(draft.http ? { endpoint: draft.endpoint, headers: bindings } : { environment: bindings }),
  };
}

const grafana = ['staging', 'production'].map((name) =>
  profileDraft({
    provider: 'codex',
    server: 'grafana',
    name,
    environment: {
      GRAFANA_URL: 'MCP_' + name.toUpperCase() + '_URL',
      GRAFANA_SERVICE_ACCOUNT_TOKEN: 'MCP_' + name.toUpperCase() + '_TOKEN',
    },
  })
);

export function SessionMcpProfiles({
  profiles,
  onChange,
}: {
  profiles: Draft[];
  onChange: (profiles: Draft[]) => void;
}) {
  return (
    <details>
      <summary className="cursor-pointer">MCP profiles · {profiles.length}</summary>
      <p className="text-muted-foreground my-2">
        Match the agent ID and registration name exactly. Use host variable names starting with
        MCP_. Keep tokens out of these fields.
      </p>
      {profiles.map((profile, index) => {
        function edit(patch: Partial<Draft>) {
          onChange(profiles.map((p, i) => (i === index ? { ...p, ...patch } : p)));
        }
        return (
          <fieldset key={index} className="mb-3 grid gap-2 rounded-md border p-3">
            <legend>Profile {index + 1}</legend>
            <div className="grid grid-cols-2 gap-2">
              <label>
                Agent ID
                <Input
                  value={profile.provider}
                  placeholder="codex"
                  onChange={(e) => edit({ provider: e.target.value })}
                />
              </label>
              <label>
                Registration
                <Input
                  value={profile.server}
                  placeholder="grafana"
                  onChange={(e) => edit({ server: e.target.value })}
                />
              </label>
            </div>
            <label>
              Profile name
              <Input
                value={profile.name}
                placeholder="staging"
                onChange={(e) => edit({ name: e.target.value })}
              />
            </label>
            <div className="flex items-center justify-between">
              HTTP or SSE
              <Switch
                aria-label="HTTP or SSE"
                checked={profile.http}
                onCheckedChange={(http) => edit({ http, bindings: '', endpoint: '' })}
              />
            </div>
            {profile.http && (
              <label>
                Endpoint variable
                <Input
                  placeholder="MCP_STAGING_URL"
                  value={profile.endpoint}
                  onChange={(e) => edit({ endpoint: e.target.value })}
                />
              </label>
            )}
            <label>
              {profile.http ? 'Replacement headers' : 'Replacement environment'} · one mapping per
              line
              <Textarea
                className="font-mono text-xs"
                rows={3}
                placeholder={
                  profile.http ? 'Authorization=MCP_STAGING_AUTH' : 'GRAFANA_URL=MCP_STAGING_URL'
                }
                value={profile.bindings}
                onChange={(e) => edit({ bindings: e.target.value })}
              />
            </label>
            <div className="flex gap-2">
              <Button
                size="xs"
                variant="secondary"
                onClick={() =>
                  onChange([...profiles, { ...profile, name: profile.name + ' copy' }])
                }
              >
                Duplicate
              </Button>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => onChange(profiles.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="xs"
          onClick={() =>
            onChange([...profiles, profileDraft({ provider: '', server: '', name: '' })])
          }
        >
          Add profile
        </Button>
        <Button variant="secondary" size="xs" onClick={() => onChange([...profiles, ...grafana])}>
          Add two Grafana examples
        </Button>
      </div>
    </details>
  );
}
