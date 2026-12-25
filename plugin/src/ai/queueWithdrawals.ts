import type { ChatMetadata } from './types'

export function mergeQueueWithdrawals(...lists: ChatMetadata['withdrawnQueue'][]) {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  const ids = new Map<string, number>()
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (typeof item?.id !== 'string' || !Number.isFinite(item.at) || item.at <= cutoff) continue
      ids.set(item.id, Math.max(item.at, ids.get(item.id) ?? 0))
    }
  }
  return [...ids]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, 200)
    .map(([id, at]) => ({ id, at }))
}

/** Merge only device-owned entries from disk. Legacy entries keep their existing local semantics. */
export function mergeQueueForWrite(
  local: ChatMetadata,
  disk: ChatMetadata | null,
  deviceId: string,
  hasBubble: (id: string) => boolean
): Pick<ChatMetadata, 'queuedMessages' | 'withdrawnQueue'> {
  const withdrawnQueue = mergeQueueWithdrawals(local.withdrawnQueue, disk?.withdrawnQueue)
  const withdrawn = new Set(withdrawnQueue.map(({ id }) => id))
  const diskQueue = Array.isArray(disk?.queuedMessages) ? disk.queuedMessages : []
  const listed = new Set(diskQueue.map((q) => q?.id))
  const merged = new Map<string, NonNullable<ChatMetadata['queuedMessages']>[number]>()
  for (const q of [
    ...diskQueue.filter((q) => q?.ownerDeviceId && typeof q.id === 'string'),
    ...(local.queuedMessages ?? []),
  ]) {
    if (
      q.ownerDeviceId &&
      (hasBubble(q.id) ||
        (q.replacesQueueId && hasBubble(q.replacesQueueId)) ||
        (withdrawn.has(q.id) && (q.ownerDeviceId === deviceId || !listed.has(q.id))))
    )
      continue
    if (!merged.has(q.id)) merged.set(q.id, q)
  }
  return {
    queuedMessages: merged.size ? [...merged.values()] : undefined,
    withdrawnQueue: withdrawnQueue.length ? withdrawnQueue : undefined,
  }
}
