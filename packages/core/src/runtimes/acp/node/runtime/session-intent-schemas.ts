import { z } from 'zod';
import { sessionMcpSchema } from '#primitives/session-containers/api';
import {
  sessionConfigStateSchema,
  sessionMcpServerSchema,
  sessionUsageSchema,
} from '#runtimes/acp/api';

const retainedConfiguredSchema = z.object({
  options: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
});

const retainedPresentationSchema = z.object({
  configured: retainedConfiguredSchema,
  lastKnownCapabilities: sessionConfigStateSchema,
  lastKnownMcpServers: z.array(sessionMcpServerSchema),
  lastKnownUsage: sessionUsageSchema.nullable(),
  observedAt: z.number().int().nullable(),
});

export const persistedIntentV1Schema = z.object({
  version: z.literal('1'),
  conversationId: z.string(),
  containerPreset: z.string().trim().min(1).max(80).nullable().optional(),
  sessionMcp: sessionMcpSchema.optional(),
  providerId: z.string(),
  cwd: z.string(),
  sessionId: z.string().nullable(),
  unstarted: z.boolean().optional(),
  initialQueueConsumed: z.boolean().optional(),
  configured: retainedConfiguredSchema,
  presentation: retainedPresentationSchema,
});
