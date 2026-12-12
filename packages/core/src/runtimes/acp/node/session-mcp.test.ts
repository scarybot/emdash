import { describe, expect, it, vi } from 'vitest';
import {
  containerSettingsSchema,
  sessionMcpSchema,
  type ContainerPreset,
  type SessionMcp,
} from '#primitives/session-containers/api';
import { acpStartInputSchema } from '#runtimes/acp/api/schemas';
import { codexMcpAdapter } from '#services/agent-plugins/api/plugins/helpers/mcp';
import { installSessionServers, selectSessionServers } from '#services/session-containers/mcp';
import { registrationsToAcpMcpServers } from './runtime/mcp-servers';
import { persistedIntentV1Schema } from './runtime/session-intent-schemas';

const original = {
  name: 'grafana',
  command: 'mcp-grafana',
  args: ['-t', 'stdio'],
  env: { TOKEN: 'default-secret' },
  other: 'private',
};
const servers = [original, { name: 'github', command: 'other' }];
const profile = {
  provider: 'codex',
  server: 'grafana',
  name: 'stage',
  environment: { TOKEN: 'MCP_STAGE_TOKEN' },
};
const preset: ContainerPreset = {
  name: 'cluster',
  image: 'agent',
  firewallImage: 'firewall',
  internet: false,
  cidrs: [],
  forward: [],
  adapters: {},
  mcpProfiles: [profile, { ...profile, name: 'prod', environment: { TOKEN: 'MCP_PROD_TOKEN' } }],
};
const env = { MCP_STAGE_TOKEN: 'stage-secret', MCP_PROD_TOKEN: 'prod-secret' };
const selection: SessionMcp = {
  preset: preset.name,
  servers: [{ server: 'grafana', profile: 'stage' }],
};
const select = (input: SessionMcp) => selectSessionServers(input, preset, 'codex', servers, env);

describe('session MCP', () => {
  it('selects nothing by default and shares only an explicitly requested original', () => {
    expect(select({ ...selection, servers: [] })).toEqual([]);
    expect(select({ ...selection, servers: [{ server: 'grafana' }] })).toEqual([original]);
  });
  it('isolates profiles on the same registration without changing the original', () => {
    const first = select(selection);
    const second = select({ ...selection, servers: [{ server: 'grafana', profile: 'prod' }] });
    expect(first).toEqual([
      {
        name: 'grafana',
        command: original.command,
        args: original.args,
        env: { TOKEN: 'stage-secret' },
      },
    ]);
    expect(second[0].env).toEqual({ TOKEN: 'prod-secret' });
    expect(original.env.TOKEN).toBe('default-secret');
  });
  it('rejects missing variables, disabled servers and stale selections', () => {
    expect(() => selectSessionServers(selection, preset, 'codex', servers, {})).toThrow(
      'MCP_STAGE_TOKEN'
    );
    expect(() =>
      selectSessionServers(selection, preset, 'codex', [{ ...original, enabled: false }], env)
    ).toThrow('registration unavailable');
    expect(() => selectSessionServers(selection, preset, 'other', servers, env)).toThrow(
      'profile unavailable'
    );
    expect(() => select({ ...selection, preset: 'new' })).toThrow('original container preset');
    expect(() => selectSessionServers(selection, preset, 'codex', [], env)).toThrow(
      'registration unavailable'
    );
  });
  it('rejects duplicate profiles, secret literals and general forwarding of profile sources', () => {
    const valid = (p: ContainerPreset) =>
      containerSettingsSchema.safeParse({ active: p.name, presets: [p], templates: [] }).success;
    expect(valid(preset)).toBe(true);
    expect(valid({ ...preset, mcpProfiles: [profile, profile] })).toBe(false);
    expect(
      valid({ ...preset, mcpProfiles: [{ ...profile, environment: { TOKEN: 'secret' } }] })
    ).toBe(false);
    expect(valid({ ...preset, forward: ['MCP_STAGE_TOKEN'] })).toBe(false);
    expect(
      sessionMcpSchema.safeParse({
        ...selection,
        servers: [...selection.servers, ...selection.servers],
      }).success
    ).toBe(false);
  });
  it.each(['http', 'sse'])('replaces %s endpoint and headers for ACP', (type) => {
    const http = {
      ...preset,
      mcpProfiles: [
        {
          provider: 'codex',
          server: 'grafana',
          name: 'stage',
          endpoint: 'MCP_URL',
          headers: { Authorization: 'MCP_AUTH' },
        },
      ],
    };
    const resolve = (url: string, auth: string) =>
      selectSessionServers(
        selection,
        http,
        'codex',
        [{ name: 'grafana', type, url: 'https://old.invalid', headers: { old: 'secret' } }],
        { MCP_URL: url, MCP_AUTH: auth }
      );
    const url = 'https://stage.invalid/mcp';
    const selected = resolve(url, 'Bearer stage');
    expect(registrationsToAcpMcpServers(selected, { http: true, sse: true })).toEqual([
      { type, url, name: 'grafana', headers: [{ name: 'Authorization', value: 'Bearer stage' }] },
    ]);
    expect(() => resolve('file:///tmp/config', 'test')).toThrow('Invalid MCP endpoint');
    expect(() => resolve(url, 'bad\r\nHeader')).toThrow('Invalid MCP header');
  });
  it('keeps only selection identifiers through ACP launch and resume', () => {
    const input = acpStartInputSchema.parse({
      conversationId: 'one',
      providerId: 'codex',
      cwd: '/work',
      sessionId: null,
      sessionMcp: selection,
    });
    const intent = persistedIntentV1Schema.parse({
      ...input,
      version: '1',
      configured: {},
      presentation: {
        configured: {},
        lastKnownCapabilities: { availableCommands: [] },
        lastKnownMcpServers: [],
        lastKnownUsage: null,
        observedAt: null,
      },
    });
    expect(intent.sessionMcp).toEqual(selection);
    expect(sessionMcpSchema.safeParse({ ...selection, env }).success).toBe(false);
  });
  it('writes only the selected profile to the TUI home using the Codex adapter', async () => {
    const writeFile = vi.fn(async (_path: string, _content: string) => {});
    const container = { fs: { mkdir: async () => {}, writeFile } };
    await installSessionServers(container, codexMcpAdapter().writeServers, select(selection));
    expect(writeFile).toHaveBeenCalledTimes(1);
    const [path, content] = writeFile.mock.calls[0];
    expect(path).toBe('/tmp/emdash-home/.codex/config.toml');
    expect(content).toContain('stage-secret');
    expect(content).not.toMatch(/default-secret|prod-secret|github/);
    await expect(
      installSessionServers(
        container,
        codexMcpAdapter('../outside').writeServers,
        select(selection)
      )
    ).rejects.toThrow('Invalid MCP configuration path');
    expect(writeFile).toHaveBeenCalledTimes(1);
  });
});
