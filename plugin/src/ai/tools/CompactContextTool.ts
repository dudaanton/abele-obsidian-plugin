import type { AgentTool, Message } from '../client'
import { COMPACT_MARKER } from '../log/chatRecords'

export const COMPACT_CONTEXT = 'compact_context'
export const COMPACTION_ACCEPTED =
  'Compaction requested. It will run after this tool batch. Continue working afterward.'

export function validateKeep(value: unknown): string {
  if (typeof value !== 'string' || /[\p{Cc}\u2028\u2029]/u.test(value))
    throw new Error('Provide one nonempty keep line of at most 1,000 characters.')
  const keep = value.trim()
  if (!keep || keep.length > 1000)
    throw new Error('Provide one nonempty keep line of at most 1,000 characters.')
  return keep
}

export function createCompactContextTool(history?: () => Message[]): AgentTool {
  return {
    name: COMPACT_CONTEXT,
    label: 'Compact context',
    description: 'Request compaction after the current tool batch. Continue the task afterward.',
    parameters: {
      type: 'object',
      properties: { keep: { type: 'string', maxLength: 1000 } },
      required: ['keep'],
      additionalProperties: false,
    },
    execute: async (_id, params) => {
      validateKeep(params.keep)
      const duplicate = history && pendingCompaction(history())
      return {
        content: [
          {
            type: 'text',
            text: duplicate
              ? 'Compaction is already requested for this batch.'
              : COMPACTION_ACCEPTED,
          },
        ],
      }
    },
  }
}

export function pendingCompaction(messages: Message[]): { id: string; keep: string } | undefined {
  const last = messages.findLastIndex(
    (message) => message.role === 'assistant' && message.model !== ''
  )
  const assistant = messages[last]
  if (assistant?.role !== 'assistant' || !Array.isArray(assistant.content)) return
  if (
    messages.some(
      (message) =>
        message.role === 'system' &&
        message.content.startsWith(COMPACT_MARKER) &&
        assistant.chatMessageId !== undefined &&
        message.chatMessageId === assistant.chatMessageId
    )
  )
    return
  const tail = messages.slice(last + 1)
  for (const call of assistant.content) {
    if (call?.type !== 'toolCall' || call.name !== COMPACT_CONTEXT) continue
    if (
      tail.some(
        (message) => message.role === 'system' && message.compactionOutcome?.callId === call.id
      )
    )
      return
    const accepted = tail.some(
      (message) =>
        message.role === 'toolResult' &&
        message.toolCallId === call.id &&
        !message.isError &&
        message.content?.[0]?.text === COMPACTION_ACCEPTED
    )
    if (accepted && typeof call.arguments?.keep === 'string')
      return { id: call.id, keep: call.arguments.keep.trim() }
  }
}
