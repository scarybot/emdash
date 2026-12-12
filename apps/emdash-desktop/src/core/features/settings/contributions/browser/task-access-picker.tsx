import type {
  ContainerSettings,
  ContainerPreset,
} from '@emdash/core/primitives/session-containers/api';
import { Button, Select } from '@emdash/ui/react/primitives';
import { useEffect, useState } from 'react';
import { getTaskAccessSettings } from '@core/features/settings/api/browser/app-settings-client';
import type { TaskAccess } from '@core/primitives/tasks/api/task-config';
import { SessionContainers } from '../../browser/components/SessionContainers';

function describePreset(p: ContainerPreset) {
  const kube = p.kubernetes;
  const parts = [kube ? 'Kubernetes · ' + kube.context + ' / ' + kube.namespace : 'Docker'];
  if (p.internet) parts.push('Internet');
  if (p.cidrs.length) parts.push(p.cidrs.join(', '));
  if (kube?.services.length)
    parts.push(kube.services.map((s) => s.namespace + '/' + s.name).join(', '));
  if (kube?.access === 'admin') parts.push('Cluster admin');
  else if (kube?.access.length)
    parts.push(
      kube.access
        .map(
          (g) => g.namespace + ' (' + (g.verbs === 'read' ? 'read only' : g.verbs.join(', ')) + ')'
        )
        .join(', ')
    );
  if (parts.length === 1) parts.push('Offline');
  if (p.aws)
    parts.push('AWS ' + p.aws.profile + ' · ' + (p.aws.template ?? 'full temporary access'));
  return parts.join(' · ');
}

export function TaskAccessPicker({
  value,
  onChange,
}: {
  value?: TaskAccess;
  onChange: (value: TaskAccess | undefined) => void;
}) {
  const [settings, setSettings] = useState<ContainerSettings>();
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<TaskAccess>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let stale = false;
    async function load() {
      const config = await getTaskAccessSettings();
      if (stale) return;
      setSettings(config);
      onChange({ version: '1', preset: config.active });
    }
    void load().catch(() => {
      if (!stale) setFailed(true);
    });
    return () => {
      stale = true;
    };
  }, [attempt, onChange]);
  if (failed)
    return (
      <div role="alert" className="flex items-center justify-between text-sm">
        Could not load task access presets.
        <Button
          size="xs"
          onClick={() => {
            setFailed(false);
            retry((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (!settings)
    return (
      <span role="status" className="text-sm">
        Loading task access…
      </span>
    );
  const selected = (editing ?? value)?.preset;
  const preset = settings.presets.find((p) => p.name === selected);
  return (
    <section aria-label="Task access" className="grid gap-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto font-medium">Task access</span>
        {editing ? (
          <Button
            size="xs"
            variant="secondary"
            onClick={() => {
              onChange(editing);
              setEditing(undefined);
            }}
          >
            Cancel preset
          </Button>
        ) : (
          <>
            <Select.Root
              value={preset ? 'preset:' + preset.name : 'host'}
              onValueChange={(v) => {
                if (v !== null)
                  onChange({ version: '1', preset: v === 'host' ? null : v.slice(7) });
              }}
            >
              <Select.Trigger aria-label="Task access preset">
                <Select.Value>{preset?.name ?? 'Host'}</Select.Value>
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="host">Host</Select.Item>
                {settings.presets.map((p) => (
                  <Select.Item key={p.name} value={'preset:' + p.name}>
                    {p.name} · {p.kubernetes ? 'Kubernetes' : 'Docker'}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
            <Button
              variant="secondary"
              size="xs"
              onClick={() => {
                setEditing(value);
                onChange(undefined);
              }}
            >
              {preset ? 'Duplicate preset' : 'New preset'}
            </Button>
          </>
        )}
      </div>
      {editing ? (
        <SessionContainers
          taskEditor={{
            source: preset,
            saved: (config, name) => {
              setSettings(config);
              setEditing(undefined);
              onChange({ version: '1', preset: name });
            },
          }}
        />
      ) : (
        <p className="text-muted-foreground text-xs break-words">
          {preset
            ? describePreset(preset)
            : 'Agents run directly on this Mac or PC. Choose a preset to run them in containers.'}
        </p>
      )}
    </section>
  );
}
