import { z } from 'zod';
import type { ContainerPreset } from '#primitives/session-containers/api';

type Kube = NonNullable<ContainerPreset['kubernetes']>;
const serviceSchema = z.object({
  spec: z.object({
    clusterIP: z.ipv4(),
    ports: z
      .array(
        z.object({
          port: z.number().int().min(1).max(65535),
          protocol: z.enum(['TCP', 'UDP']).default('TCP'),
        })
      )
      .min(1),
  }),
});
export function serviceRules(service: unknown) {
  const { clusterIP, ports } = serviceSchema.parse(service).spec;
  return ports.map(
    ({ port, protocol }) =>
      '-d ' + clusterIP + '/32 -p ' + protocol.toLowerCase() + ' --dport ' + port + ' -j ACCEPT'
  );
}

const privateNetworks = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
];
export function firewall(preset: ContainerPreset, services: string[]) {
  const lines = [
    'set -eu',
    'ip6tables -P OUTPUT DROP',
    'ip6tables -A OUTPUT -o lo -j ACCEPT',
    'iptables -P OUTPUT DROP',
    'iptables -A OUTPUT -o lo -j ACCEPT',
    'iptables -A OUTPUT -d 169.254.169.254/32 -j DROP',
    ...services.map((rule) => 'iptables -A OUTPUT ' + rule),
    ...preset.cidrs.map((cidr) => 'iptables -A OUTPUT -d ' + z.cidrv4().parse(cidr) + ' -j ACCEPT'),
  ];
  if (preset.internet || services.length || preset.cidrs.length) {
    lines.push(`for ip in $(awk '$1 == "nameserver" && $2 ~ /^[0-9.]+$/ {print $2}' /etc/resolv.conf); do
     for proto in udp tcp; do iptables -A OUTPUT -d "$ip" -p "$proto" --dport 53 -j ACCEPT; done
   done`);
  }
  if (preset.internet) {
    lines.push(
      ...privateNetworks.map((cidr) => 'iptables -A OUTPUT -d ' + cidr + ' -j DROP'),
      'iptables -A OUTPUT -j ACCEPT'
    );
  }
  return lines.join('\n');
}

export function permissions(kube: Kube, name: string) {
  const apiVersion = 'rbac.authorization.k8s.io/v1';
  const subjects = [{ kind: 'ServiceAccount', name, namespace: kube.namespace }];
  const account = {
    apiVersion: 'v1',
    kind: 'ServiceAccount',
    metadata: { name, namespace: kube.namespace },
    automountServiceAccountToken: false,
  };
  if (kube.access === 'admin') {
    return [
      account,
      {
        apiVersion,
        kind: 'ClusterRoleBinding',
        metadata: { name },
        subjects,
        roleRef: {
          apiGroup: 'rbac.authorization.k8s.io',
          kind: 'ClusterRole',
          name: 'cluster-admin',
        },
      },
    ];
  }
  const grants = kube.access.flatMap(({ namespace, group, resources, verbs }, i) => {
    const metadata = { namespace, name: name + '-' + i };
    return [
      {
        apiVersion,
        kind: 'Role',
        metadata,
        rules: [
          {
            apiGroups: [group],
            resources,
            verbs: verbs === 'read' ? ['get', 'list', 'watch'] : verbs,
          },
        ],
      },
      {
        apiVersion,
        kind: 'RoleBinding',
        metadata,
        subjects,
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: metadata.name },
      },
    ];
  });
  return [account, ...grants];
}
