/**
 * A book tab over the life of one book (`src/reader/BookView.ts`): what it keeps following when
 * the book is renamed, and what it leaves behind when it is closed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileView, TFile, type Plugin } from 'obsidian'
import { buildFakeVault, type FakeApp } from '../helpers/fakeVault'
import { deferred } from '../helpers/deferred'
import { trackMigration } from '../helpers/migrateView'
import { configureAbele } from '../helpers/testEnv'
import { BookView } from '@/reader/BookView'
import { bookPlaces, initBookPlaces } from '@/reader/places'
import { bookBookmarks, initBookBookmarks } from '@/reader/bookmarkFiles'
import { openVaultBook } from '@/reader/vaultBook'
import type { NotesPlace } from '@/reader/companion'

vi.mock('@/vendor/foliate-js/view.js', () => ({}))
vi.mock('@/reader/vaultBook', () => ({ openVaultBook: vi.fn() }))
vi.mock('@/sync/external/fileAccess', () => ({ prepareExternalFile: async () => {} }))
vi.mock('@/reader/bookLinkedNotes', () => ({ linkedNotesFor: () => ({ stop: () => {} }) }))
vi.mock('@/reader/vocab/bookVocab', () => ({ vocabFor: () => ({ stop: () => {} }) }))

const OLD = 'Papers/Paper.pdf'
const NEW = 'Shelf/Essay.pdf'

// What Obsidian's own file view does of these is nothing a book tab needs here.
Object.assign(FileView.prototype, { onUnloadFile: async () => {}, setEphemeralState: () => {} })

let app: FakeApp
let unload: (() => void)[] = []

/** The engine as the tab uses it, each opened book with one of its own. */
function fakeReader(init: () => Promise<void> = async () => {}) {
  const renderer = Object.assign(document.createElement('div'), { getContents: () => [] as [] })
  return Object.assign(document.createElement('div'), {
    renderer,
    isFixedLayout: true,
    history: Object.assign(new EventTarget(), { canGoBack: false, canGoForward: false }),
    book: { sections: [{}, {}, {}] },
    lastLocation: { cfi: 'epubcfi(/6/2)', index: 0 },
    open: async () => {},
    init: vi.fn(init),
    goTo: vi.fn(async () => {}),
    close: vi.fn(),
    clearSearch: () => {},
  })
}

interface Inner {
  resolveStage(el: HTMLElement): void
  stage: HTMLElement
  onRelocate(detail: unknown): void
}

function tab(...readers: ReturnType<typeof fakeReader>[]) {
  const view = new BookView({} as never)
  Object.assign(view, { app, contentEl: view.containerEl.children[1] })
  const stage = document.createElement('div')
  Object.defineProperty(stage, 'createEl', { value: () => stage.appendChild(readers.shift()) })
  const inner = view as unknown as Inner
  inner.stage = stage
  inner.resolveStage(stage)
  return {
    view,
    show: async (path: string) => {
      const file = app.vault.getAbstractFileByPath(path) as TFile
      view.file = file
      await (view as unknown as { show(f: TFile): Promise<void> }).show(file)
    },
    turn: (n: number) =>
      inner.onRelocate({
        cfi: `epubcfi(/6/${n})`,
        fraction: n / 10,
        section: { current: 0, total: 3 },
      }),
    close: () => view.onUnloadFile(view.file),
  }
}

beforeEach(async () => {
  configureAbele()
  app = buildFakeVault([{ path: OLD }, { path: 'Papers/Other.pdf' }])
  Object.assign(app.workspace, { getActiveViewOfType: (): null => null })
  await app.vault.adapter.mkdir('.obsidian/plugins/sample')
  const plugin = {
    app,
    manifest: { dir: '.obsidian/plugins/sample' },
    registerEvent: () => {},
    register: (fn: () => void) => unload.push(fn),
  } as unknown as Plugin
  initBookPlaces(plugin)
  initBookBookmarks(plugin)
  vi.mocked(openVaultBook).mockImplementation(
    async () =>
      ({
        book: { sections: [{}, {}, {}], metadata: {}, pageEvents: new EventTarget() },
        destroy: () => {},
      }) as never
  )
})
afterEach(async () => {
  await bookPlaces().flush()
  await bookBookmarks().flush()
  for (const fn of unload.splice(0)) fn()
})

/** The book renamed as the plugin hears it: its stores first, then the tab. */
async function rename(to: string) {
  const file = app.vault.getAbstractFileByPath(OLD) as TFile
  await app.vault.rename(file, to)
  void bookPlaces().renamed(OLD, to)
  void bookBookmarks().renamed(OLD, to)
  app.emit('vault', 'rename', file, OLD)
  await vi.waitFor(async () => expect(await bookPlaces().get(`path:${OLD}`)).toBeNull())
}

