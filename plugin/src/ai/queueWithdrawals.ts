import type { ChatMetadata } from './types'

export function mergeQueueWithdrawals(...lists: ChatMetadata['withdrawnQueue'][]) {
  return collectQueueWithdrawals(...lists).slice(0, 200)
}

/** Live evidence can exceed the historical limit until a write removes the waiting entries. */
export function collectQueueWithdrawals(...lists: ChatMetadata['withdrawnQueue'][]) {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  const ids = new Map<string, NonNullable<ChatMetadata['withdrawnQueue']>[number]>()
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (typeof item?.id !== 'string' || !Number.isFinite(item.at) || item.at <= cutoff) continue
      const previous = ids.get(item.id)
      ids.set(item.id, {
        id: item.id,
        at: Math.max(item.at, previous?.at ?? 0),
        ...(item.delivered === true || previous?.delivered ? { delivered: true } : {}),
      })
    }
  }
  return [...ids.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
}

/** Preserve disk entries during saves, including legacy entries absent from the live queue. */
export function mergeQueueForWrite(
  local: ChatMetadata,
  disk: ChatMetadata | null,
  deviceId: string,
  hasBubble: (id: string) => boolean,
  settled: ReadonlySet<string> | undefined
): Pick<ChatMetadata, 'queuedMessages' | 'withdrawnQueue'> {
  const diskQueue = Array.isArray(disk?.queuedMessages) ? disk.queuedMessages : []
  const listed = new Set(diskQueue.map((q) => q?.id))
  const localQueue = local.queuedMessages ?? []
  const localIds = new Set(localQueue.map(({ id }) => id))
  const entries = [...diskQueue.filter((q) => typeof q?.id === 'string'), ...localQueue]
  const known = collectQueueWithdrawals(local.withdrawnQueue, disk?.withdrawnQueue)
  const knownDelivered = new Set(known.filter((entry) => entry.delivered).map(({ id }) => id))
  const delivered = entries
    .filter((q) => q.ownerDeviceId && hasBubble(q.id) && !knownDelivered.has(q.id))
    .map(({ id }) => ({ id, at: Date.now(), delivered: true as const }))
  const evidence = collectQueueWithdrawals(known, delivered)
  const withdrawn = new Set(evidence.map(({ id }) => id))
  const sent = new Set(evidence.filter((entry) => entry.delivered).map(({ id }) => id))
  const merged = new Map<string, NonNullable<ChatMetadata['queuedMessages']>[number]>()
  for (const q of entries) {
    if (
      hasBubble(q.id) ||
      sent.has(q.id) ||
      (q.replacesQueueId && (sent.has(q.replacesQueueId) || hasBubble(q.replacesQueueId))) ||
      (settled?.has(q.id) && !localIds.has(q.id))
    )
      continue
    if (
      q.ownerDeviceId &&
      withdrawn.has(q.id) &&
      (q.ownerDeviceId === deviceId || !listed.has(q.id))
    )
      continue
    if (!merged.has(q.id)) merged.set(q.id, q)
  }
  return {
    queuedMessages: merged.size ? [...merged.values()] : undefined,
    withdrawnQueue: evidence.length ? evidence.slice(0, 200) : undefined,
  }
}
