import { z } from 'zod';

const label = z.string().trim().min(1).max(80);
const dns = z
  .string()
  .max(63)
  .regex(/^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/);
const image = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]*$/);
const grant = z.strictObject({
  namespace: dns,
  group: z.string().regex(/^[a-z0-9.-]*$/),
  resources: z.array(z.string().regex(/^[a-z0-9][-a-z0-9./]*$/)).min(1),
  verbs: z.union([
    z.literal('read'),
    z
      .array(
        z.enum(['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection'])
      )
      .min(1),
  ]),
});
const kube = z.strictObject({
  context: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[^\s-][^\r\n]*$/),
  namespace: dns,
  claim: dns,
  workspaceRoot: z.string().startsWith('/'),
  services: z.array(z.strictObject({ namespace: dns, name: dns })),
  access: z.union([z.literal('admin'), z.array(grant)]),
});
const variable = z
  .string()
  .regex(/^[A-Za-z_]\w*$/)
  .refine((name) => !name.startsWith('AWS_') && !name.startsWith('EMDASH_'));
const source = z.string().regex(/^MCP_\w+$/, 'Use an MCP_ variable name');
const serverName = z.string().min(1).max(256);
const profileSchema = z
  .strictObject({
    provider: label,
    server: serverName,
    name: label.refine(
      (name) => !['off', 'original'].includes(name.toLowerCase()),
      'Choose a different profile name'
    ),
    environment: z.record(variable, source).optional(),
    endpoint: source.optional(),
    headers: z.record(z.string().regex(/^[A-Za-z0-9_-]+$/), source).optional(),
  })
  .refine(
    (p) =>
      p.endpoint
        ? p.environment === undefined
        : p.environment !== undefined && p.headers === undefined,
    'Choose stdio environment bindings or an HTTP endpoint and optional headers'
  );
export const sessionMcpSchema = z.strictObject({
  preset: label,
  servers: z
    .array(z.strictObject({ server: serverName, profile: label.optional() }))
    .refine(
      (items) => new Set(items.map((i) => i.server)).size === items.length,
      'Select one profile for each MCP server'
    ),
});
export type SessionMcp = z.infer<typeof sessionMcpSchema>;
export type McpProfile = z.infer<typeof profileSchema>;
const preset = z.strictObject({
  mcpProfiles: z
    .array(profileSchema)
    .refine(
      (profiles) =>
        new Set(profiles.map((p) => JSON.stringify([p.provider, p.server, p.name]))).size ===
        profiles.length,
      'Duplicate MCP profile'
    )
    .optional(),
  name: label,
  image,
  firewallImage: image,
  internet: z.boolean(),
  cidrs: z.array(z.cidrv4()),
  kubernetes: kube.optional(),
  aws: z
    .strictObject({
      profile: z.string().regex(/^[\w][\w.@+-]*$/),
      template: label.optional(),
    })
    .optional(),
  forward: z.array(
    z
      .string()
      .regex(/^[A-Za-z_]\w*$/)
      .refine((name) => !name.startsWith('AWS_'))
  ),
  adapters: z.record(z.string(), z.array(z.string().min(1)).min(1)),
});
const template = z.strictObject({
  name: label,
  roleArn: z.string().regex(/^arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=,.@/-]+$/),
  policy: z
    .strictObject({
      Version: z.literal('2012-10-17'),
      Statement: z
        .array(
          z.strictObject({
            Effect: z.enum(['Allow', 'Deny']),
            Action: z.array(z.string().min(1)).min(1),
            Resource: z.array(z.string().min(1)).min(1),
          })
        )
        .min(1),
    })
    .refine(
      (value) => JSON.stringify(value).length <= 2048,
      'Session policy exceeds 2048 characters'
    ),
});
export const containerSettingsSchema = z
  .strictObject({
    active: label.nullable(),
    presets: z.array(preset),
    templates: z.array(template),
  })
  .superRefine(({ active, presets, templates }, ctx) => {
    const error = (message: string) => ctx.addIssue({ code: 'custom', message });
    for (const list of [presets, templates]) {
      if (new Set(list.map((item) => item.name)).size !== list.length)
        error('Names must be unique');
    }
    if (active !== null && !presets.some((item) => item.name === active))
      error('Select an existing preset');
    for (const item of presets) {
      for (const profile of item.mcpProfiles ?? []) {
        const sources = [
          profile.endpoint,
          ...Object.values(profile.environment ?? {}),
          ...Object.values(profile.headers ?? {}),
        ];
        if (sources.some((key) => key && item.forward.includes(key)))
          error('Remove MCP profile variables from forwarded variables in ' + item.name);
      }
      const name = item.aws?.template;
      if (name && !templates.some((entry) => entry.name === name))
        error('Missing AWS template for ' + item.name);
    }
  });
export type ContainerSettings = z.infer<typeof containerSettingsSchema>;
export type ContainerPreset = z.infer<typeof preset>;
export type AwsTemplate = z.infer<typeof template>;
export type SessionPolicy = { preset: ContainerPreset; template?: AwsTemplate };
export const emptyContainerSettings: ContainerSettings = {
  active: null,
  presets: [],
  templates: [],
};
