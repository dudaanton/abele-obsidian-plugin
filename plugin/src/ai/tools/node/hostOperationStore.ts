import type { ChatMessage } from '../../types'

export async function hostOperationId(chat: string, call: string): Promise<string> {
  const identity = new TextEncoder().encode(JSON.stringify([chat, call]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', identity))
  return 'host-' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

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
  rows: readonly ChatMessage[],
  call: string,
  node: string,
  kind: NonNullable<ChatMessage['hostOperation']>['kind']
) {
  const operation = rows.find(
    (row) => row.role === 'tool-call' && row.toolCallId === call
  )?.hostOperation
  if (!operation) return undefined
  if (operation.node !== node || operation.kind !== kind)
    throw new Error('Node operation identity changed')
  return operation.id
}
