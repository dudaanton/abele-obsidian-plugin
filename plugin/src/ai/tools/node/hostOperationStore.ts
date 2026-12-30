import { z } from 'zod'
import type { ChatMessage } from '../../types'

export async function hostOperationId(chat: string, call: string): Promise<string> {
  const identity = new TextEncoder().encode(JSON.stringify([chat, call]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', identity))
  return 'host-' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const record = z.strictObject({
  id: z.uuid(),
  node: z.string(),
  operation: z.enum(['write', 'edit', 'run']),
})

interface HostOperationStorage {
  loadLocalStorage(key: string): unknown
}
const keyOf = (chat: string, call: string) => `abele.host-operation:${JSON.stringify([chat, call])}`

export function activeHostRuns(messages: readonly ChatMessage[]) {
  return messages.filter(
    (
      row
    ): row is ChatMessage & {
      toolCallId: string
      hostOperation: NonNullable<ChatMessage['hostOperation']>
    } =>
      row.role === 'tool-call' &&
      !!row.toolCallId &&
      row.hostOperation?.kind === 'run' &&
      !row.hostOperation.terminal
  )
}

export function findHostOperation(
  storage: HostOperationStorage,
  chat: string,
  call: string,
  node: string,
  operation: z.infer<typeof record>['operation']
) {
  const saved = storage.loadLocalStorage(keyOf(chat, call))
  if (saved == null) return undefined
  const previous = record.parse(saved)
  if (previous.node !== node || previous.operation !== operation)
    throw new Error('Node operation identity changed')
  return previous.id
}
