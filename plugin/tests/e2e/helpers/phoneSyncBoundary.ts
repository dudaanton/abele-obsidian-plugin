export interface PhoneSyncState {
  records?: unknown[]
  cleanup?: unknown[]
  liveRecords?: unknown[]
  rows?: unknown[]
  candidates?: unknown[]
  questions?: unknown[]
  journal?: unknown[]
}

/** A file boundary resets only when the leased fixture has left sync state behind. */
export function phoneSyncNeedsReset(state: PhoneSyncState): boolean {
  return Object.values(state).some((entries) => Array.isArray(entries) && entries.length > 0)
}
