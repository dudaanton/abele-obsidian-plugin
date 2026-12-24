import { GlobalStore } from '@/stores/GlobalStore'
import type { AttentionReason, AttentionRow, LocalAttention } from './attention'

const INDEX_KEY = 'abele-agents-index'
const REVISIONS_KEY = 'abele-agents-revisions-v1'
const STARTED_AT_KEY = 'abele-agents-started-at'
export type CheckedRevision = {
  mtime: number
  size: number
  /** The latest few: the file has them all, and is read again whenever it changes. */
  resolved: string[]
  tools?: LocalAttention['tools']
  reasons: string
  discussion: boolean
}
/** The checked chats, counting changes: writing them out grows with the whole chat history. */
class CheckedRevisions extends Map<string, CheckedRevision> {
  changes = 0
  override set(path: string, revision: CheckedRevision): this {
    this.changes++
    return super.set(path, revision)
  }
  override delete(path: string): boolean {
    this.changes++
    return super.delete(path)
  }
}
/** How many finished calls a checked chat is remembered by; a long one has thousands. */
const REMEMBERED_DECISIONS = 10
export const latestDecisions = (settled: ReadonlySet<string>) =>
  [...settled].slice(-REMEMBERED_DECISIONS)
/** A call that has finished must not outlive its decision here, or it would look cut short. */
export const openTools = (
  tools: LocalAttention['tools'],
  settled: ReadonlySet<string>
): LocalAttention['tools'] =>
  tools &&
  Object.fromEntries(
    Object.entries(tools).filter(([id, phase]) => phase !== 'done' && !settled.has(id))
  )
/** Every decision a remembered chat holds, the calls it only marks as done included. */
export function settledRevision({ resolved, tools }: CheckedRevision): Set<string> {
  const settled = new Set(resolved)
  for (const [id, phase] of Object.entries(tools ?? {})) if (phase === 'done') settled.add(id)
  return settled
}
export const indexReasons = (reasons: AttentionReason[]) =>
  reasons.map(({ kind, id, at, target, expires }) => ({ kind, id, at, target, expires }))

type LocalReference = Extract<AttentionRow['reference'], { kind: 'local' }>

/**
 * What this device remembers of the list between runs: the rows, and which chats it has already
 * checked. Only hints to show at once; the chat files stay the truth.
 */
export class AttentionIndex {
  readonly checked = new CheckedRevisions()
  private savedIndex = ''
  private savedRevisions = ''
  private savedChanges = -1
  /** The change that could not be saved, and how often it was tried. */
  private failedSave = { changes: -1, attempts: 0 }

  /** When this device first kept a list, written once. */
  startedAt(): number {
    const app = GlobalStore.getInstance().app
    const stored = app.loadLocalStorage(STARTED_AT_KEY)
    if (typeof stored === 'number' && Number.isFinite(stored) && stored >= 0) return stored
    const now = Date.now()
    app.saveLocalStorage(STARTED_AT_KEY, now)
    return now
  }
  /** The rows of the last run, one by one: what came before a broken entry is kept. */
  readRows(restore: (reference: LocalReference, reasons: AttentionReason[]) => void): void {
    const stored = GlobalStore.getInstance().app.loadLocalStorage(INDEX_KEY)
    if (Array.isArray(stored))
      for (const entry of stored) {
        if (
          entry?.reference?.kind !== 'local' ||
          typeof entry.reference.path !== 'string' ||
          !Array.isArray(entry.reasons)
        )
          continue
        restore(entry.reference, entry.reasons)
      }
  }
  /** The chats checked in the last run, each with the decisions already settled in it. */
  readRevisions(restore: (path: string, revision: CheckedRevision) => void): void {
    const stored = GlobalStore.getInstance().app.loadLocalStorage(REVISIONS_KEY)
    if (Array.isArray(stored))
      for (const entry of stored) {
        if (!Array.isArray(entry) || entry.length !== 2) continue
        const [path, revision] = entry
        if (
          typeof path !== 'string' ||
          !Number.isFinite(revision?.mtime) ||
          !Number.isFinite(revision?.size) ||
          typeof revision?.reasons !== 'string' ||
          typeof revision?.discussion !== 'boolean' ||
          (revision.tools !== undefined &&
            (!revision.tools ||
              typeof revision.tools !== 'object' ||
              Object.values(revision.tools).some(
                (phase) => phase !== 'executing' && phase !== 'interrupted' && phase !== 'done'
              ))) ||
          !Array.isArray(revision?.resolved) ||
          !revision.resolved.every((id: unknown) => typeof id === 'string')
        )
          continue
        // Earlier versions kept every finished call of the chat.
        const settled = settledRevision(revision)
        this.checked.set(path, {
          ...revision,
          resolved: latestDecisions(settled),
          tools: openTools(revision.tools, settled),
        })
        restore(path, revision)
      }
  }
  /** Writes out only what changed since the last write. Throws when the device refuses it. */
  save(rows: Iterable<AttentionRow>): void {
    const index = [...rows]
      .filter((row) => row.reference.kind === 'local' && !!row.reference.path && row.reasons.length)
      .map((row) => ({
        reference: row.reference,
        reasons: indexReasons(row.reasons),
      }))
    const encoded = JSON.stringify(index)
    if (encoded !== this.savedIndex) {
      GlobalStore.getInstance().app.saveLocalStorage(INDEX_KEY, index)
      this.savedIndex = encoded
    }
    // Keep revision hints separate from the evidence ledger, including chats with no work.
    // No title, quote, tool arguments, error text or transcript is stored here.
    const changes = this.checked.changes
    if (changes !== this.savedChanges) {
      // Tried once more, then left until another chat changes: a list the device has no
      // room for would otherwise be written out again for every token of a reply.
      if (this.failedSave.changes !== changes) this.failedSave = { changes, attempts: 0 }
      if (this.failedSave.attempts >= 2) throw new Error('The checked chats do not fit')
      this.failedSave.attempts++
      const revisions = [...this.checked]
      const encodedRevisions = JSON.stringify(revisions)
      if (encodedRevisions !== this.savedRevisions) {
        GlobalStore.getInstance().app.saveLocalStorage(REVISIONS_KEY, revisions)
        this.savedRevisions = encodedRevisions
      }
      this.savedChanges = changes
    }
  }
}
