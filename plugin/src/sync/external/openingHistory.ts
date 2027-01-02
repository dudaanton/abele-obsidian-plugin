import { z } from 'zod'
import type { LocalStorage } from '../ledgerId'

const openingHistorySchema = z.record(z.string(), z.number())
export const openingHistoryKey = 'abele-external-last-opened-v1'

export function mergeOpeningHistory(stored: unknown, pending: ReadonlyMap<string, number>) {
  const entries = new Map(Object.entries(openingHistorySchema.parse(stored ?? {})))
  for (const [path, time] of pending)
    entries.set(path, Math.max(time, entries.get(path) ?? -Infinity))
  return Object.fromEntries(entries)
}

/** Missing history is empty; malformed history must not authorize an offload decision. */
export function readOpeningHistory(
  storage: Pick<LocalStorage, 'loadLocalStorage'> & {
    pendingOpenings?: () => ReadonlyMap<string, number>
  }
) {
  return mergeOpeningHistory(
    storage.loadLocalStorage(openingHistoryKey),
    storage.pendingOpenings?.() ?? new Map()
  )
}
