import type { ChatSession } from '../ChatSession'
import { getPathToLeaf } from '../chatTree'
import { resolveHostReadConnection } from '../tools/node/hostDispatch'
import { nodeAgentHost } from '../tools/node/owner'
import { prepareHostRestore } from './hostRewind'
import type { RestoreItem } from './types'

export async function planChatHostRewind(session: ChatSession, messageId: string, since: boolean) {
  const branch = session.activeLeafId
    ? getPathToLeaf(session.allChatMessages, session.activeLeafId)
    : session.allChatMessages
  const start = branch.findIndex((message) => message.id === messageId && message.role === 'user')
  if (start < 0) return []
  const changes = branch.slice(start + 1)
  const end = since ? -1 : changes.findIndex((message) => message.role === 'user')
  const selected = (end < 0 ? changes : changes.slice(0, end)).flatMap((message) =>
    message.hostFileChange ? [message.hostFileChange] : []
  )
  if (!selected.length) return []
  const chatId = await session.ensureHostChatId()
  const host = await nodeAgentHost()
  const grouped = new Map<string, typeof selected>()
  for (const change of selected) {
    const key = JSON.stringify([change.node, change.path])
    const group = grouped.get(key)
    if (group) group.push(change)
    else grouped.set(key, [change])
  }
  const entries: { item: RestoreItem; restore?: () => Promise<void> }[] = []
  for (const changes of grouped.values()) {
    const [change] = changes
    const item: RestoreItem = {
      path: `${change.node}: ${change.path}`,
      action: 'unrestorable',
      conflict: false,
      target: { t: 'missing' },
      refs: [],
    }
    if (new Set(changes.map(({ changeId }) => changeId)).size === 1) {
      try {
        const connection = resolveHostReadConnection(host, session, change.node)
        const preview = await prepareHostRestore(connection, chatId, change.changeId)
        item.diff = { old: preview.current ?? '', new: preview.before ?? '' }
        item.conflict = !preview.canRestore
        item.action = preview.before === null ? 'remove' : 'rewrite'
        if (preview.path !== change.path) throw new Error('Node rewind path changed')
        entries.push({ item, restore: preview.canRestore ? preview.restore : undefined })
        continue
      } catch {
        item.action = 'unrestorable'
      }
    }
    entries.push({ item })
  }
  return entries
}
