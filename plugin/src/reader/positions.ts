/**
 * Where each book was left, so it opens there again — on this device and on the others.
 *
 * A place is kept under the book's own identifier (`dc:identifier`), which travels with the file
 * whatever it is renamed or moved to; a book with none is kept under its path, and the path is
 * followed when the file is renamed. The places live in a file in the vault (`places.ts`), written
 * a moment after the last page turn, so they reach another device the way notes do.
 *
 * Every device writes that one file, so nothing here ever replaces a place by an older one: each
 * book keeps the place changed last (`at`), wherever it was read. The file is read again just before
 * each write, and whenever it changes on disk — synced from another device — and what is newer
 * there is taken, and said (`onNewer`), so an open book can follow it.
 */

export interface BookPlace {
  /** The EPUB CFI of the page's start. */
  cfi: string
  /** How far into the book, 0 to 1: shown before the book opens, and a fallback for the CFI. */
  fraction: number
  /** The path the book had when it was last read. */
  path: string
  /** When `path` last changed; the page read last says nothing of the newest name. */
  pathAt?: number
  /** When its saved place last changed, ms since the epoch. */
  at: number
  /** Last successful reader open; unlike at, not a page-turn clock. */
  openedAt?: number
  title?: string
  author?: string
  /** Engine measurement, never a printed-edition page count. */
  measure?: { kind: 'locations' | 'pages'; count: number }
  /** When the engine measurement changed, independent of page turns and opens. */
  measureAt?: number
}

/**
 * Where the places are kept: two copies of one file. A write replaces a file by emptying it
 * first, and an app stopped in that moment — reloaded, or stopped on a phone — leaves it empty;
 * with two, written one after the other, one of them is always whole.
 */
export interface PlaceStorage {
  read(copy: PlaceCopy): Promise<string | null>
  write(data: string, copy: PlaceCopy): Promise<void>
  /** Copies from before the places were kept here, folded in once. */
  legacy?(): Promise<(string | null)[]>
  /** Removes those copies, once their places have been written here. */
  dropLegacy?(): Promise<void>
}

export type PlaceCopy = 'main' | 'backup'

type Places = Record<string, BookPlace>

/** A copy's places, or null when it is missing, empty or cut short. */
function parsePlaces(raw: string | null): Places | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const out: Places = {}
    for (const [key, value] of Object.entries(parsed as Places))
      if (value && typeof value.cfi === 'string') out[key] = value
    return out
  } catch {
    return null
  }
}

/** Older reader measurements predate their own clock; their known open/place time is a fallback. */
const measureTime = (place: BookPlace): number => place.measureAt ?? place.openedAt ?? place.at ?? 0

const sameMeasure = (a: BookPlace['measure'], b: BookPlace['measure']): boolean =>
  a?.kind === b?.kind && a?.count === b?.count

/** Position, path, opening metadata and engine measurement are independent registers. */
function mergedPlace(mine: BookPlace, incoming: BookPlace): BookPlace {
  const position = (incoming.at ?? 0) > (mine.at ?? 0) ? incoming : mine
  // A record whose name never changed since names had a time of their own says none.
  const named =
    (incoming.pathAt ?? 0) === (mine.pathAt ?? 0)
      ? position
      : (incoming.pathAt ?? 0) > (mine.pathAt ?? 0)
        ? incoming
        : mine
  const opening = (incoming.openedAt ?? 0) > (mine.openedAt ?? 0) ? incoming : mine
  const other = opening === mine ? incoming : mine
  let measured = mine
  if (
    incoming.measure &&
    (!mine.measure ||
      measureTime(incoming) > measureTime(mine) ||
      (measureTime(incoming) === measureTime(mine) &&
        JSON.stringify(incoming.measure) > JSON.stringify(mine.measure)))
  )
    measured = incoming
  // Absence is not deletion: an older reader writes only the four original position fields.
  const out: BookPlace = {
    ...mine,
    cfi: position.cfi,
    fraction: position.fraction,
    path: named.path,
    at: position.at,
  }
  if (named.pathAt !== undefined) out.pathAt = named.pathAt
  if (opening.openedAt !== undefined) out.openedAt = opening.openedAt
  const title = opening.title ?? other.title
  const author = opening.author ?? other.author
  if (title !== undefined) out.title = title
  if (author !== undefined) out.author = author
  if (measured.measure) {
    out.measure = { ...measured.measure }
    if (measured.measureAt !== undefined) out.measureAt = measured.measureAt
    else delete out.measureAt
  }
  if (
    out.cfi === mine.cfi &&
    out.fraction === mine.fraction &&
    out.path === mine.path &&
    out.pathAt === mine.pathAt &&
    out.at === mine.at &&
    out.openedAt === mine.openedAt &&
    out.title === mine.title &&
    out.author === mine.author &&
    out.measureAt === mine.measureAt &&
    sameMeasure(out.measure, mine.measure)
  )
    return mine
  return out
}

