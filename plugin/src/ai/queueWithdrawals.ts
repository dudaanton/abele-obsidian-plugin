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