describe('a book renamed while it is open', () => {
  it('keeps its place, its bookmarks and what other devices say of it under its new name', async () => {
    const reader = fakeReader()
    const { view, show, turn } = tab(reader)
    view.onload()
    await show(OLD)
    turn(4)
    await view.bookmarks.toggle()
    await vi.waitFor(() => expect(view.model.bookmarks).toHaveLength(1))
    await rename(NEW)
    expect(view.model.key).toBe(`path:${NEW}`)
    await vi.waitFor(() => expect(view.model.bookmarks).toHaveLength(1))

    reader.lastLocation = { cfi: 'epubcfi(/6/8)', index: 2 }
    turn(8)
    await view.bookmarks.toggle()
    await vi.waitFor(async () =>
      expect((await bookPlaces().get(`path:${NEW}`))?.cfi).toBe('epubcfi(/6/8)')
    )
    expect(await bookPlaces().get(`path:${OLD}`)).toBeNull()
    expect(await bookBookmarks().list(`path:${NEW}`)).toHaveLength(2)
    expect(await bookBookmarks().list(`path:${OLD}`)).toEqual([])
    view.unload()
  })

  it('keeps the zoom it was left at', async () => {
    const { view, show } = tab(fakeReader())
    view.onload()
    await show(OLD)
    view.pdfZoom.set('fit-page', (s) => s)
    await rename(NEW)
    view.pdfZoom.set('fit-width', (s) => s)
    const saved = JSON.parse(app.loadLocalStorage('abele-pdf-zoom') as string) as object
    expect(saved).toEqual({ [`path:${NEW}`]: 'fit-width' })
    view.unload()
  })

  it('stays as it is when another book is renamed, or when it is known by its identifier', async () => {
    vi.mocked(openVaultBook).mockResolvedValue({
      book: {
        sections: [{}],
        metadata: { identifier: 'sample-id' },
        pageEvents: new EventTarget(),
      },
      destroy: () => {},
    } as never)
    const { view, show } = tab(fakeReader())
    view.onload()
    await show(OLD)
    const { bookmarks } = view
    app.emit('vault', 'rename', app.vault.getAbstractFileByPath('Papers/Other.pdf'), 'x.pdf')
    await rename(NEW).catch(() => {})
    expect(view.model.key).toBe('id:sample-id')
    expect(view.bookmarks).toBe(bookmarks)
    view.unload()
  })
})

describe('a book closed while it opens', () => {
  it.each(['place', 'link'] as const)('leaves nothing listening, at its %s', async (at) => {
    const listening = vi.spyOn(bookPlaces(), 'onNewer')
    const held = deferred()
    const reader = fakeReader(at === 'place' ? () => held.promise : undefined)
    if (at === 'link') reader.goTo.mockImplementation(() => held.promise)
    const { view, show, close } = tab(reader)
    if (at === 'link') view.setEphemeralState({ subpath: '#page=2' })
    const showing = show(OLD)
    await vi.waitFor(() => expect(at === 'place' ? reader.init : reader.goTo).toHaveBeenCalled())
    const before = listening.mock.calls.length
    await close()
    held.resolve()
    await showing
    expect(listening.mock.calls.length).toBe(before)
    expect(view.model.status).toBe('loading')
    expect((view as unknown as { follow: unknown }).follow).toBeNull()
  })
})

describe('ink drawn just before the tab closes', () => {
  it('has its callout put in the note this book’s highlights go to', async () => {
    const { view, show, close } = tab(fakeReader())
    await show(OLD)
    const shared: NotesPlace = {
      title: 'Paper',
      author: '',
      target: { to: 'note', path: 'Notes/Shared.md', template: '', alsoIn: [] },
    }
    vi.spyOn(view.reading, 'where').mockReturnValue(shared)
    const a = app as unknown as Record<'fileManager' | 'metadataCache', Record<string, unknown>>
    a.fileManager.generateMarkdownLink = (f: TFile) => `[[${f.path}]]`
    a.metadataCache.fileToLinktext = (f: TFile) => f.path
    const ink = view.ink
    const inner = ink as unknown as {
      pages: Map<number, unknown>
      add(index: number, stroke: unknown): void
    }
    inner.pages.set(0, { width: 600, height: 800, strokes: [] })
    inner.add(0, { tool: 'pen', color: 'black', size: 2, points: [1, 2, 0.5] })
    await close()
    await ink.flush()
    const note = app.vault.getAbstractFileByPath('Notes/Shared.md') as TFile
    expect(note && (await app.vault.read(note))).toContain('[!ink]')
    expect(app.vault.getAbstractFileByPath('Papers/Paper highlights.md')).toBeNull()
  })
})

