/**
 * The renames this device has seen, so that a saved chat's access can follow them when it opens.
 *
 * Access names files by path. A rename does not touch the saved chats that name the file; it is
 * written down here, in order, and each chat carries a mark saying how far along its access was
 * right. Opening it applies the renames after the mark and no others: a chat that already
 * followed A to B must not follow again when another file has become A since.
 *
 * Marks are kept per device, because each device sees the renames in its own order and a rename
 * that arrives from elsewhere may arrive as one file gone and another made. A mark stays true for
 * as long as the access it was made for is unchanged, whoever saves the chat meanwhile.
 *
 * Access nobody can be sure about is taken off and reported by the caller, never guessed at.
 */
import type { App } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { nanoid } from 'nanoid'
import type { ScopeEntry } from './agents/types'
import { contentHash } from './readGuard'
import { renamedPath, renamedScope } from './scopeEntries'

const KEY = 'abele-access-renames-v1'
/** Renames kept in full. The older ones leave only their old names, in `forgotten`. */
const KEPT = 300
/** Size of the set of old names, in bytes. It never grows; it only gets less exact. */
const FORGOTTEN_BYTES = 4096
/** Devices whose marks one chat carries. */
const MARKS = 8

/** Saved in a chat beside the access it describes. */
export interface ScopeMarks {
  /** Which access the marks are for: a writer that changed it without them made them worthless. */
  of: string
  /** By device, the last rename its access has followed. */
  at: Record<string, number>
  /** Legacy paths acknowledged by an older client. */
  told?: string[]
  /** Entries kept for display after an uncertain rename, outside effective access. */
  unsure?: ScopeEntry[]
}

interface Rename {
  /** Grows with every rename. From the clock, so a number lost with an unsaved record is not reused. */
  n: number
  from: string
  to: string
}

interface AccessRenames {
  /** This device, in this vault. Made here and meaning nothing anywhere else. */
  device: string
  last: number
  /** The last rename that is in `forgotten` rather than in `renames`. */
  floor: number
  renames: Rename[]
  /** Old names of the renames up to `floor`, as a set that may name too many and never too few. */
  forgotten?: string
}

const records = new WeakMap<App, AccessRenames>()
/** Renames up to here are in some chat's mark. */
const marked = new WeakMap<App, number>()

function isRecord(raw: unknown): raw is AccessRenames {
  const record = raw as AccessRenames | null
  return (
    !!record &&
    typeof record === 'object' &&
    typeof record.device === 'string' &&
    Number.isFinite(record.last) &&
    Number.isFinite(record.floor) &&
    Array.isArray(record.renames) &&
    record.renames.every(
      (one) => Number.isFinite(one?.n) && typeof one.from === 'string' && typeof one.to === 'string'
    ) &&
    (record.forgotten === undefined || typeof record.forgotten === 'string')
  )
}

function recordOf(app: App): AccessRenames {
  let record = records.get(app)
  if (!record) {
    const raw: unknown = app.loadLocalStorage(KEY)
    record = isRecord(raw) ? raw : { device: nanoid(), last: 0, floor: 0, renames: [] }
    records.set(app, record)
    marked.set(app, record.last)
    if (record !== raw) save(app, record)
  }
  return record
}

function save(app: App, record: AccessRenames): void {
  try {
    app.saveLocalStorage(KEY, record)
  } catch (error) {
    // Still right until the app closes. After that the chats keep the names they have.
    console.error('[Abele] The record of renames was not saved', error)
  }
}

/** The places of a name in the set: four, so that two names seldom share them all. */
function places(path: string): number[] {
  const hash = contentHash(path).padStart(14, '0')
  const one = parseInt(hash.slice(0, 7), 16)
  const two = parseInt(hash.slice(7), 16) | 1
  return [0, 1, 2, 3].map((i) => (one + i * two) % (FORGOTTEN_BYTES * 8))
}

const bitsOf = (saved?: string): Uint8Array => {
  const bits = new Uint8Array(FORGOTTEN_BYTES)
  if (saved) bits.set(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)).slice(0, bits.length))
  return bits
}

