import { undecoratedMessage } from '../chatBindingProof'
import { COMPACT_MARKER } from '../log/chatRecords'
import { EMPTY_USAGE, type Message } from '../client/types'
import type { ChatMessage } from '../types'

/** Rebuild private text only for display rows the join is putting back on disk. */
export function recoverPagedTurns(
  messages: ChatMessage[],
  history: Message[],
  diskMessages: ChatMessage[],
  exact: Message[],
  compactedThrough?: string | null | false
): Message[] {
  const onDisk = new Set(diskMessages.map(({ id }) => id))
  const linked = new Set(history.map(({ chatMessageId }) => chatMessageId))
  const unlinked = new Set(history.filter((row) => !row.chatMessageId).map(({ role }) => role))
  const positions = new Map(messages.map(({ id }, index) => [id, index]))
  const dividerParents = new Set(
    messages.filter(({ role }) => role === 'system').map(({ parentId }) => parentId)
  )
  const exactTurns = new Map<string, Message[]>()
  let boundary =
    compactedThrough === undefined || compactedThrough === false
      ? -1
      : (positions.get(compactedThrough ?? '') ?? messages.length)
  for (const row of [...history, ...exact]) {
    if (row.role === 'system' && row.content.startsWith(COMPACT_MARKER)) {
      // When the boundary itself has no surviving anchor, guessing can revive compacted text.
      boundary = Math.max(boundary, positions.get(row.chatMessageId ?? '') ?? messages.length)
    }
  }
  for (const row of exact) {
    if (!row.chatMessageId || (row.role !== 'user' && row.role !== 'assistant')) continue
    const rows = exactTurns.get(row.chatMessageId) ?? []
    rows.push(row)
    exactTurns.set(row.chatMessageId, rows)
  }
  // An unloaded private prefix cannot tell a missing summary divider from other lost dividers.
  const guessAfter =
    compactedThrough === undefined
      ? Math.max(
          boundary,
          messages.findLastIndex((row) => row.role === 'system' && !onDisk.has(row.id))
        )
      : boundary
  const additions = new Map<number, Message[]>()
  for (const [index, bubble] of messages.entries()) {
    if (
      index <= boundary ||
      onDisk.has(bubble.id) ||
      linked.has(bubble.id) ||
      bubble.draft ||
      bubble.incompleteReply ||
      (bubble.role !== 'user' && bubble.role !== 'assistant') ||
      unlinked.has(bubble.role)
    )
      continue
    const recorded = exactTurns.get(bubble.id)
    if (recorded) {
      const finished = recorded.filter(
        (row) =>
          row.role === 'user' ||
          (row.role === 'assistant' &&
            row.stopReason === 'stop' &&
            Array.isArray(row.content) &&
            row.content.every((part) => part.type !== 'toolCall'))
      )
      if (finished.length) additions.set(index, finished)
      continue
    }
    if (index <= guessAfter || (bubble.role === 'assistant' && dividerParents.has(bubble.id)))
      continue
    const { content, timestamp } = undecoratedMessage(bubble)
    if (!content.trim()) continue
    const link = { chatMessageId: bubble.id, timestamp }
    additions.set(index, [
      bubble.role === 'user'
        ? { ...link, role: 'user', content }
        : {
            ...link,
            role: 'assistant',
            content: [{ type: 'text', text: content }],
            model: 'unknown',
            usage: EMPTY_USAGE,
            stopReason: 'stop',
          },
    ])
  }
  if (!additions.size) return history

  const ordered = [...additions]
  let index = 0
  const recovered: Message[] = []
  for (const row of history) {
    const position = row.role === 'toolResult' ? undefined : positions.get(row.chatMessageId ?? '')
    while (position !== undefined && index < ordered.length && ordered[index][0] < position)
      recovered.push(...ordered[index++][1])
    recovered.push(row)
  }
  for (; index < ordered.length; index++) recovered.push(...ordered[index][1])
  return recovered
}
