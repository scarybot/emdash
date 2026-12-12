import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  containerSettingsSchema,
  type ContainerPreset,
  type AwsTemplate,
} from '#primitives/session-containers/api';
import { FakeAcpProcessHost, createRecordingListener } from '#runtimes/acp/node/acp-test-support';
import { AgentTerminalManager } from '#runtimes/acp/node/agent-ports/terminal-manager';
import { acpConnectionCacheKey } from '#runtimes/acp/node/connection/source';
import { permissions, firewall, serviceRules } from '#services/session-containers/network';
import {
  startContainer,
  activePolicy,
  saveContainerSettings,
} from '#services/session-containers/node';

const preset: ContainerPreset = {
  name: 'test',
  image: 'agent:latest',
  firewallImage: 'firewall:latest',
  internet: false,
  cidrs: [],
  forward: ['API_KEY'],
  adapters: { codex: ['codex-acp'] },
};
const kube: NonNullable<ContainerPreset['kubernetes']> = {
  namespace: 'sessions',
  context: 'test-context',
  claim: 'data',
  workspaceRoot: '/data',
  services: [{ name: 'web', namespace: 'frontend' }],
  access: [{ namespace: 'apps', group: 'apps', resources: ['deployments'], verbs: 'read' }],
};
const template: AwsTemplate = {
  name: 'limited',
  roleArn: 'arn:aws:iam::123456789012:role/Agent',
  policy: {
    Version: '2012-10-17',
    Statement: [{ Effect: 'Allow', Action: ['s3:ListAllMyBuckets'], Resource: ['*'] }],
  },
};
const credentials = {
  AccessKeyId: 'keyId',
  SecretAccessKey: 'secretValue',
  SessionToken: 'temporaryToken',
};
function recorder() {
  return vi.fn(async (command: string, args: string[], _input?: string) => {
    if (command === 'aws-vault') return JSON.stringify(credentials);
    if (args.includes('get'))
      return JSON.stringify({ spec: { clusterIP: '10.96.0.1', ports: [{ port: 443 }] } });
    return '';
  });
}

