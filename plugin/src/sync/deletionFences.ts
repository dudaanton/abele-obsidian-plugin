import { caseKey } from '@abele/sync-sdk/protocol'
import { physicalCopyPath } from './localFolderPlacement'
import type { TokenConnectionRecord, TokenConnectionRegistry } from './tokenConnectionRegistry'

export const LOCAL_ONLY = 'abele-sync-token-state:local-only'
export const LOCAL_ONLY_PENDING = 'abele-sync-token-state:local-only-pending'
const FENCES = 'abele-sync-token-state:deletion-fences'
/** Counts the paths given back to sync. Every connection that reaches them passed over news about
 * them meanwhile, so a changed count makes it read the server's inventory again. */
export const FENCES_RELEASED = 'abele-sync-token-state:deletion-fences-released'

type Fence = {
  /** The deletion it was put up for. */
  key: string
  /** When the request was about to be sent. Every fence of a deletion says so before it is, so
   * one that does not proves that the server was never asked. */
  sent?: number
  /** The copies it keeps here, each with the identity of the server file. */
  files: Record<string, string>
  /** Those that nothing had kept before it. */
  added: string[]
}
const slotValue = (value: unknown[]) => (value.length ? value : null)
type Listed = readonly { file_id: string; path: string }[]

/** Groups may discover members anywhere within their mapped folder. */
function reaches(record: TokenConnectionRecord, paths: string[]): boolean {
  const { scope } = record
  if (!scope) return true
  const root =
    scope.kind === 'group'
      ? (record.scopePlacement?.local ?? '/')
      : physicalCopyPath(record, scope.path)
  const key = caseKey(root)
  return paths.some(
    (path) =>
      key === '/' ||
      path === '/' ||
      path === key ||
      key.startsWith(path + '/') ||
      (scope.kind !== 'file' && path.startsWith(key + '/'))
  )
}

/**
 * Copies a server deletion must not reach. They are left out of sync from before the request
 * until it is known how it ended, so everything a deletion adds is saved together with its key.
 */
export class DeletionFences {
  constructor(private readonly registry: TokenConnectionRegistry) {}

  private of(id: string): Fence[] {
    return (this.registry.storage(id).loadLocalStorage(FENCES) ?? []) as Fence[]
  }
  pending(id: string): string[] {
    return (this.registry.storage(id).loadLocalStorage(LOCAL_ONLY_PENDING) ?? []) as string[]
  }
  private save(id: string, slot: string, value: unknown[]): void {
    const storage = this.registry.storage(id),
      next = slotValue(value)
    if (JSON.stringify(storage.loadLocalStorage(slot) ?? null) === JSON.stringify(next)) return
    storage.saveLocalStorage(slot, next)
    if (JSON.stringify(storage.loadLocalStorage(slot) ?? null) !== JSON.stringify(next))
      throw new Error('Could not retain local-only paths')
  }
  private with(key: string): string[] {
    return this.registry
      .records()
      .map((one) => one.id)
      .filter((id) => this.of(id).some((one) => one.key === key))
  }

