import type { ContainerPreset, SessionMcp } from '@emdash/core/primitives/session-containers/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { SessionMcpPicker } from '@core/features/mcp/contributions/browser/session-mcp-picker';
import { listEnabledRegistrations } from '@core/features/mcp/contributions/browser/use-profile-registrations';
import { parseProfile, profileDraft, SessionMcpProfiles } from './SessionMcpProfiles';

vi.mock('@core/features/agents/api/browser/use-agents', () => ({
  useAgents: () => ({
    data: [
      { id: 'codex', name: 'Codex' },
      { id: 'claude', name: 'Claude Code' },
    ],
  }),
}));
vi.mock('@core/features/mcp/browser/live-model-hooks', () => ({
  useInstalledMcpServersLiveModel: () => ({ data: [{ providers: ['codex', 'claude'] }] }),
}));
vi.mock('@core/features/mcp/api/browser/client', () => ({
  getMcpClient: async () => ({
    listForAgent: async ({ providerId }: { providerId: string }) => ({
      success: true,
      data: {
        servers: [
          providerId === 'codex'
            ? { name: 'grafana', transport: 'stdio', env: { GRAFANA_URL: 'private-value' } }
            : { name: 'grafana', transport: 'http', headers: { Authorization: 'private-value' } },
          { name: 'disabled', enabled: false, transport: 'stdio' },
          { name: 'ambiguous', transport: 'stdio' },
          { name: 'ambiguous', transport: 'http' },
        ],
      },
    }),
  }),
}));
vi.mock('@core/features/settings/api/browser/app-settings-client', () => ({
  getSessionMcpProfiles: async () => ({
    preset: 'Reports',
    profiles: [
      { server: 'grafana', name: 'Staging', http: false },
      { server: 'grafana', name: 'Production', http: false },
      { server: 'grafana', name: 'Wrong transport', http: true },
    ],
  }),
}));

const preset: ContainerPreset = {
  name: 'Logs',
  image: 'agent',
  firewallImage: 'firewall',
  internet: false,
  cidrs: [],
  forward: [],
  adapters: {},
  mcpProfiles: [
    {
      name: 'Staging',
      provider: 'codex',
      server: 'grafana',
      environment: { GRAFANA_URL: 'MCP_STAGING_URL' },
    },
  ],
};

function Editor() {
  const [profiles, setProfiles] = useState<ReturnType<typeof profileDraft>[]>([]);
  return <SessionMcpProfiles saved={[preset]} profiles={profiles} onChange={setProfiles} />;
}

async function editor() {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <Editor />
    </QueryClientProvider>
  );
  await page.getByText('MCP profiles · 0').click();
}
afterEach(async () => {
  await cleanup();
});

it('only suggests unique enabled registrations and key names', async () => {
  expect(await listEnabledRegistrations('codex')).toEqual([
    { provider: 'codex', server: 'grafana', http: false, keys: ['GRAFANA_URL'] },
  ]);
});
it('selects the agent-specific transport for a shared server name', async () => {
  await editor();
  await page.getByText('Add profile from server').click();
  await page.getByPlaceholder('Search servers or agents…').fill('Claude');
  await page.getByRole('option', { name: /Claude Code/ }).click();
  await expect.element(page.getByPlaceholder('MCP_STAGING_URL')).toBeVisible();
  await expect.element(page.getByRole('button', { name: /Authorization/ })).toBeVisible();
  expect(document.body.textContent).not.toContain('private-value');
});
it('copies a named profile from another preset and duplicates it independently', async () => {
  await editor();
  await page.getByText('Copy profile from another preset').click();
  await page.getByRole('option', { name: /Staging/ }).click();
  await expect.element(page.getByPlaceholder('e.g. Staging')).toHaveValue('Staging');
  await page.getByRole('button', { name: 'Duplicate Staging' }).click();
  await expect.element(page.getByPlaceholder('e.g. Staging')).toHaveValue('Staging copy');
  await page.getByPlaceholder('e.g. Staging').fill('Production');
  await page.getByPlaceholder('MCP_STAGING_URL').fill('MCP_PROD_URL');
  await page.getByText('Edit', { exact: true }).click();
  await expect.element(page.getByPlaceholder('MCP_STAGING_URL')).toHaveValue('MCP_STAGING_URL');
});

it('round-trips mappings and rejects duplicate keys and literal secrets', () => {
  const [stored] = preset.mcpProfiles ?? [];
  const draft = profileDraft(stored);
  expect([draft].map(parseProfile)).toEqual([stored]);
  expect(() =>
    [{ ...draft, bindings: [...draft.bindings, ...draft.bindings] }].map(parseProfile)
  ).toThrow('different key');
  expect(() =>
    [{ ...draft, bindings: [{ key: 'URL', source: 'literal' }] }].map(parseProfile)
  ).toThrow('host variable');
});

it('selects a saved profile by name and can revoke all access', async () => {
  const change = vi.fn();
  function Task() {
    const [value, set] = useState<SessionMcp>();
    return (
      <SessionMcpPicker
        taskPreset="Reports"
        providerId="codex"
        value={value}
        onChange={(next) => {
          change(next);
          set(next);
        }}
      />
    );
  }
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <Task />
    </QueryClientProvider>
  );
  await page.getByText('Off', { exact: true }).click();
  expect(change).not.toHaveBeenCalled();
  await page.getByPlaceholder('Find a profile…').fill('prod');
  await page.getByRole('option', { name: /Production/ }).click();
  expect(change).toHaveBeenLastCalledWith({
    preset: 'Reports',
    servers: [{ server: 'grafana', profile: 'Production' }],
  });
  await page.getByText('Turn all off').click();
  expect(change).toHaveBeenLastCalledWith({ preset: 'Reports', servers: [] });
});
