import { posix } from 'node:path';
import type { McpServerRegistration } from '#primitives/mcp/api';
import type { PluginFs } from '#primitives/plugin-fs/api';
import type { SessionMcp, ContainerPreset } from '#primitives/session-containers/api';

export function selectSessionServers(
  selection: SessionMcp,
  preset: ContainerPreset,
  provider: string,
  servers: readonly McpServerRegistration[],
  env: Readonly<Record<string, string | undefined>>
): McpServerRegistration[] {
  if (selection.preset !== preset.name)
    throw new Error('Restore the original container preset for this conversation.');
  function value(key: string) {
    const v = Object.hasOwn(env, key) ? env[key] : undefined;
    if (!v) throw new Error('Missing MCP profile variable ' + key);
    return v;
  }
  function resolve(bindings: Record<string, string> | undefined) {
    return Object.fromEntries(
      Object.entries(bindings ?? {}).map(([key, source]) => [key, value(source)])
    );
  }
  return selection.servers.map(({ server, profile }) => {
    const found = servers.filter((s) => s.name === server && s.enabled !== false);
    if (found.length !== 1) throw new Error('MCP registration unavailable: ' + server);
    const base = found[0];
    if (!profile) return base;
    const variant = preset.mcpProfiles?.find(
      (p) => p.name === profile && p.server === server && p.provider === provider
    );
    if (!variant) throw new Error('MCP profile unavailable: ' + profile);
    if (
      base.type === 'sse' ||
      base.type === 'http' ||
      base.transport === 'http' ||
      (!base.command && base.url)
    ) {
      if (!variant.endpoint || variant.environment)
        throw new Error('Set an HTTP endpoint variable for ' + profile);
      const url = URL.parse(value(variant.endpoint));
      if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Invalid MCP endpoint for ' + profile);
      const headers = resolve(variant.headers);
      if (Object.values(headers).some((v) => /[\r\n]/.test(v)))
        throw new Error('Invalid MCP header for ' + profile);
      return { name: server, type: base.type ?? 'http', transport: 'http', url: url.href, headers };
    }
    if (!base.command || variant.endpoint || variant.headers || !variant.environment)
      throw new Error('Set stdio environment bindings for ' + profile);
    return {
      name: server,
      command: base.command,
      args: base.args,
      env: resolve(variant.environment),
    };
  });
}

export async function installSessionServers(
  container: {
    fs: {
      mkdir: (path: string) => Promise<unknown>;
      writeFile: (path: string, content: string) => Promise<void>;
    };
  },
  writeServers: (fs: PluginFs, servers: McpServerRegistration[]) => Promise<void>,
  servers: McpServerRegistration[]
) {
  const files = new Map<string, string>();
  await writeServers(
    {
      read: async (path) => files.get(path) ?? null,
      exists: async (path) => files.has(path),
      delete: async (path) => {
        files.delete(path);
      },
      list: async () => [],
      write: async (path, content) => {
        files.set(path, content);
      },
    },
    servers
  );
  if (!files.size) throw new Error('Provider did not write an MCP configuration');
  const home = '/tmp/emdash-home';
  for (const [relative, content] of files) {
    const path = posix.resolve(home, relative);
    if (!path.startsWith(home + '/')) throw new Error('Invalid MCP configuration path');
    await container.fs.mkdir(posix.dirname(path));
    await container.fs.writeFile(path, content);
  }
}