/** Takes newer fields without coupling their clocks, and says which records changed. */
function mergeInto(into: Places, from: Places | null): string[] {
  const took: string[] = []
  for (const [key, place] of Object.entries(from ?? {})) {
    const mine = into[key]
    const next = mine ? mergedPlace(mine, place) : place
    if (next === mine) continue
    into[key] = next
    took.push(key)
  }
  return took
}

/** Whether the in-memory records hold fields the file lacks or has older. */
const ahead = (places: Places, file: Places | null): boolean =>
  Object.entries(places).some(
    ([key, place]) => !file?.[key] || mergedPlace(file[key], place) !== file[key]
  )

/** How many books are remembered; the ones read longest ago go first. */
export const MAX_PLACES = 500

/** The time of a name a known book is now under, when it is not the one it had. */
const nameChanged = (known: BookPlace | undefined, path: string): Pick<BookPlace, 'pathAt'> =>
  known && known.path !== path ? { pathAt: Math.max(Date.now(), (known.pathAt ?? 0) + 1) } : {}

/** The key a book's place is kept under. */
export function bookKey(identifier: unknown, path: string): string {
  const id = typeof identifier === 'string' ? identifier.trim() : ''
  return id ? `id:${id}` : `path:${path}`
}

/** A file renamed in this session, and when. */
interface Move {
  from: string
  to: string
  at: number
}

/**
 * The file's records with those under a name a book has since left put under the one it has now:
 * the file still holds them until it is written here, and another device may put them back. A
 * record newer than the renaming is another book's, given the name later, and stays.
 */
function followed(from: Places | null, moves: readonly Move[]): Places | null {
  if (!from || !moves.length) return from
  const out: Places = {}
  for (const [was, place] of Object.entries(from)) {
    const last = Math.max(place.at ?? 0, place.openedAt ?? 0, place.measureAt ?? 0)
    let key = was
    let path = place.path
    for (const move of moves)
      if (key === `path:${move.from}` && last <= move.at) {
        key = `path:${move.to}`
        path = move.to
      }
    mergeInto(out, { [key]: key === was ? place : { ...place, path } })
  }
  return out
}

export class BookPlaces {
  private places: Places = {}
  private loaded: Promise<void> | null = null
  /** A place changed since the last write. */
  private dirty = false
  private timer: number | null = null
  private pending: Promise<void> = Promise.resolve()
  /** Copies from before are still to be dropped, once their places are written. */
  private legacyLeft = false
  /** Why the last write failed; nothing once one went through. */
  private refused: Error | null = null
  private readonly moves: Move[] = []
  private readonly listeners = new Set<(keys: string[]) => void>()
  private readonly changes = new Set<() => void>()

  private changed(): void {
    for (const listener of this.changes) {
      try {
        void Promise.resolve(listener()).catch((e) =>
          console.warn('[Abele] book change listener failed', e)
        )
      } catch (e) {
        console.warn('[Abele] book change listener failed', e)
      }
    }
  }

  /** Derived reader data (such as highlights) changed without moving the saved place. */
  invalidate(): void {
    this.changed()
  }

  /** Invalidation for dashboards, including local page turns (unlike onNewer). */
  onChange(listener: () => void): () => void {
    this.changes.add(listener)
    return () => this.changes.delete(listener)
  }

  constructor(
    private storage: PlaceStorage,
    private readonly delayMs = 1500
  ) {}

