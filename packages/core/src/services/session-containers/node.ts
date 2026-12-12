import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, posix } from 'node:path';
import { z } from 'zod';
import { quoteArg } from '#primitives/exec/api';
import type { McpServerRegistration } from '#primitives/mcp/api';
import {
  containerSettingsSchema,
  emptyContainerSettings,
  type ContainerSettings,
  type SessionPolicy,
  type SessionMcp,
} from '#primitives/session-containers/api';
import { selectSessionServers } from './mcp';
import { firewall, permissions, serviceRules } from './network';

export async function readContainerSettings(path: string): Promise<ContainerSettings> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyContainerSettings;
    throw error;
  }
  return containerSettingsSchema.parse(JSON.parse(raw));
}
export async function saveContainerSettings(path: string, value: ContainerSettings) {
  const temporary = path + '.' + randomUUID();
  await writeFile(temporary, JSON.stringify(containerSettingsSchema.parse(value)), {
    mode: 0o600,
    flag: 'wx',
  });
  await rename(temporary, path);
}
export async function activePolicy(
  path?: string,
  taskPreset?: string | null
): Promise<SessionPolicy | undefined> {
  if (taskPreset === null) return;
  if (!path) {
    if (taskPreset !== undefined) throw new Error('Task access presets require a local project.');
    return;
  }
  const { active, presets, templates } = await readContainerSettings(path);
  const selected = taskPreset === undefined ? active : taskPreset;
  if (selected === null) return;
  const preset = presets.find((item) => item.name === selected);
  if (!preset) throw new Error('Restore the missing task access preset: ' + selected);
  return { preset, template: templates.find((item) => item.name === preset.aws?.template) };
}

type Env = Record<string, string>;
type Run = (command: string, args: string[], input?: string) => Promise<string>;
export function commandRunner(env: Env): Run {
  return (command, args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        command,
        args,
        { env, cwd: homedir(), timeout: 120000, maxBuffer: 16 * 1024 * 1024 },
        (error, stdout) => {
          if (error) {
            const action = args.find((arg) =>
              ['run', 'exec', 'get', 'create', 'wait', 'delete', 'export', 'config', 'rm'].includes(
                arg
              )
            );
            reject(
              new Error(
                [command, action].filter(Boolean).join(' ') +
                  ' failed (' +
                  String(error.code ?? error.signal) +
                  ')'
              )
            );
          } else resolve(stdout);
        }
      );
      child.stdin?.on('error', () => reject(new Error(command + ' input failed')));
      child.stdin?.end(input);
    });
}
const credentials = z.object({
  AccessKeyId: z.string().min(1),
  SecretAccessKey: z.string().min(1),
  SessionToken: z.string().min(1),
});
async function awsEnvironment(
  { preset, template }: SessionPolicy,
  run: Run,
  name: string
): Promise<Env> {
  if (!preset.aws) return {};
  if (preset.aws.template && template?.name !== preset.aws.template)
    throw new Error('AWS template unavailable');
  const { profile } = preset.aws;
  const output = template
    ? await run('aws-vault', [
        'exec',
        profile,
        '--',
        'aws',
        'sts',
        'assume-role',
        '--role-arn',
        template.roleArn,
        '--role-session-name',
        name,
        '--policy',
        JSON.stringify(template.policy),
        '--duration-seconds',
        '3600',
        '--query',
        'Credentials',
        '--output',
        'json',
        '--no-cli-pager',
      ])
    : await run('aws-vault', ['export', '--format=json', profile]);
  try {
    const value = credentials.parse(JSON.parse(output));
    return {
      AWS_ACCESS_KEY_ID: value.AccessKeyId,
      AWS_SECRET_ACCESS_KEY: value.SecretAccessKey,
      AWS_SESSION_TOKEN: value.SessionToken,
    };
  } catch {
    throw new Error('aws-vault did not return temporary credentials');
  }
}