/** Whether a rename no longer kept in full may have moved `path`, itself or with a folder. */
function mayBeForgotten(record: AccessRenames, path: string): boolean {
  if (!record.forgotten) return false
  const bits = bitsOf(record.forgotten)
  const parts = path.split('/')
  return parts.some((_, i) =>
    places(parts.slice(0, i + 1).join('/')).every((at) => bits[at >> 3] & (1 << (at & 7)))
  )
}

export function recordAccessRename(from: string, to: string): void {
  const { app } = GlobalStore.getInstance()
  const record = recordOf(app)
  const last = record.renames.at(-1)
  // A folder announces itself and then everything in it, and its own rename covers the rest. Not
  // once a chat has been marked after it: that chat would never hear of this one.
  if (last && last.n > (marked.get(app) ?? 0) && renamedPath(from, last.from, last.to) === to)
    return
  record.last = Math.max(record.last + 1, Date.now())
  record.renames.push({ n: record.last, from, to })
  // In batches, so that a long run of renames does not rebuild the set for each one.
  if (record.renames.length > KEPT + KEPT / 3) {
    const bits = bitsOf(record.forgotten)
    for (const { n, from: old } of record.renames.splice(0, record.renames.length - KEPT)) {
      for (const at of places(old)) bits[at >> 3] |= 1 << (at & 7)
      record.floor = n
    }
    record.forgotten = btoa(String.fromCharCode(...bits))
  }
  save(app, record)
}

const scopeId = (scope: ScopeEntry[]): string =>
  contentHash(JSON.stringify(scope.map(({ type, path }) => [type, path])))

/** Marks for `scope` as it is this moment. `before` stays only if it was made for the same access. */
export function markScope(
  scope: ScopeEntry[],
  before?: ScopeMarks,
  unsure: ScopeEntry[] = []
): ScopeMarks {
  const { app } = GlobalStore.getInstance()
  const { device, last } = recordOf(app)
  marked.set(app, last)
  const of = scopeId(scope)
  const others = before?.of === of ? Object.entries(before.at) : []
  return {
    of,
    ...(unsure.length ? { unsure } : {}),
    at: Object.fromEntries([
      ...others.filter(([id]) => id !== device).slice(1 - MARKS),
      [device, last],
    ]),
  }
}

/** A chat's access as saved, brought up to now, and the entries that could not be. */
export function settleScope(
  scope: ScopeEntry[],
  marks: ScopeMarks | undefined
): { scope: ScopeEntry[]; unsure: ScopeEntry[] } {
  const { app } = GlobalStore.getInstance()
  const record = recordOf(app)
  const mine =
    marks && marks.of === scopeId(scope) && Object.hasOwn(marks.at ?? {}, record.device)
      ? marks.at[record.device]
      : undefined
  const unsure: ScopeEntry[] = []
  const known = scope.filter((entry) => {
    if (entry.type === 'pattern') return true
    if (mine !== undefined && mine >= record.floor) return true
    const now = record.renames.reduce(
      (path, { from, to }) => renamedPath(path, from, to),
      entry.path
    )
    const sure =
      !mayBeForgotten(record, entry.path) &&
      (mine !== undefined ||
        (marks
          ? // Another device had the last word on it. Whether that was before or after a rename
            // here cannot be told, so only a name no rename here ever moved is safe.
            !record.renames.some(({ from, to }) => renamedPath(entry.path, from, to) !== entry.path)
          : // Saved before there were marks: before all of these renames, unless an older version
            // saved it since. The old name being taken again is what could tell the two apart.
            now === entry.path || !app.vault.getAbstractFileByPath(entry.path)))
    if (!sure) unsure.push(entry)
    return sure
  })
  return {
    scope: record.renames
      .filter(({ n }) => mine === undefined || n > mine)
      .reduce((entries, { from, to }) => renamedScope(entries, from, to), known),
    unsure,
  }
}

/** For tests: what a restart of the plugin does. */
export function forgetAccessRenames(): void {
  records.delete(GlobalStore.getInstance().app)
  marked.delete(GlobalStore.getInstance().app)
}