describe('container session policies', () => {
  it('keeps task access separate from the current global default', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'emdash-access-'));
    try {
      const path = join(dir, 'settings.json');
      const second = {
        ...preset,
        name: 'pod',
        kubernetes: kube,
        aws: { profile: 'test', template: template.name },
      };
      await saveContainerSettings(path, {
        active: preset.name,
        presets: [preset, second],
        templates: [template],
      });
      expect(await activePolicy(path, second.name)).toEqual({ preset: second, template });
      expect(await activePolicy(path, null)).toBeUndefined();
      expect((await activePolicy(path))?.preset).toEqual(preset);
      await saveContainerSettings(path, { active: null, presets: [preset], templates: [] });
      expect((await activePolicy(path, preset.name))?.preset).toEqual(preset);
      await expect(activePolicy(path, second.name)).rejects.toThrow('missing task access preset');
      await expect(activePolicy(undefined, second.name)).rejects.toThrow('local project');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('stores the selected preset and refuses corrupted settings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'emdash-container-'));
    try {
      const path = join(dir, 'settings.json');
      expect(await activePolicy(path)).toBeUndefined();
      await saveContainerSettings(path, { active: preset.name, presets: [preset], templates: [] });
      expect((await activePolicy(path))?.preset).toEqual(preset);
      await writeFile(path, '{');
      await expect(activePolicy(path)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('rejects malformed policy fields and missing AWS templates', () => {
    for (const patch of [
      { cidrs: ['10.0.0.0/33'] },
      { cidrs: ['10.0.0.0/8; echo unsafe'] },
      { forward: ['AWS_SECRET_ACCESS_KEY'] },
      { aws: { profile: 'dev', template: 'missing' } },
      { kubernetes: { ...kube, context: '' } },
    ]) {
      expect(
        containerSettingsSchema.safeParse({
          active: 'test',
          presets: [{ ...preset, ...patch }],
          templates: [],
        }).success
      ).toBe(false);
    }
  });
  it('isolates ACP connections by conversation and policy', () => {
    const key = { providerId: 'codex', cwd: '/repo' };
    const isolated = (conversationId: string, internet = false) =>
      acpConnectionCacheKey({
        ...key,
        isolation: { conversationId, policy: { preset: { ...preset, internet } } },
      });
    expect(
      new Set([acpConnectionCacheKey(key), isolated('one'), isolated('two'), isolated('two', true)])
        .size
    ).toBe(4);
  });
  it('allows specific IPv4 destinations before excluding private networks from public access', () => {
    const rules = firewall({ ...preset, internet: true, cidrs: ['10.2.0.0/16'] }, []);
    expect(rules).toContain('ip6tables -P OUTPUT DROP');
    expect(rules).toContain('iptables -P OUTPUT DROP');
    expect(rules).toContain('10.2.0.0/16 -j ACCEPT');
    expect(rules.indexOf('10.2.0.0/16')).toBeLessThan(rules.indexOf('10.0.0.0/8'));
    expect(rules.indexOf('10.0.0.0/8')).toBeLessThan(rules.indexOf('iptables -A OUTPUT -j ACCEPT'));
    expect(() => serviceRules({ spec: { clusterIP: 'None', ports: [{ port: 80 }] } })).toThrow();
  });
  it('runs offline Docker agents, file requests and ACP tools in one container', async () => {
    const run = recorder();
    const c = await startContainer(
      { preset },
      '/data/work',
      {},
      { API_KEY: 'privateKey', OTHER: 'notForwarded' },
      run
    );
    expect(run.mock.calls[0][1]).toContain('none');
    const agent = c.launch(c.adapter('codex', '/host/electron', ['host.js']));
    expect(agent.args.at(-1)).toBe('codex-acp');
    expect(agent.args.join(' ')).not.toContain('privateKey');
    expect(run.mock.calls[1][2]).toContain('privateKey');
    expect(run.mock.calls[1][2]).not.toContain('notForwarded');
    await c.fs.writeFile('/data/work/file', 'contents');
    expect(run.mock.calls[2][1][2]).toBe(agent.args[2]);
    expect(run.mock.calls[2][2]).toBe('contents');
    const host = new FakeAcpProcessHost();
    const manager = new AgentTerminalManager(host, createRecordingListener().listener);
    await manager.create('one', {
      command: { kind: 'shell-line', commandLine: 'pwd' },
      env: {},
      cwd: '/data/work',
      container: c,
    });
    expect(host.spawnTerminalFn.mock.calls[0][0].command).toMatchObject({
      command: 'docker',
      args: expect.arrayContaining([agent.args[2], 'pwd']),
    });
    await manager.killAll();
    await c.close();
    await c.close();
    expect(run.mock.calls.filter(([, args]) => args[0] === 'rm')).toHaveLength(1);
  });
  it('fails before starting the agent if the firewall fails', async () => {
    const run = recorder()
      .mockResolvedValueOnce('')
      .mockRejectedValueOnce(new Error('firewall unavailable'));
    await expect(
      startContainer({ preset: { ...preset, internet: true } }, '/work', {}, {}, run)
    ).rejects.toThrow('firewall unavailable');
    expect(run.mock.calls[2][1][0]).toBe('rm');
    expect(JSON.stringify(run.mock.calls)).not.toContain(preset.image);
  });
  it('pins context, limits the PVC mount, grants read access and removes resources', async () => {
    const run = recorder();
    const c = await startContainer(
      { preset: { ...preset, kubernetes: kube } },
      '/data/work',
      {},
      {},
      run
    );
    const created = run.mock.calls
      .filter(([, args]) => args.includes('create'))
      .map(([, , input]) => JSON.parse(input ?? ''));
    expect(created[1]).toMatchObject({
      kind: 'Role',
      metadata: { namespace: 'apps' },
      rules: [{ verbs: ['get', 'list', 'watch'], resources: ['deployments'] }],
    });
    expect(created[2].subjects[0].namespace).toBe('sessions');
    const pod = created[3].spec;
    expect(pod.containers[0].volumeMounts[0].subPath).toBe('work');
    expect(pod.containers[0].securityContext.capabilities).toEqual({ drop: ['ALL'] });
    expect(pod.initContainers[0].command[2]).toContain('10.96.0.1/32 -p tcp --dport 443');
    expect(pod.automountServiceAccountToken).toBe(true);
    expect(c.launch(['agent']).args.slice(0, 2)).toEqual(['--context', 'test-context']);
    await c.close();
    expect(run.mock.calls.every(([, args]) => args[1] === 'test-context')).toBe(true);
    expect(run.mock.calls.filter(([, args]) => args.includes('delete'))).toHaveLength(4);
  });
  it('does not mount an API token by default and requires explicit admin access', async () => {
    const run = recorder();
    const c = await startContainer(
      { preset: { ...preset, kubernetes: { ...kube, access: [], services: [] } } },
      '/data/work',
      {},
      {},
      run
    );
    expect(JSON.parse(run.mock.calls[1][2] ?? '').spec.automountServiceAccountToken).toBe(false);
    await c.close();
    expect(permissions({ ...kube, access: 'admin' }, 'example')[1]).toMatchObject({
      kind: 'ClusterRoleBinding',
      roleRef: { name: 'cluster-admin' },
    });
    await expect(
      startContainer({ preset: { ...preset, kubernetes: kube } }, '/data-other/work', {}, {}, run)
    ).rejects.toThrow('PVC');
  });
  it('rolls back partial Kubernetes provisioning', async () => {
    const run = recorder().mockResolvedValueOnce('').mockRejectedValueOnce(new Error('forbidden'));
    await expect(
      startContainer(
        { preset: { ...preset, kubernetes: { ...kube, services: [], access: [] } } },
        '/data/work',
        {},
        {},
        run
      )
    ).rejects.toThrow('forbidden');
    expect(run.mock.calls.at(-1)?.[1]).toContain('serviceaccount');
  });
  it.each([true, false])(
    'sends temporary AWS values over stdin only with limited mode %s',
    async (limited) => {
      const run = recorder();
      const aws = { profile: 'dev', template: limited ? template.name : undefined };
      const c = await startContainer(
        { preset: { ...preset, aws }, template: limited ? template : undefined },
        '/work',
        {},
        {},
        run
      );
      const args = run.mock.calls[1][1];
      if (limited)
        expect(args).toEqual(
          expect.arrayContaining([
            'exec',
            'dev',
            'assume-role',
            template.roleArn,
            JSON.stringify(template.policy),
          ])
        );
      else expect(args).toEqual(['export', '--format=json', 'dev']);
      expect(run.mock.calls[2][2]).toContain('AWS_SESSION_TOKEN=temporaryToken');
      expect(JSON.stringify(run.mock.calls.map(([, argv]) => argv))).not.toContain('secretValue');
      await c.close();
    }
  );
});
