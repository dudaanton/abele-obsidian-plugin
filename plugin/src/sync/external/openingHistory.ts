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
type OpeningHistoryReader = Pick<LocalStorage, 'loadLocalStorage'> & {
  pendingOpenings?: () => ReadonlyMap<string, number>
  readValue?: (key: string) => Promise<unknown>
}

export function readOpeningHistory(storage: OpeningHistoryReader) {
  return mergeOpeningHistory(
    storage.loadLocalStorage(openingHistoryKey),
    storage.pendingOpenings?.() ?? new Map()
  )
}

/** Offload decisions read committed history, including openings flushed by another window. */
export async function readCurrentOpeningHistory(storage: OpeningHistoryReader) {
  if (!storage.readValue) return readOpeningHistory(storage)
  const stored = await storage.readValue(openingHistoryKey)
  return mergeOpeningHistory(stored, storage.pendingOpenings?.() ?? new Map())
}