  /** Saved before the paths themselves, so an interrupted fence is still known to be one. */
  put(id: string, key: string, files: Record<string, string>, sent?: number): void {
    const fences = this.of(id),
      pending = this.pending(id),
      paths = Object.keys(files)
    const old = fences.find((one) => one.key === key)
    const added = paths.filter((path) => !pending.includes(path))
    this.save(id, FENCES, [
      ...fences.filter((one) => one.key !== key),
      {
        key,
        ...(old?.sent || sent ? { sent: old?.sent ?? sent } : {}),
        files: { ...old?.files, ...files },
        added: [...new Set([...(old?.added ?? []), ...added])],
      },
    ])
    this.save(id, LOCAL_ONLY_PENDING, [...new Set([...pending, ...paths])])
  }
  private mark(id: string, key: string, sent: number | undefined): void {
    this.save(
      id,
      FENCES,
      this.of(id).map((one) => {
        if (one.key !== key) return one
        const { sent: _, ...rest } = one
        return sent === undefined ? rest : { ...rest, sent }
      })
    )
  }
  /** The request is sent right after this. */
  sending(key: string): void {
    for (const id of this.with(key)) this.mark(id, key, Date.now())
  }
  /** Deletions the server was never asked for, whatever ended them. */
  unsent(): string[] {
    return [
      ...new Set(
        this.registry
          .records()
          .flatMap(({ id }) => this.of(id).flatMap((one) => (one.sent ? [] : [one.key])))
      ),
    ]
  }
  keys(): string[] {
    return [
      ...new Set(
        this.registry.records().flatMap(({ id }) => this.of(id).flatMap((one) => [one.key]))
      ),
    ]
  }
  /** Nothing was deleted: what this deletion alone kept out of sync syncs again. */
  withdraw(key: string): void {
    const unsent = (id: string) => !this.of(id).find((one) => one.key === key).sent
    // The last fence to go must still say that nothing happened, in case this is interrupted.
    const [last, ...others] = this.with(key).sort((a, b) => Number(unsent(b)) - Number(unsent(a)))
    if (last === undefined) return
    if (!unsent(last)) this.mark(last, key, undefined)
    for (const id of [...others, last]) {
      const mine = this.of(id).find((one) => one.key === key)
      const rest = this.of(id).filter((one) => one.key !== key)
      // A path another deletion relies on becomes that one's to give back.
      const inherited = new Set<string>()
      for (const fence of rest)
        for (const path of mine.added)
          if (path in fence.files && !inherited.has(path)) {
            fence.added.push(path)
            inherited.add(path)
          }
      const released = mine.added.filter((path) => !inherited.has(path))
      const pending = this.pending(id)
      this.release(id, released, {
        [LOCAL_ONLY_PENDING]: slotValue(pending.filter((path) => !released.includes(path))),
        [FENCES]: slotValue(rest),
      })
    }
  }
  /** Copies whose deletion is over, or was never said, and which only wait for the server's list. */
  late(id: string, keep: (fence: { key: string; sent?: number }) => boolean): boolean {
    const fences = this.of(id)
    return this.pending(id).some((path) => !fences.some((one) => path in one.files && keep(one)))
  }
  /** Copies an earlier version fenced, which did not say for which deletion. */
  nameless(id: string): boolean {
    const fences = this.of(id)
    return this.pending(id).some((path) => !fences.some((one) => path in one.files))
  }
  /**
   * What the server lists now decides: a copy of a file it no longer has stays here alone, and
   * the others sync again, unless a deletion that is not over yet still relies on them.
   * `covers`: the paths this list can speak for. The others go on waiting.
   */
  settle(
    id: string,
    listed: Listed,
    keep: (fence: { key: string; sent?: number }) => boolean,
    covers: (path: string) => boolean = () => true
  ): string[] {
    const fences = this.of(id)
    const paths = new Set(listed.map((one) => one.path)),
      ids = new Set(listed.map((one) => one.file_id))
    const alive = (path: string) =>
      paths.has(path) || fences.some((one) => one.files[path] && ids.has(one.files[path]))
    const waiting = this.pending(id).filter((path) => !covers(path))
    const pending = this.pending(id).filter(covers)
    const gone = pending.filter((path) => !alive(path))
    const kept = pending.filter(
      (path) => alive(path) && fences.some((one) => path in one.files && keep(one))
    )
    const held = (this.registry.storage(id).loadLocalStorage(LOCAL_ONLY) ?? []) as string[]
    return this.release(
      id,
      pending.filter((path) => alive(path) && !kept.includes(path)),
      {
        [LOCAL_ONLY]: slotValue([...new Set([...held, ...gone])]),
        [LOCAL_ONLY_PENDING]: slotValue([...waiting, ...kept]),
        [FENCES]: slotValue(
          fences.filter((one) => keep(one) || waiting.some((path) => path in one.files))
        ),
      }
    )
  }
  private release(id: string, paths: string[], state: Record<string, unknown>): string[] {
    const updates = new Map([[id, state]])
    const affected: string[] = []
    if (paths.length) {
      const records = this.registry.records()
      const owner = records.find((record) => record.id === id)!
      const physical = paths.map((path) => caseKey(physicalCopyPath(owner, path)))
      for (const peer of records) {
        if (!reaches(peer, physical)) continue
        const before = peer.state[FENCES_RELEASED]
        updates.set(peer.id, {
          ...updates.get(peer.id),
          [FENCES_RELEASED]: (typeof before === 'number' ? before : 0) + 1,
        })
        affected.push(peer.id)
      }
    }
    this.registry.updateConnectionStates(updates)
    return affected
  }
}
