import {
  containerSettingsSchema,
  type ContainerPreset,
  type ContainerSettings,
} from '@emdash/core/primitives/session-containers/api';
import { Button, Input, Select, Switch, Textarea } from '@emdash/ui/react/primitives';
import { useEffect, useState } from 'react';
import { getAppSettingsClient } from '@core/services/settings/api/client';
import {
  McpProfileError,
  profileDraft,
  parseProfile,
  SessionMcpProfiles,
} from './SessionMcpProfiles';

const json = (value: unknown) => JSON.stringify(value, null, 2);
const words = (value: string) => value.split(/[\s,]+/).filter(Boolean);
const defaultPreset: ContainerPreset = {
  name: 'Offline',
  image: 'emdash-agent:local',
  firewallImage: 'emdash-firewall:local',
  internet: false,
  cidrs: [],
  forward: [],
  adapters: { codex: ['codex-acp'], claude: ['claude-agent-acp'] },
};
function draft(p: ContainerPreset) {
  const kube = p.kubernetes;
  return {
    name: p.name,
    image: p.image,
    firewallImage: p.firewallImage,
    internet: p.internet,
    cidrs: p.cidrs.join(', '),
    forward: p.forward.join(', '),
    adapters: json(p.adapters),
    mcpProfiles: (p.mcpProfiles ?? []).map(profileDraft),
    profile: p.aws?.profile ?? '',
    template: p.aws?.template ?? '',
    pod: !!kube,
    context: kube?.context ?? '',
    namespace: kube?.namespace ?? 'default',
    claim: kube?.claim ?? '',
    workspaceRoot: kube?.workspaceRoot ?? '',
    services: kube?.services.map((s) => s.namespace + '/' + s.name).join(', ') ?? '',
    access: json(kube?.access === 'admin' ? [] : (kube?.access ?? [])),
    admin: kube?.access === 'admin',
  };
}
type Draft = ReturnType<typeof draft>;
function parseDraft(p: Draft) {
  return {
    name: p.name,
    image: p.image,
    firewallImage: p.firewallImage,
    internet: p.internet,
    cidrs: words(p.cidrs),
    forward: words(p.forward),
    adapters: JSON.parse(p.adapters),
    mcpProfiles: p.mcpProfiles.map(parseProfile),
    aws: p.profile ? { profile: p.profile, template: p.template || undefined } : undefined,
    kubernetes: p.pod
      ? {
          context: p.context,
          namespace: p.namespace,
          claim: p.claim,
          workspaceRoot: p.workspaceRoot,
          services: words(p.services).map((item) => {
            const [namespace, ...name] = item.split('/');
            return { namespace, name: name.join('/') };
          }),
          access: p.admin ? 'admin' : JSON.parse(p.access),
        }
      : undefined,
  };
}
function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: string[];
  change: (v: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <Select.Root
        value={value}
        onValueChange={(next) => {
          if (next !== null) change(next);
        }}
      >
        <Select.Trigger aria-label={label}>
          <Select.Value>{value || 'Choose'}</Select.Value>
        </Select.Trigger>
        <Select.Content>
          {options.map((option) => (
            <Select.Item value={option} key={option}>
              {option}
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
    </div>
  );
}
type TaskEditor = {
  source: ContainerPreset | undefined;
  saved: (config: ContainerSettings, name: string) => void;
};
export function SessionContainers({ taskEditor }: { taskEditor?: TaskEditor } = {}) {
  const [source] = useState(taskEditor?.source);
  const [saved, setSaved] = useState<ContainerPreset[]>([]);
  const [presets, setPresets] = useState<Draft[]>([]);
  const [index, setIndex] = useState(0);
  const [active, setActive] = useState(-1);
  const [templates, setTemplates] = useState('[]');
  const [contexts, setContexts] = useState<string[]>([]);
  const [status, setStatus] = useState('Loading settings…');
  const [saving, setSaving] = useState(false);
  const forTask = !!taskEditor;
  useEffect(() => {
    function load(value: ContainerSettings) {
      setSaved(value.presets);
      const selected = value.presets.findIndex((p) => p.name === value.active);
      if (forTask) {
        const copy = source ?? defaultPreset;
        setPresets([
          draft({
            ...copy,
            name: source
              ? copy.name + ' copy'
              : value.presets.length
                ? 'Preset ' + (value.presets.length + 1)
                : copy.name,
          }),
        ]);
      } else setPresets((value.presets.length ? value.presets : [defaultPreset]).map(draft));
      setActive(forTask ? -1 : selected);
      setIndex(forTask ? 0 : Math.max(0, selected));
      setTemplates(json(value.templates));
      setStatus('');
    }

    void getAppSettingsClient()
      .then((c) => c.getContainers())
      .then(load)
      .catch(() => setStatus('Could not load session container settings.'));
  }, [forTask, source]);
  const p = presets[index];
  if (!p) return <p role="status">{status}</p>;
  const edit = (patch: Partial<Draft>) => {
    setPresets(presets.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setStatus('');
  };
  function field(key: Exclude<keyof Draft, 'mcpProfiles'>, label: string, multi = false) {
    const props = {
      value: String(p[key]),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        edit({ [key]: e.target.value }),
    };
    return (
      <label className="grid gap-1">
        {label}
        {multi ? (
          <Textarea {...props} className="font-mono text-xs" rows={5} />
        ) : (
          <Input {...props} />
        )}
      </label>
    );
  }
  function toggle(key: 'internet' | 'pod' | 'admin', label: string) {
    return (
      <div className="flex items-center justify-between gap-2">
        {label}
        <Switch
          aria-label={label}
          checked={p[key]}
          onCheckedChange={(value) => edit({ [key]: value })}
        />
      </div>
    );
  }
  async function save() {
    setSaving(true);
    try {
      const client = await getAppSettingsClient();
      const previous = taskEditor ? await client.getContainers() : undefined;
      const result = containerSettingsSchema.safeParse(
        previous
          ? {
              ...previous,
              presets: [...previous.presets, parseDraft(p)],
            }
          : {
              active: presets[active]?.name ?? null,
              presets: presets.map(parseDraft),
              templates: JSON.parse(templates),
            }
      );
      if (!result.success) {
        const issue = result.error.issues[0];
        setStatus(issue.path.join('.') + ' ' + issue.message);
        return;
      }
      await client.saveContainers(result.data);
      if (taskEditor) {
        taskEditor.saved(result.data, p.name.trim());
        return;
      }
      setSaved(result.data.presets);
      setStatus('Saved. Default for new tasks is ' + (result.data.active ?? 'the host') + '.');
    } catch (error) {
      setStatus(
        error instanceof McpProfileError
          ? error.message
          : error instanceof SyntaxError
            ? 'Check the JSON in adapters, API grants and AWS templates.'
            : 'Could not save container settings.'
      );
    } finally {
      setSaving(false);
    }
  }
  async function refresh() {
    try {
      const names = await (await getAppSettingsClient()).kubeContexts();
      setContexts(names);
      setStatus(names.length ? '' : 'No kubeconfig contexts found.');
    } catch {
      setStatus('Could not list contexts. Check kubectl and your kubeconfig.');
    }
  }
  function addRead() {
    try {
      const rules = JSON.parse(p.access);
      if (!Array.isArray(rules)) throw new Error();
      edit({
        access: json([
          ...rules,
          { namespace: p.namespace, group: '', resources: ['pods'], verbs: 'read' },
        ]),
      });
    } catch {
      setStatus('Enter API grants as a JSON array.');
    }
  }
  const names = presets.map((item, i) => i + 1 + ' · ' + item.name);
  const current = taskEditor ? p : presets[active];
  function templateNames(): string[] {
    try {
      const values: unknown = JSON.parse(templates);
      if (Array.isArray(values))
        return values.flatMap((item) => (typeof item?.name === 'string' ? [item.name] : []));
    } catch {
      return [];
    }
    return [];
  }
  const templateOptions = templateNames();
  const passthrough = 'Full temporary credentials';

  return (
    <fieldset disabled={saving} className="grid gap-4 p-4 text-sm">
      {!taskEditor && (
        <>
          <p className="text-muted-foreground">
            Choose a default for new tasks. Each local task can choose a different preset. Editing a
            saved preset affects future launches in all tasks that use it. Disable tmux for
            container agents.
          </p>
          <Choice
            label="Default for new tasks"
            value={names[active] ?? 'Host'}
            options={['Host', ...names]}
            change={(name) => {
              const i = names.indexOf(name);
              setActive(i);
              if (i >= 0) setIndex(i);
              setStatus('');
            }}
          />
        </>
      )}
      <details open={!!taskEditor || active >= 0 || undefined}>
        <summary className="cursor-pointer font-medium">
          {taskEditor ? 'New task preset' : 'Manage presets'}
        </summary>
        <div className="mt-4 grid gap-3">
          {!taskEditor && (
            <>
              <Choice
                label="Editing"
                value={names[index]}
                options={names}
                change={(name) => setIndex(names.indexOf(name))}
              />
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setPresets([
                      ...presets,
                      draft({ ...defaultPreset, name: 'Preset ' + (presets.length + 1) }),
                    ]);
                    setIndex(presets.length);
                    setStatus('');
                  }}
                >
                  New preset
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={index === active}
                  onClick={() => {
                    setPresets(
                      presets.length === 1
                        ? [draft(defaultPreset)]
                        : presets.filter((_, i) => i !== index)
                    );
                    setIndex(0);
                    if (active > index) setActive(active - 1);
                    setStatus('');
                  }}
                >
                  {presets.length === 1 ? 'Reset preset' : 'Remove preset'}
                </Button>
              </div>
            </>
          )}
          {field('name', 'Preset name')}
          {field('image', 'Agent image')}
          {toggle('pod', 'Launch a Kubernetes pod')}
          {p.pod && (
            <>
              <Button variant="secondary" onClick={() => void refresh()}>
                Load kubeconfig contexts
              </Button>
              {contexts.length ? (
                <Choice
                  label="Context"
                  value={p.context}
                  options={contexts}
                  change={(context) => edit({ context })}
                />
              ) : (
                field('context', 'Kubeconfig context')
              )}
              {field('namespace', 'Pod namespace')}
              {field('claim', 'Persistent volume claim')}
              {field('workspaceRoot', 'Local directory mapped to the volume root')}
              {field('services', 'Allowed services (namespace/name, comma-separated)')}
              {toggle('admin', 'Grant cluster-admin')}
              {!p.admin && (
                <>
                  {field('access', 'Namespaced API grants (JSON)', true)}
                  <Button variant="secondary" onClick={addRead}>
                    Add read-only pods grant
                  </Button>
                </>
              )}
            </>
          )}
          {toggle('internet', 'Allow public IPv4 internet')}
          {field('cidrs', 'Additional IPv4 CIDRs (comma-separated)')}
          <p className="text-muted-foreground">
            Network access also permits DNS to configured resolvers. The firewall image runs with
            NET_ADMIN. Use a trusted image.
          </p>
          {field('firewallImage', 'Firewall image')}
          {field('forward', 'Forward agent environment variables by name')}
          {field('profile', 'aws-vault profile (optional)')}
          {p.profile && (
            <Choice
              label="AWS permissions"
              value={p.template ? 'Template · ' + p.template : passthrough}
              options={[passthrough, ...templateOptions.map((name) => 'Template · ' + name)]}
              change={(v) =>
                edit({ template: v === passthrough ? '' : v.slice('Template · '.length) })
              }
            />
          )}
          <SessionMcpProfiles
            key={index}
            saved={saved.filter((item) => item.name !== p.name)}
            profiles={p.mcpProfiles}
            onChange={(mcpProfiles) => edit({ mcpProfiles })}
          />
          <details>
            <summary className="cursor-pointer">ACP commands</summary>
            {field('adapters', 'In-image commands by provider (JSON)', true)}
          </details>
        </div>
      </details>
      {!taskEditor && (
        <details>
          <summary className="cursor-pointer font-medium">AWS session templates</summary>
          <label className="mt-3 grid gap-1">
            Named role and session policy templates (JSON)
            <Textarea
              rows={9}
              className="font-mono text-xs"
              value={templates}
              onChange={(e) => {
                setTemplates(e.target.value);
                setStatus('');
              }}
            />
          </label>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => {
              try {
                const list = JSON.parse(templates);
                if (!Array.isArray(list)) throw new Error();
                setTemplates(
                  json([
                    ...list,
                    {
                      name: 'List buckets',
                      roleArn: 'arn:aws:iam::123456789012:role/Agent',
                      policy: {
                        Version: '2012-10-17',
                        Statement: [
                          { Effect: 'Allow', Action: ['s3:ListAllMyBuckets'], Resource: ['*'] },
                        ],
                      },
                    },
                  ])
                );
                setStatus('Replace the example role ARN before use.');
              } catch {
                setStatus('Enter AWS templates as a JSON array.');
              }
            }}
          >
            Add sample template
          </Button>
        </details>
      )}
      {current?.pod && current.admin && (
        <p role="alert">This preset grants cluster-admin in {current.context}.</p>
      )}
      {current?.profile && !current.template && (
        <p role="alert">Agents will receive the full temporary permissions of {current.profile}.</p>
      )}
      <div className="flex items-center gap-3">
        <Button onClick={() => void save()}>
          {taskEditor ? 'Save and use for task' : 'Save container settings'}
        </Button>
        <span role="status">{status}</span>
      </div>
    </fieldset>
  );
}
