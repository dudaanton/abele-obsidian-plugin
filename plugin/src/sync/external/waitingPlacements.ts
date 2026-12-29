import type { ChangeItem } from '@abele/sync-sdk/protocol'

/** News about offloaded files whose place on the server is still held by another file here.
 * The file in the way leaves with its own news, and then these are taken in. */
export const WAITING_KEY = 'external-waiting-v1'

export class OffloadedHeadUnavailable extends Error {
  constructor() {
    super('not-on-server')
  }
}

export function waitingChanges(raw: string | null | undefined): ChangeItem[] {
  if (!raw) return []
  return JSON.parse(raw) as ChangeItem[]
}
export const waitingFiles = (raw: string | null | undefined): Set<string> =>
  new Set(waitingChanges(raw).map((change) => change.file_id))