describe('the place kept of a book', () => {
  const jump = (view: unknown, detail: Record<string, unknown>) =>
    (view as Inner).onRelocate({ section: { current: 0, total: 3 }, ...detail })

  it('is where a jump went, not the top of the page it is on, and stays when laid out anew', async () => {
    const { view, show } = tab(fakeReader())
    await show(OLD)
    jump(view, {
      reason: 'navigation',
      cfi: 'epubcfi(/6/4)',
      placeCFI: 'epubcfi(/6/6)',
      fraction: 0.5,
    })
    const kept = async () => (await bookPlaces().get(`path:${OLD}`))?.cfi
    await vi.waitFor(async () => expect(await kept()).toBe('epubcfi(/6/6)'))
    jump(view, { reason: 'anchor', cfi: 'epubcfi(/6/2)', fraction: 0.4 })
    await Promise.resolve()
    expect(await kept()).toBe('epubcfi(/6/6)')
    view.unload()
  })

  it('is the page shown after a new layout, when gone to by how far in it is', async () => {
    const { view, show } = tab(fakeReader())
    await show(OLD)
    const place = () => bookPlaces().get(`path:${OLD}`)
    // The slider, or a page turned back into the end of a chapter.
    jump(view, { reason: 'navigation', cfi: 'epubcfi(/6/4)', fraction: 0.5 })
    await vi.waitFor(async () => expect((await place())?.cfi).toBe('epubcfi(/6/4)'))
    const { at } = (await place())!
    jump(view, { reason: 'anchor', byShare: true, cfi: 'epubcfi(/6/6)', fraction: 0.6 })
    jump(view, { reason: 'anchor', byShare: true, cfi: 'epubcfi(/6/8)', fraction: 0.6 })
    await vi.waitFor(async () => expect((await place())?.cfi).toBe('epubcfi(/6/8)'))
    // Not reading: another device that read on meanwhile is still the newer one.
    expect((await place())!.at - at).toBeLessThan(10)
    view.unload()
  })

  it('is left alone by a new layout once another device has moved it', async () => {
    const { view, show } = tab(fakeReader())
    await show(OLD)
    const kept = async () => (await bookPlaces().get(`path:${OLD}`))?.cfi
    jump(view, { reason: 'navigation', cfi: 'epubcfi(/6/4)', fraction: 0.5 })
    await vi.waitFor(async () => expect(await kept()).toBe('epubcfi(/6/4)'))
    await bookPlaces().set(`path:${OLD}`, { cfi: 'epubcfi(/6/20)', fraction: 0.9, path: OLD })
    jump(view, { reason: 'anchor', byShare: true, cfi: 'epubcfi(/6/6)', fraction: 0.6 })
    await new Promise((resolve) => setTimeout(resolve))
    expect(await kept()).toBe('epubcfi(/6/20)')
    view.unload()
  })

  it('is where the person went in a book that could not be opened at its place', async () => {
    await bookPlaces().set(`path:${OLD}`, { cfi: 'epubcfi(/6/18)', fraction: 0.9, path: OLD })
    const reader = Object.assign(fakeReader(), {
      resolveNavigation: (): undefined => undefined,
      goToFraction: async () => {
        throw new Error('not readable')
      },
    })
    const { view, show } = tab(reader)
    await show(OLD)
    const kept = async () => (await bookPlaces().get(`path:${OLD}`))?.cfi
    jump(view, { reason: 'page', cfi: 'epubcfi(/6/4)', fraction: 0.2 })
    await Promise.resolve()
    expect(await kept()).toBe('epubcfi(/6/18)')
    // The engine says the page first and that it was gone to after it.
    const there = { reason: 'navigation', cfi: 'epubcfi(/6/6)', fraction: 0.3 }
    reader.lastLocation = there as never
    jump(view, there)
    reader.history.dispatchEvent(new Event('index-change'))
    await vi.waitFor(async () => expect(await kept()).toBe('epubcfi(/6/6)'))
    view.unload()
  })
})

describe('a book moved to another window', () => {
  it('hears its page keys there, and no longer in the window it left', async () => {
    const migration = trackMigration()
    const frame = document.body.appendChild(document.createElement('iframe'))
    const second = frame.contentWindow!
    const { view } = tab(fakeReader())
    const heard = (win: Window) => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      const asked = vi.spyOn(view as unknown as { zenEsc(e: KeyboardEvent): boolean }, 'zenEsc')
      win.document.body.dispatchEvent(event)
      const count = asked.mock.calls.length
      asked.mockRestore()
      return count
    }
    Object.assign(app.workspace, { getActiveViewOfType: () => view })
    try {
      document.body.append(view.containerEl)
      const stops: (() => void)[] = []
      vi.spyOn(view, 'register').mockImplementation((stop) => void stops.push(stop))
      view.onload()
      expect(heard(window)).toBe(1)
      migration.move(view.containerEl, second)
      expect(heard(second)).toBe(1)
      expect(heard(window)).toBe(0)
      stops.forEach((stop) => stop())
      expect(heard(second)).toBe(0)
    } finally {
      view.containerEl.remove()
      frame.remove()
      migration.restore()
    }
  })
})
