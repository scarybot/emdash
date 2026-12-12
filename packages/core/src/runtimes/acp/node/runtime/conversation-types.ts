import type { AcpStartError, ConversationNotFoundError, SessionMcpServer } from '#runtimes/acp/api';
import type { AcpConnectionKey } from '#runtimes/acp/node/connection/source';
import type { SessionCell } from '#runtimes/acp/node/session/cell';
import type { ConversationHandle } from './conversation-handle';
import type { AcpStartInput } from './types';

export type ActivationStartError = AcpStartError | ConversationNotFoundError;

export interface ConnectionLeaseState {
  release: boolean;
}

export interface SessionRecord {
  conversation: ConversationHandle;
  epoch: number;
  input: AcpStartInput;
  resumeOutcome: 'loaded' | 'replaced-by-new' | null;
  clearedOptions?: Record<string, string | boolean>;
  processKey: string;
  processGeneration: number;
  containerKey?: AcpConnectionKey;
  connectionLeaseState: ConnectionLeaseState;
  cell: SessionCell;
  mcpServers: SessionMcpServer[];
  machineStateBinding: { dispose(): void };
  disposed: boolean;
}