  private read(copy: PlaceCopy, storage = this.storage): Promise<Places | null> {
    return storage.read(copy).then(parsePlaces, (e: unknown): null => {
      console.warn(`[Abele] book places (${copy}) could not be read`, e)
      return null
    })
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const [main, backup] = await Promise.all([this.read('main'), this.read('backup')])
      const legacy = (await this.storage.legacy?.().catch((): (string | null)[] => [])) ?? []
      // Set in this session before the file was read: newer than anything in it.
      const set = this.places
      this.places = {}
      mergeInto(this.places, main)
      mergeInto(this.places, backup)
      for (const raw of legacy) mergeInto(this.places, parsePlaces(raw))
      mergeInto(this.places, set)
      this.legacyLeft = legacy.some((raw) => raw !== null)
      // The file lacks something the backup or the old copies hold: written into it.
      if (ahead(this.places, main) || this.legacyLeft) {
        this.dirty = true
        this.schedule()
      }
    })()
    return this.loaded
  }

  /**
   * Hears what another device put in the file, once it has arrived: each place newer than this
   * device's is taken, and the books it was for are said to whoever listens.
   */
  async refresh(): Promise<void> {
    await this.load()
    const previous = { ...this.places }
    const disk = await this.read('main')
    const took = mergeInto(this.places, followed(disk, this.moves))
    if (ahead(this.places, disk)) {
      this.dirty = true
      this.schedule()
    }
    if (took.length) {
      this.changed()
      const newer = took.filter((key) => (previous[key]?.at ?? -1) < this.places[key].at)
      if (newer.length) for (const listener of this.listeners) listener(newer)
    }
  }

  /** Told the books whose place came newer from another device. Returns what stops it. */
  onNewer(listener: (keys: string[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * The places moved to another file, with whatever it holds already: all of them written there
   * at once, and later ones too. A file that holds something other than places is left alone,
   * and the places stay where they were.
   * A file that cannot be written leaves them where they were too, and is thrown.
   */
  async moveTo(next: PlaceStorage): Promise<boolean> {
    await this.load()
    await this.flush()
    const raw = await next.read('main').catch((): null => null)
    const there = parsePlaces(raw)
    if (raw?.trim() && !there) return false
    const took = mergeInto(this.places, followed(there, this.moves))
    if (took.length) this.changed()
    const old = this.storage
    this.storage = next
    this.dirty = true
    await this.write()
    if (this.refused) {
      // Not there: they go on in the file they were in, which still holds them.
      this.storage = old
      this.dirty = true
      this.schedule()
      throw this.refused
    }
    return true
  }

  async get(key: string): Promise<BookPlace | null> {
    await this.load()
    return this.places[key] ?? null
  }

  /** Detached path index, retaining the winning key. */
  async snapshot(): Promise<Map<string, { key: string; place: BookPlace }>> {
    await this.load()
    const out = new Map<string, { key: string; place: BookPlace }>()
    for (const [key, place] of Object.entries(this.places)) {
      const known = out.get(place.path)
      if (!known || known.place.at < place.at)
        out.set(place.path, {
          key,
          place: { ...place, measure: place.measure && { ...place.measure } },
        })
    }
    return out
  }

  /** Records an open without pretending it was a page turn. */
  async opened(
    key: string,
    path: string,
    meta: { title?: string; author?: string }
  ): Promise<void> {
    await this.load()
    const known = this.places[key]
    this.places[key] = {
      cfi: '',
      fraction: 0,
      at: 0,
      ...known,
      ...nameChanged(known, path),
      path,
      openedAt: Date.now(),
      title: meta.title ?? known?.title,
      author: meta.author ?? known?.author,
    }
    this.dirty = true
    this.schedule()
    this.changed()
  }

  /** A measurement from the reader, including on a first open with no saved CFI. */
  async measured(
    key: string,
    path: string,
    measure: NonNullable<BookPlace['measure']>
  ): Promise<void> {
    await this.load()
    const known = this.places[key]
    if (
      known?.path === path &&
      known.measure?.kind === measure.kind &&
      known.measure.count === measure.count
    )
      return
    this.places[key] = {
      cfi: '',
      fraction: 0,
      at: 0,
      ...known,
      ...nameChanged(known, path),
      path,
      measure: { ...measure },
      measureAt: Math.max(Date.now(), (known?.measureAt ?? 0) + 1),
    }
    this.dirty = true
    this.schedule()
    this.changed()
  }

  /** Every book's place by the path the book had when it was last read: what the agent lists. */
  async byPath(): Promise<Map<string, BookPlace>> {
    await this.load()
    const out = new Map<string, BookPlace>()
    for (const place of Object.values(this.places)) {
      const known = out.get(place.path)
      if (!known || known.at < place.at) out.set(place.path, { ...place })
    }
    return out
  }

  /**
   * The book is at `place` now. The same page again — the view laid out anew, the tab gone where
   * another device left it — keeps its time: stamped now, it would reach the other device as
   * newer than where that one has read on to.
   */
  async set(key: string, place: Omit<BookPlace, 'at'>): Promise<void> {
    await this.load()
    const known = this.places[key]
    const moved = !known || known.cfi !== place.cfi || known.path !== place.path
    const measured = place.measure && !sameMeasure(known?.measure, place.measure)
    if (!moved && !measured) return
    this.places[key] = {
      ...known,
      ...nameChanged(known, place.path),
      ...place,
      at: moved ? Date.now() : known!.at,
    }
    // Relocating without a measurement must not erase one cached earlier.
    if (!place.measure && known?.measure) this.places[key].measure = { ...known.measure }
    if (measured) this.places[key].measureAt = Math.max(Date.now(), (known?.measureAt ?? 0) + 1)
    this.dirty = true
    this.schedule()
    this.changed()
  }

  /**
   * The same reading on other words: the page was laid out anew at a share of its chapter. Kept
   * only while the place is still `was`, and as good as at its time, so that a page read on
   * another device since stays the newer one.
   */
  async laidOut(key: string, was: string, place: Pick<BookPlace, 'cfi' | 'fraction'>) {
    await this.load()
    const known = this.places[key]
    if (!known || known.cfi !== was || known.cfi === place.cfi) return
    this.places[key] = { ...known, ...place, at: known.at + 1 }
    this.dirty = true
    this.schedule()
    this.changed()
  }

  /** A file was renamed: a book kept under its path moves with it. */
  async renamed(oldPath: string, newPath: string): Promise<void> {
    const at = Date.now()
    await this.load()
    this.moves.push({ from: oldPath, to: newPath, at })
    let changed = false
    for (const [key, place] of Object.entries(this.places)) {
      if (place.path !== oldPath) continue
      Object.assign(place, nameChanged(place, newPath), { path: newPath })
      if (key === `path:${oldPath}`) {
        delete this.places[key]
        this.places[`path:${newPath}`] = place
      }
      changed = true
    }
    if (changed) {
      this.dirty = true
      this.schedule()
      this.changed()
    }
  }

  private schedule(): void {
    if (this.timer) window.clearTimeout(this.timer)
    this.timer = window.setTimeout((): void => void this.flush(), this.delayMs)
  }

  /**
   * Writes now whatever is waiting; what a closing tab calls. Before the places have been read
   * there is nothing to write — and writing then would put an empty list over the file, which is
   * how a tab restored at startup, closing what it showed before opening its book, lost every
   * place.
   */
  flush(): Promise<void> {
    if (this.timer) window.clearTimeout(this.timer)
    this.timer = null
    if (!this.loaded) return this.pending
    return this.loaded.then(() => this.write())
  }

  /**
   * Flushes whenever the app is hidden or its page goes away: a phone often stops an app in the
   * background without it ever hearing that it quits. Returns what stops it.
   */
  flushWhenHidden(win: Window): () => void {
    const onHide = () => {
      if (win.document.visibilityState === 'hidden') void this.flush()
    }
    const onPageHide = (): void => void this.flush()
    win.document.addEventListener('visibilitychange', onHide)
    win.addEventListener('pagehide', onPageHide)
    return () => {
      win.document.removeEventListener('visibilitychange', onHide)
      win.removeEventListener('pagehide', onPageHide)
    }
  }

  /** All the places to write, with what another device wrote since this one last read the file. */
  private async folded(storage: PlaceStorage): Promise<string> {
    const disk = await this.read('main', storage)
    const previous = { ...this.places }
    const took = mergeInto(this.places, followed(disk, this.moves))
    if (took.length) {
      this.changed()
      const newer = took.filter((key) => (previous[key]?.at ?? -1) < this.places[key].at)
      if (newer.length) for (const listener of this.listeners) listener(newer)
    }
    const entries = Object.entries(this.places).sort((a, b) => b[1].at - a[1].at)
    this.places = Object.fromEntries(entries.slice(0, MAX_PLACES))
    if (entries.length > MAX_PLACES) this.changed()
    return JSON.stringify(this.places)
  }

  /**
   * Writes the places if one changed since the last write — never otherwise, so quitting,
   * reloading or hiding the app, which all flush, touch the file only when there is news.
   */
  private write(): Promise<void> {
    if (!this.dirty) return this.pending
    this.dirty = false
    const storage = this.storage
    this.pending = this.pending
      .then(async () => {
        await storage.write(await this.folded(storage), 'backup')
        // Read once more: a place synced in while the backup was written would be lost under this.
        await storage.write(await this.folded(storage), 'main')
        this.refused = null
        if (this.legacyLeft) {
          this.legacyLeft = false
          await storage.dropLegacy?.()
        }
      })
      .catch((e) => {
        this.dirty = true
        this.refused = e instanceof Error ? e : new Error(String(e))
        console.warn('[Abele] book places could not be saved', e)
      })
    return this.pending
  }
}
