import type { ChatMetadata, QueuedMessage } from './types'

export function queuePredecessors(message: QueuedMessage): string[] {
  return [message.replacesQueueId, message.originalQueueId].filter((id) => id !== undefined)
}

export function sameQueueWithdrawals(
  a: ChatMetadata['withdrawnQueue'],
  b: ChatMetadata['withdrawnQueue']
): boolean {
  return (
    a === b ||
    (Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => {
        const other = b[index]
        return (
          !!entry &&
          !!other &&
          entry.id === other.id &&
          entry.at === other.at &&
          entry.delivered === other.delivered &&
          entry.settled === other.settled
        )
      }))
  )
}

const normalizedLedgers = new WeakSet<object>()

/** Older peer files can still refer to any recorded ID. */
export function mergeQueueWithdrawals(...lists: ChatMetadata['withdrawnQueue'][]) {
  if (
    lists[0] &&
    lists.every((list) => !list || list === lists[0]) &&
    normalizedLedgers.has(lists[0])
  )
    return lists[0]
  const ids = new Map<string, NonNullable<ChatMetadata['withdrawnQueue']>[number]>()
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (typeof item?.id !== 'string' || !Number.isFinite(item.at)) continue
      const previous = ids.get(item.id)
      ids.set(item.id, {
        id: item.id,
        at: Math.max(item.at, previous?.at ?? 0),
        ...(item.settled === true || previous?.settled ? { settled: true } : {}),
        ...(item.delivered === true || previous?.delivered ? { delivered: true } : {}),
      })
    }
  }
  const merged = [...ids.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
  const retained = lists.find((list) => sameQueueWithdrawals(list, merged)) ?? merged
  normalizedLedgers.add(retained)
  return retained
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
  const known = mergeQueueWithdrawals(local.withdrawnQueue, disk?.withdrawnQueue)
  const knownDelivered = new Set(known.filter((entry) => entry.delivered).map(({ id }) => id))
  const deliveries = new Set(
    entries.flatMap((q) => [q.id, ...queuePredecessors(q)]).filter(hasBubble)
  )
  for (const q of entries) {
    if (
      q.originalQueueId &&
      [q.id, ...queuePredecessors(q)].some((id) => deliveries.has(id) || knownDelivered.has(id))
    )
      deliveries.add(q.originalQueueId)
  }
  const delivered = [...deliveries]
    .filter((id) => !knownDelivered.has(id))
    .map((id) => ({ id, at: Date.now(), delivered: true as const }))
  const evidence = mergeQueueWithdrawals(known, delivered)
  const finished = new Set(evidence.filter((entry) => entry.settled).map(({ id }) => id))
  const withdrawn = new Set(evidence.map(({ id }) => id))
  const sent = new Set(evidence.filter((entry) => entry.delivered).map(({ id }) => id))
  const merged = new Map<string, NonNullable<ChatMetadata['queuedMessages']>[number]>()
  const removed: NonNullable<ChatMetadata['withdrawnQueue']> = []
  for (const q of entries) {
    if (sent.has(q.id) || finished.has(q.id)) continue
    if (
      queuePredecessors(q).some((id) => sent.has(id) || hasBubble(id)) ||
      (settled?.has(q.id) && !localIds.has(q.id)) ||
      (q.ownerDeviceId &&
        withdrawn.has(q.id) &&
        (q.ownerDeviceId === deviceId || !listed.has(q.id)))
    ) {
      removed.push({ id: q.id, at: Date.now(), settled: true })
      continue
    }
    if (!merged.has(q.id)) merged.set(q.id, q)
  }
  const withdrawals = removed.length ? mergeQueueWithdrawals(evidence, removed) : evidence
  return {
    queuedMessages: merged.size ? [...merged.values()] : undefined,
    withdrawnQueue: withdrawals.length ? withdrawals : undefined,
  }
}
