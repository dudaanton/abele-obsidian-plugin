import type { ChatMessage } from './types'
import type { Message } from './client'
import { EMPTY_USAGE } from './client/types'

/**
 * Walk parentId chain from leaf to root, return ordered root-first path.
 * Falls back to flat array order for old chats without parentId links.
 */
export function getPathToLeaf(messages: ChatMessage[], leafId: string): ChatMessage[] {
  // An ordinary unbranched conversation is already in path order. Avoid allocating an
  // entire lookup and walking the same chain backwards just to return that order again.
  if (messages.at(-1)?.id === leafId && !messages[0]?.parentId) {
    let linear = true
    for (let index = 1; index < messages.length; index++) {
      if (messages[index].parentId !== messages[index - 1].id) {
        linear = false
        break
      }
    }
    if (linear) return messages.slice()
  }
  const map = new Map<string, ChatMessage>()
  for (const message of messages) map.set(message.id, message)
  const path: ChatMessage[] = []
  let current = map.get(leafId)

  while (current) {
    path.push(current)
    current = current.parentId ? map.get(current.parentId) : undefined
  }

  return path.reverse()
}

/** Keep a containing branch; otherwise use a stable oldest descendant, never a quote match. */
export function selectionReturnLeaf(
  messages: ChatMessage[],
  messageId: string,
  activePath: readonly string[]
): string | undefined {
  if (!messages.some((message) => message.id === messageId)) return undefined
  if (activePath.includes(messageId)) return activePath.at(-1)
  const byId = new Map(messages.map((message) => [message.id, message]))
  const contains = (leaf: ChatMessage) => {
    const seen = new Set<string>()
    let current: ChatMessage | undefined = leaf
    while (current && !seen.has(current.id)) {
      if (current.id === messageId) return true
      seen.add(current.id)
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    return false
  }
  const parents = new Set(messages.map((message) => message.parentId))
  return messages
    .filter((message) => !parents.has(message.id) && contains(message))
    .sort((a, b) => a.timestamp - b.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]?.id
}

/**
 * Find all messages that share the same parentId as the given message (including itself).
 * Sorted by timestamp to keep stable ordering.
 */
export function getSiblings(messages: ChatMessage[], messageId: string): ChatMessage[] {
  const map = new Map(messages.map((m) => [m.id, m]))
  const target = map.get(messageId)
  if (!target) return []

  const parentId = target.parentId
  return messages.filter((m) => m.parentId === parentId).sort((a, b) => a.timestamp - b.timestamp)
}

/**
 * Get direct children of a message, sorted by timestamp.
 */
export function getChildren(messages: ChatMessage[], parentId: string): ChatMessage[] {
  return messages.filter((m) => m.parentId === parentId).sort((a, b) => a.timestamp - b.timestamp)
}

/**
 * From a starting message, follow the first (oldest) child at each level to find the deepest leaf.
 */
export function findDeepestLeaf(messages: ChatMessage[], startId: string): ChatMessage {
  const childrenMap = new Map<string | undefined, ChatMessage[]>()
  for (const m of messages) {
    const pid = m.parentId
    if (!childrenMap.has(pid)) childrenMap.set(pid, [])
    childrenMap.get(pid).push(m)
  }
  // Sort children by timestamp
  for (const children of childrenMap.values()) {
    children.sort((a, b) => a.timestamp - b.timestamp)
  }

  let currentId = startId
  const map = new Map(messages.map((m) => [m.id, m]))

  while (true) {
    const children = childrenMap.get(currentId)
    if (!children?.length) break
    currentId = children[0].id
  }

  return map.get(currentId) || map.get(startId)
}

/**
 * Find the default leaf of the whole tree (last message in a flat chat, or deepest first-child path from root).
 */
export function findDefaultLeaf(messages: ChatMessage[]): ChatMessage | undefined {
  if (messages.length === 0) return undefined

  // Old flat chat — no parentId links
  if (!messages.some((m) => m.parentId)) {
    return messages[messages.length - 1]
  }

  // Find root(s) — messages with no parentId
  const roots = messages.filter((m) => !m.parentId).sort((a, b) => a.timestamp - b.timestamp)
  if (roots.length === 0) return messages[messages.length - 1]

  return findDeepestLeaf(messages, roots[0].id)
}

/**
 * Given a ChatMessage path, collect the corresponding internal messages in order.
 * Falls back to returning all internal messages for old chats without chatMessageId.
 */
export function getInternalMessagesForPath(path: ChatMessage[], allInternal: Message[]): Message[] {
  const ids = new Set(path.map((m) => m.id))
  const selected = (m: Message) => !m.chatMessageId || ids.has(m.chatMessageId)
  // Legacy logs may still have plain-string assistant content.
  const toolIds = (m: Message) =>
    m.role === 'assistant' && Array.isArray(m.content)
      ? m.content.flatMap((b) => (b.type === 'toolCall' ? [b.id] : []))
      : []
  // Old/partially linked results inherit their call's branch, not the global fallback.
  // Scope by the preceding assistant rather than a global set: call ids may be reused.
  let calls = new Set<string>()
  let keepCalls = true
  const filtered = allInternal.filter((m) => {
    if (m.role === 'assistant') {
      calls = new Set(toolIds(m))
      keepCalls = selected(m)
    }
    if (m.role === 'toolResult' && calls.has(m.toolCallId) && !keepCalls) return false
    return selected(m)
  })
  const toolOwners = new Map(
    path.filter((m) => m.role === 'tool-call').map((m) => [m.id, m.toolCallId])
  )
  const ordered: Message[] = []
  let injected: Message[] = []
  calls = new Set()
  for (const m of filtered) {
    const owner = m.chatMessageId ? toolOwners.get(m.chatMessageId) : undefined
    if ((m.role === 'user' || m.role === 'system') && owner && calls.has(owner)) {
      injected.push(m)
      continue
    }
    if (m.role !== 'toolResult') {
      ordered.push(...injected)
      injected = []
      calls = new Set(toolIds(m))
    }
    ordered.push(m)
  }
  ordered.push(...injected)
  return ordered
}

/** A surviving display turn can supply text when its private row was lost. */
export function restoreMissingTurnText(path: ChatMessage[], history: Message[]): Message[] {
  const positions = new Map<string, number>()
  let unlinkedTurns = false
  for (const [index, row] of history.entries()) {
    if (row.chatMessageId) {
      const key = `${row.role}:${row.chatMessageId}`
      if (!positions.has(key)) positions.set(key, index)
    } else if (row.role === 'user' || row.role === 'assistant') unlinkedTurns = true
  }
  // Old logs can already have the text without any links to the display bubbles.
  if (!positions.size && unlinkedTurns) return history

  const missing: { before: number; row: Message }[] = []
  let before = history.length
  for (let index = path.length - 1; index >= 0; index--) {
    const bubble = path[index]
    if (bubble.role === 'tool-call') continue
    const position = positions.get(`${bubble.role}:${bubble.id}`)
    if (position !== undefined) {
      before = position
      continue
    }
    if (!bubble.content.trim() || bubble.draft) continue
    const link = { timestamp: bubble.timestamp, chatMessageId: bubble.id }
    if (bubble.role === 'user')
      missing.push({ before, row: { ...link, role: 'user', content: bubble.content } })
    else if (bubble.role === 'assistant')
      missing.push({
        before,
        row: {
          ...link,
          role: 'assistant',
          content: [{ type: 'text', text: bubble.content }],
          model: 'unknown',
          usage: EMPTY_USAGE,
          stopReason: 'stop',
        },
      })
  }
  if (!missing.length) return history

  const restored: Message[] = []
  let from = 0
  for (const { before, row } of missing.reverse()) {
    for (; from < before; from++) restored.push(history[from])
    restored.push(row)
  }
  for (; from < history.length; from++) restored.push(history[from])
  return restored
}

/**
 * Backfill parentId on a flat ChatMessage array (old chats).
 * Converts linear order to a parentId chain. No-op if any message already has parentId.
 */
export function backfillParentIds(messages: ChatMessage[]): void {
  if (messages.some((m) => m.parentId)) return
  for (let i = 1; i < messages.length; i++) {
    messages[i].parentId = messages[i - 1].id
  }
}

/**
 * Backfill chatMessageId on internal messages using positional matching with ChatMessages.
 * Only for old chats where no chatMessageId exists yet.
 */
export function backfillChatMessageIds(
  chatMessages: ChatMessage[],
  internalMessages: Message[]
): void {
  if (internalMessages.some((m) => m.chatMessageId)) return
  if (chatMessages.length === 0 || internalMessages.length === 0) return

  // Build lookup helpers
  const assistantChatMsgs = chatMessages.filter((m) => m.role === 'assistant')
  const toolCallChatMsgs = chatMessages.filter((m) => m.role === 'tool-call')
  const userChatMsgs = chatMessages.filter((m) => m.role === 'user')
  const systemChatMsgs = chatMessages.filter((m) => m.role === 'system')

  let aIdx = 0
  let uIdx = 0
  let sIdx = 0

  for (const msg of internalMessages) {
    if (msg.role === 'user' && uIdx < userChatMsgs.length) {
      msg.chatMessageId = userChatMsgs[uIdx].id
      uIdx++
    } else if (msg.role === 'assistant' && aIdx < assistantChatMsgs.length) {
      msg.chatMessageId = assistantChatMsgs[aIdx].id
      aIdx++
    } else if (msg.role === 'toolResult') {
      const chatMsg = toolCallChatMsgs.find((m) => m.toolCallId === msg.toolCallId)
      if (chatMsg) msg.chatMessageId = chatMsg.id
    } else if (msg.role === 'system' && sIdx < systemChatMsgs.length) {
      msg.chatMessageId = systemChatMsgs[sIdx].id
      sIdx++
    }
  }
}

/**
 * Hangs every message whose parent is missing onto the message written just before it.
 *
 * A message is shown by walking up from the newest one, parent by parent, so one missing
 * message hides everything written before it — a file damaged by a crash showed only what came
 * after the damage, with the start of the conversation still in the file and out of reach. The
 * message before it in the file is the best stand-in there is: in a conversation that never
 * branched it is the lost message's own parent. Returns how many were reattached.
 */
export function reattachOrphans(messages: ChatMessage[]): number {
  const ids = new Set<string>()
  for (const message of messages) ids.add(message.id)
  let reattached = 0
  messages.forEach((message, i) => {
    if (!message.parentId || ids.has(message.parentId)) return
    message.parentId = i > 0 ? messages[i - 1].id : undefined
    reattached++
  })
  return reattached
}
