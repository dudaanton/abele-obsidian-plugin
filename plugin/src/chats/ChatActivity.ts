export type ActivityKind =
  | 'approval'
  | 'question'
  | 'offline'
  | 'error'
  | 'interrupted'
  | 'compacting'
  | 'tool'
  | 'thinking'
  | 'writing'
  | 'working'
  | 'queued'
  | 'listening'
  | 'finished'
  | 'idle'

export interface ChatActivity {
  kind: ActivityKind
  at?: number
  subject?: string
  excerpt?: string
  empty?: boolean
  queued: number
  parallelTools?: number
  unread: boolean
  completionId?: string
  completionAt?: number
}

const phases = [
  'offline',
  'approval',
  'question',
  'error',
  'interrupted',
  'compacting',
  'tool',
  'thinking',
  'writing',
  'working',
] as const

type ActivityInput = Partial<Record<(typeof phases)[number] | 'listening', boolean>> &
  Partial<Omit<ChatActivity, 'kind' | 'unread'>> & { seen?: string; identity?: string }

export function chatActivity(input: ActivityInput): ChatActivity {
  const { at, subject, excerpt, empty, queued = 0, parallelTools, completionId } = input
  const unread = !!completionId && completionId !== input.seen
  const kind =
    phases.find((phase) => input[phase]) ??
    (queued
      ? 'queued'
      : input.listening
        ? 'listening'
        : unread || (completionId && !excerpt)
          ? 'finished'
          : 'idle')
  return { kind, at, subject, excerpt, empty, queued, parallelTools, unread, completionId }
}

export function compactElapsed(at: number | undefined, now: number) {
  if (!at || !Number.isFinite(at) || !Number.isFinite(now)) return undefined
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes >= 1440) return { value: -Math.floor(minutes / 1440), unit: 'day' } as const
  if (minutes >= 60) return { value: -Math.floor(minutes / 60), unit: 'hour' } as const
  return { value: minutes ? -minutes : 0, unit: 'minute' } as const
}

/** The newest readable turn boundary determines whether a result is available. */
export function assistantCompletion(
  tailNewestFirst: readonly {
    id: string
    role: string
    content: string
    error?: string
    incompleteReply?: true
  }[]
) {
  const latest = tailNewestFirst.find(
    (message) =>
      (message.role === 'assistant' || message.role === 'user') && !!message.content.trim()
  )
  return latest?.role === 'assistant' && !latest.error && !latest.incompleteReply
    ? latest.id
    : undefined
}

export function pendingApproval<T extends { id: string }>(
  calls: readonly T[],
  messages: readonly { toolCallId?: string; toolStatus?: string }[]
): T | undefined {
  const head = calls[0]
  return head &&
    messages.some((message) => message.toolCallId === head.id && message.toolStatus === 'pending')
    ? head
    : undefined
}

export function terminalNodeActivity(state: string | undefined, outcome: string | undefined) {
  if (state !== 'needs-attention') return undefined
  if (outcome === 'interrupted') return 'interrupted'
  if (outcome === 'failed' || outcome === 'delivery_unknown') return 'error'
}

export function canAcknowledgeHistory(found?: { messageId: string }): boolean {
  return found === undefined
}