function workspace(cwd: string, root: string) {
  if (!posix.isAbsolute(cwd) || cwd === '/' || posix.resolve(cwd) !== cwd || /[,\n\r"]/.test(cwd))
    throw new Error('Invalid container workspace path');
  const subPath = posix.relative(root, cwd);
  if (subPath === '..' || subPath.startsWith('../'))
    throw new Error('Workspace is outside the PVC mapping');
  return subPath;
}

export async function startContainer(
  policy: SessionPolicy,
  cwd: string,
  host: Env,
  agent: Env,
  run = commandRunner(host)
) {
  if (process.platform === 'win32') throw new Error('Container sessions require macOS or Linux');
  const { preset } = policy;
  const kube = preset.kubernetes;
  const name = 'emdash-' + randomUUID();
  const subPath = workspace(cwd, kube?.workspaceRoot ?? '/');
  const cleanup: Array<() => Promise<string>> = [];
  let closing: Promise<void> | undefined;
  function close() {
    closing ??= (async () => {
      for (const remove of cleanup.reverse()) {
        try {
          await remove();
        } catch {
          console.warn('Container cleanup failed for ' + name);
        }
      }
    })();
    return closing;
  }
  const kubectl = kube ? ['--context', kube.context] : [];
  const namespace = kube ? ['--namespace', kube.namespace] : [];
  const command = kube ? 'kubectl' : 'docker';
  function exec(args: string[], tty = false) {
    const flags = tty ? ['-i', '-t'] : ['-i'];
    return {
      command,
      args: kube
        ? [...kubectl, ...namespace, 'exec', ...flags, name, '-c', 'agent', '--', ...args]
        : ['exec', ...flags, name, ...args],
      env: host,
      cwd: homedir(),
    };
  }
  function inside(args: string[], input?: string) {
    return run(command, exec(args).args, input);
  }
  const envFile = '/tmp/' + name + '.env';
  function launch(argv: string[], dir = cwd, tty = false) {
    return exec(
      ['/bin/sh', '-ec', 'cd "$1"; . "$2"; shift 2; exec "$@"', 'emdash', dir, envFile, ...argv],
      tty
    );
  }
  try {
    if (kube) {
      const create = async (resource: {
        kind: string;
        metadata: { name: string; namespace?: string };
      }) => {
        const target = resource.metadata;
        const ns = target.namespace ? ['--namespace', target.namespace] : [];
        await run('kubectl', [...kubectl, ...ns, 'create', '-f', '-'], JSON.stringify(resource));
        cleanup.push(() =>
          run('kubectl', [
            ...kubectl,
            ...ns,
            'delete',
            resource.kind.toLowerCase(),
            target.name,
            '--ignore-not-found',
            '--wait=false',
          ])
        );
      };
      const services = [...kube.services];
      const api = kube.access === 'admin' || kube.access.length > 0;
      if (api) services.push({ name: 'kubernetes', namespace: 'default' });
      const rules: string[] = [];
      for (const svc of services) {
        const json = await run('kubectl', [
          ...kubectl,
          '--namespace',
          svc.namespace,
          'get',
          'service',
          svc.name,
          '-o',
          'json',
        ]);
        rules.push(...serviceRules(JSON.parse(json)));
      }
      for (const resource of permissions(kube, name)) await create(resource);
      const restricted = { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } };
      const pod = {
        apiVersion: 'v1',
        kind: 'Pod',
        metadata: { name, namespace: kube.namespace },
        spec: {
          restartPolicy: 'Never',
          activeDeadlineSeconds: 86400,
          enableServiceLinks: false,
          serviceAccountName: name,
          automountServiceAccountToken: api,
          securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
          initContainers: [
            {
              name: 'egress',
              image: preset.firewallImage,
              command: ['/bin/sh', '-ec', firewall(preset, rules)],
              securityContext: {
                ...restricted,
                runAsUser: 0,
                capabilities: { drop: ['ALL'], add: ['NET_ADMIN'] },
              },
            },
          ],
          containers: [
            {
              name: 'agent',
              image: preset.image,
              command: ['sleep', '86400'],
              workingDir: cwd,
              securityContext: { ...restricted, runAsNonRoot: true, runAsUser: 1000 },
              volumeMounts: [{ name: 'workspace', mountPath: cwd, subPath }],
            },
          ],
          volumes: [{ name: 'workspace', persistentVolumeClaim: { claimName: kube.claim } }],
        },
      };
      await create(pod);
      await run('kubectl', [
        ...kubectl,
        ...namespace,
        'wait',
        '--for=condition=Ready',
        'pod/' + name,
        '--timeout=90s',
      ]);
    } else {
      const offline = !preset.internet && !preset.cidrs.length;
      const security = ['--cap-drop=ALL', '--security-opt=no-new-privileges'];
      const owner = name + '-net';
      if (!offline) {
        await run('docker', [
          'run',
          '--rm',
          '-d',
          '--name',
          owner,
          ...security,
          '--entrypoint',
          'sleep',
          preset.firewallImage,
          '86400',
        ]);
        cleanup.push(() => run('docker', ['rm', '-f', owner]));
        await run('docker', [
          'run',
          '--rm',
          '--network',
          'container:' + owner,
          ...security,
          '--cap-add=NET_ADMIN',
          '--user',
          '0',
          '--entrypoint',
          '/bin/sh',
          preset.firewallImage,
          '-ec',
          firewall(preset, []),
        ]);
      }
      await run('docker', [
        'run',
        '--rm',
        '-d',
        '--name',
        name,
        ...security,
        '--network',
        offline ? 'none' : 'container:' + owner,
        '--user',
        String(process.getuid?.() || 1000) + ':' + String(process.getgid?.() || 1000),
        '--mount',
        'type=bind,src=' + cwd + ',dst=' + cwd,
        '--workdir',
        cwd,
        '--entrypoint',
        'sleep',
        preset.image,
        '86400',
      ]);
      cleanup.push(() => run('docker', ['rm', '-f', name]));
    }
    const forwarded = Object.fromEntries(
      preset.forward.filter((key) => Object.hasOwn(agent, key)).map((key) => [key, agent[key]])
    );
    const values: Env = {
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      ...forwarded,
      HOME: '/tmp/emdash-home',
      ...(await awsEnvironment(policy, run, name)),
    };
    const exports = Object.entries(values)
      .map(([key, value]) => 'export ' + key + '=' + quoteArg(value, 'posix'))
      .join('\n');
    await inside(
      [
        '/bin/sh',
        '-ec',
        'umask 077; mkdir -p /tmp/emdash-home; set -C; cat > "$1"',
        'emdash',
        envFile,
      ],
      exports + '\n'
    );
    return {
      close,
      launch,
      selectMcp(selection: SessionMcp, provider: string, servers: McpServerRegistration[]) {
        return selectSessionServers(selection, preset, provider, servers, host);
      },
      adapter(provider: string, executable: string, args: string[]) {
        const configured = preset.adapters[provider];
        if (Array.isArray(configured)) return configured;
        if (executable === process.execPath)
          throw new Error('Set an in-image ACP adapter for ' + provider);
        return [basename(executable), ...args];
      },
      fs: {
        readFile: (path: string) => inside(['cat', '--', path]),
        mkdir: (path: string) => inside(['mkdir', '-p', '--', path]),
        writeFile: async (path: string, content: string) => {
          await inside(['/bin/sh', '-ec', 'umask 077; cat > "$1"', 'emdash', path], content);
        },
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type SessionContainer = Awaited<ReturnType<typeof startContainer>>;
