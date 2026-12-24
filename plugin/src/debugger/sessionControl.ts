import type { DebuggerObservationState } from '@abele/node-client'
import type {
  DebuggerHistoryResultSchema,
  DebuggerReceiptSchema,
  DebuggerSnapshot,
} from '@abele/node-protocol'
import type { DebugSession } from '@/components/debugger/types'
import { t } from '@/i18n'

export type DebuggerReceipt = ReturnType<typeof DebuggerReceiptSchema.parse>
export type HistoryEntry = ReturnType<typeof DebuggerHistoryResultSchema.parse>['entries'][number]

/** What the person acted on: the state shown at the click, checked again once its turn comes. */
export type Invocation = {
  snapshot: DebuggerSnapshot
  generation: number
  frameHandles: string[]
  frame: number
  grantId?: string
}

/** What the parts of the controller work through. The controller alone holds the observed session
 * and its fences; a part keeps only the state of its own subject. */
export interface SessionControl {
  session: DebugSession
  error: string
  readonly snapshot: DebuggerSnapshot | null
  /** A live, fresh observation that nobody asked to end. */
  readonly current: boolean
  /** Moves on when the target is replaced or lost; an answer read under an older one is dropped. */
  readonly serial: number
  /** The node's names for the frames shown, in their order. */
  frameHandles: string[]
  /** Paths of the session's files by the node's source id. */
  readonly sources: Map<string, string>
  notify(): void
  path(sourceId: string): string | undefined
  invocation(): Invocation
  matches(invocation: Invocation): boolean
  precondition(invocation?: Invocation): Record<string, unknown>
  /** The owner's own move, in its turn and with the agents' waiting requests retired first. */
  human<T>(work: (invocation: Invocation) => Promise<T>): Promise<T | undefined>
  rpc(method: string, params: unknown): Promise<unknown>
  ownerCommand(method: string, params: Record<string, unknown>): Promise<DebuggerReceipt>
  refreshApprovals(): Promise<unknown>
  refreshHistory(): Promise<void>
  observe(observation: DebuggerObservationState): void
  disconnected(): void
}

/** What a refused or uncertain command says in the panel: words for the codes a person can act
 * on, the code itself for the rest. */
export function receiptMessage(code: string): string {
  if (code === 'build_identity_unverified') return t('streamC.991cd1e53c5b4624')
  return code
}
