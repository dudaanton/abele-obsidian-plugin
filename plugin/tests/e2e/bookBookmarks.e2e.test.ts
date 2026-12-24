import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * Bookmarks in the running app: the bookmark under the page marks the page and fills, the
 * Bookmarks tab of the side panel lists it and goes back to it, a bigger text size keeps it on the
 * words it was made on, the file in the vault holds it, another device's removal arriving in that
 * file takes it away, a PDF page is marked with its words, and the agent sees them.
 *
 * Then on a phone (390×844 under `emulateMobile`): the bar with the bookmark and the list in the
 * drawer, measured and photographed to `/tmp/abele-phone/bookmarks-*.png` — look at them.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  phoneEntry,
  reloadApp,
  runCli,
} from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { buildRichEpub } from '../fixtures/books/richBook'
import { buildLongPdf } from '../fixtures/books/pdfFixture'
import { shotDir } from './helpers/shots'
import { until, WAIT_PRELUDE } from './helpers/wait'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele reader bookmarks e2e'
const BOOK = `${DIR}/rich.epub`
// A book of its own: bookmarks and places follow the identifier, which other files' copies share.
const BOOK_ID = `urn:uuid:${randomUUID()}`
const PDF = `${DIR}/long.pdf`
const SHOTS = shotDir('abele-phone')

const PRELUDE = `
  ${WAIT_PRELUDE}
  const cfg = window.__abeleTest.AbeleConfig.getInstance()
  const placesFile = cfg.reader?.placesPath || 'abele-book-places.json'
  const marksFile = placesFile.includes('/') ? placesFile.slice(0, placesFile.lastIndexOf('/')) + '/abele-book-bookmarks.json' : 'abele-book-bookmarks.json'
  const savedMarks = async () => (await app.vault.adapter.exists(marksFile)) ? JSON.parse(await app.vault.adapter.read(marksFile)) : {}
  const tools = Object.fromEntries(window.__abeleTest.createBookTools().map((t) => [t.name, t]))
  const call = async (name, params = {}) => (await tools[name].execute('t', params)).content.map((c) => c.text).join('')
  const open = async (path) => {
    for (const l of app.workspace.getLeavesOfType('abele-book')) l.detach()
    let leaf
    try { leaf = (${createFixtureTab})(app.workspace) } catch { leaf = app.workspace.createLeafInParent(app.workspace.rootSplit, 0) }
    await leaf.setViewState({ type: 'abele-book', state: { file: path }, active: true })
    const view = leaf.view
    if (!await until(() => view.model?.status === 'ready' && view.bookmarks && view.engine?.lastLocation?.cfi &&
      button(view)?.getBoundingClientRect().width > 0)) throw new Error('reader bookmarks did not become ready')
    return { leaf, view }
  }
  /** The book without a bookmark. They are read a moment after it opens: taken away before that, none are. */
  const unmarked = async (view) => {
    await view.bookmarks.load()
    for (const b of view.model.bookmarks) await view.bookmarks.remove(b)
    if (!await until(() => view.model.bookmarks.length === 0 && filled(view) === false)) throw new Error('the bookmarks of the book did not go')
  }
  const button = (view) => view.contentEl.querySelector('.abele-book-reader__bookmark')
  const press = async (view) => {
    const before = filled(view)
    button(view).click()
    if (!await until(() => filled(view) !== null && filled(view) !== before))
      throw new Error('bookmark button did not toggle')
  }
  const filled = (view) => button(view)?.classList.contains('abele-obsidian-icon_active') ?? null
  const chapterAt = async (view, index) => {
    const href = view.model.toc[index].href
    await view.engine.goTo(href)
    if (!await until(() => view.model.currentHref === href && view.engine.lastLocation?.cfi))
      throw new Error('reader did not reach chapter ' + (index + 1))
  }
  const fontSize = (view) => {
    const doc = view.engine.renderer.getContents()[0].doc
    return parseFloat(doc.defaultView.getComputedStyle(doc.documentElement).fontSize)
  }
  const marksWritten = async (view, key) => {
    if (!await until(async () => {
      const live = Object.values((await savedMarks())[key] ?? {}).filter(mark => !mark.deleted)
      return live.length === view.model.bookmarks.length && view.model.bookmarks.every(mark =>
        live.some(saved => saved.id === mark.id && saved.cfi === mark.cfi))
    })) throw new Error('bookmarks were not written')
  }
  const shoot = async (name) => {
    const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
    if (img) { require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true }); require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/bookmarks-' + name + '.png', img.toPNG()) }
  }
`

// Poll the probe so native-input admission and rendering do not share one eval deadline.
const run = async <T>(body: string): Promise<T> =>
  JSON.parse(
    await evalLong(
      `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String(e) + '\\n' + String((e && e.stack) || '') } }
    })()`,
      120_000
    )
  ) as T

const setWindowSize = async (width: number, height: number): Promise<void> => {
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  if (
    !(await until(() => evalJson<boolean>(`innerWidth === ${width} && innerHeight === ${height}`)))
  )
    throw new Error('viewport did not reach the requested size')
}

const reload = async (how: string): Promise<void> => {
  await reloadApp(how)
  runCli(['dev:debug', 'on'], 30_000)
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWebContents().setBackgroundThrottling(false); return 'ok' })()`
  )
}

describe.skipIf(!available)('bookmarks in the reader', () => {
  let savedReader: unknown = null
  // Kept here, not on the app's window: the phone part reloads the app, and it was lost with it.
  let savedFiles: Record<string, string | null> = {}

  beforeAll(() => {
    const files = {
      'rich.epub': Buffer.from(buildRichEpub(BOOK_ID)).toString('base64'),
      'long.pdf': Buffer.from(buildLongPdf(12)).toString('base64'),
    }
    savedReader = evalJson<unknown>('window.__abeleTest.AbeleConfig.getInstance().reader')
    savedFiles = evalAsync<Record<string, string | null>>(
      `(async () => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
        const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (old) await app.vault.delete(old, true)
        await app.vault.createFolder(${JSON.stringify(DIR)})
        for (const [name, data] of Object.entries(${JSON.stringify(files)})) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          await app.vault.createBinary(${JSON.stringify(DIR)} + '/' + name, bytes.buffer)
        }
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        // The places and bookmarks files are the vault's; they are put back as they were.
        const places = cfg.reader?.placesPath || 'abele-book-places.json'
        const marks = (places.includes('/') ? places.slice(0, places.lastIndexOf('/')) + '/' : '') + 'abele-book-bookmarks.json'
        const files = {}
        for (const f of [places, marks])
          files[f] = (await app.vault.adapter.exists(f)) ? await app.vault.adapter.read(f) : null
        cfg.reader = { ...cfg.reader, flow: 'paginated', fontSize: 100 }
        await cfg.saveSettings()
        return files
      })()`,
      60_000
    )
  }, 120_000)

  afterAll(() => {
    evalRaw(
      `(async () => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = ${JSON.stringify(savedReader)}
        await cfg.saveSettings()
        const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (dir) await app.vault.delete(dir, true)
        // The fixture vault holds nothing of the tests' own afterwards. Longer than the reader
        // waits before it writes either file, so nothing of ours comes after.
        await new Promise((r) => setTimeout(r, 1500))
        for (const [f, text] of Object.entries(${JSON.stringify(savedFiles)}))
          if (text !== null) await app.vault.adapter.write(f, text)
          else if (await app.vault.adapter.exists(f)) await app.vault.adapter.remove(f)
        return 'ok'
      })()`,
      60_000
    )
  }, 60_000)

  it('marks a page, lists it, goes back to it, keeps it through a bigger text, and a removal from another device takes it away', async () => {
    const r = await run<{
      error?: string
      before?: boolean | null
      after?: boolean | null
      turned?: boolean | null
      rows?: { label: string; text: string; active: boolean }[]
      back?: boolean | null
      bigger?: boolean | null
      file?: { cfi: string; label: string }[]
      views?: string
      gone?: number
      unfilled?: boolean | null
    }>(`
      const { leaf, view } = await open(${JSON.stringify(BOOK)})
      const key = 'id:' + ${JSON.stringify(BOOK_ID)}
      await unmarked(view)
      await chapterAt(view, 2)
      const before = filled(view)
      await press(view)
      const after = filled(view)
      const firstPage = view.engine.lastLocation.cfi
      await view.engine.renderer.next()
      await until(() => view.engine.lastLocation.cfi !== firstPage && filled(view) === false)
      const turned = filled(view)
      view.model.panelTab = 'bookmarks'; view.model.panel = true
      await until(() => view.contentEl.querySelectorAll('.abele-book-bookmarks__item').length === 1)
      const rows = [...view.contentEl.querySelectorAll('.abele-book-bookmarks__item')].map((el) => ({
        label: el.querySelector('.abele-book-bookmarks__label')?.textContent ?? '',
        text: el.querySelector('.abele-book-bookmarks__text')?.textContent ?? '',
        active: el.classList.contains('is-active'),
      }))
      view.contentEl.querySelector('.abele-book-bookmarks__item').click()
      await until(() => filled(view) === true)
      const back = filled(view)
      const initialFont = fontSize(view)
      cfg.reader = { ...cfg.reader, fontSize: 150 }; cfg.version.value++
      if (!await until(() => Math.abs(fontSize(view) - initialFont * 1.5) < 0.1))
        throw new Error('reader text did not grow to 150 percent')
      await view.bookmarks.go(view.model.bookmarks[0])
      await until(() => filled(view) === true)
      const bigger = filled(view)
      await marksWritten(view, key)
      const file = Object.values((await savedMarks())[key] ?? {}).filter((b) => !b.deleted)
      // The tools answer to the chat's scope; for the call it reaches the whole vault.
      const scope = window.__abeleTest.ScopeResolver.getInstance()
      const full = scope.fullVaultAccess.value
      scope.setFullVaultAccess(true)
      const views = await call('book_views').finally(() => scope.setFullVaultAccess(full))
      // Removed on another device: its copy arrives on disk, as a sync writes it.
      const all = await savedMarks()
      for (const b of Object.values(all[key])) { b.deleted = true; b.at = Date.now() + 1000 }
      require('fs').writeFileSync(require('path').join(app.vault.adapter.getBasePath(), marksFile), JSON.stringify(all))
      await until(() => view.model.bookmarks.length === 0, 10000)
      const gone = view.model.bookmarks.length
      const unfilled = filled(view)
      cfg.reader = { ...cfg.reader, fontSize: 100 }; cfg.version.value++
      await until(() => Math.abs(fontSize(view) - initialFont) < 0.1)
      leaf.detach()
      return { before, after, turned, rows, back, bigger, file, views, gone, unfilled }
    `)
    expect(r.error).toBeUndefined()
    expect([r.before, r.after, r.turned]).toEqual([false, true, false])
    expect(r.rows).toHaveLength(1)
    expect(r.rows![0].label).toMatch(/^Chapter 3/)
    expect(r.rows![0].text.length).toBeGreaterThan(10)
    expect(r.rows![0].active).toBe(false)
    expect(r.back).toBe(true)
    expect(r.bigger).toBe(true)
    expect(r.file).toHaveLength(1)
    expect(r.file![0].cfi).toMatch(/^epubcfi\(\/6\/6!/)
    expect(r.views).toMatch(
      /Bookmarks: 1\n {3}- \[\[rich\.epub#cfi=.*\|Chapter 3.*\]\] \(this page\)/
    )
    expect(r.gone).toBe(0)
    expect(r.unfilled).toBe(false)
  })

  it('marks a PDF page with its words, and knows it again', async () => {
    const r = await run<{
      error?: string
      label?: string
      text?: string
      there?: boolean | null
      elsewhere?: boolean | null
      again?: boolean | null
    }>(`
      const { leaf, view } = await open(${JSON.stringify(PDF)})
      await unmarked(view)
      await view.engine.goTo(4)
      if (!await until(() => view.model.chapter?.startsWith('Page 5 of 12') && filled(view) === false))
        throw new Error('page 5 did not come without a bookmark: ' + view.model.chapter)
      await press(view)
      await until(() => view.model.bookmarks.length === 1, 5000)
      const [b] = view.model.bookmarks
      const there = filled(view)
      await view.engine.goTo(8)
      await until(() => view.model.chapter?.startsWith('Page 9 of 12') && filled(view) === false)
      const elsewhere = filled(view)
      await view.bookmarks.go(b)
      await until(() => view.model.chapter?.startsWith('Page 5 of 12') && filled(view) === true)
      const again = filled(view)
      await press(view)
      leaf.detach()
      return { label: b.label, text: b.text, there, elsewhere, again }
    `)
    expect(r.error).toBeUndefined()
    expect(r.label).toMatch(/^Page 5 of 12/)
    expect(r.text).toMatch(/\w+/)
    expect([r.there, r.elsewhere, r.again]).toEqual([true, false, true])
  })

  describe('on a phone', () => {
    let size: [number, number] = [0, 0]

    beforeAll(async () => {
      size = evalJson<[number, number]>(
        `require('@electron/remote').getCurrentWindow().getContentSize()`
      )
      await reload(phoneEntry(390, 844))
    }, 240_000)

    afterAll(async () => {
      try {
        if (size[0]) await setWindowSize(size[0], size[1])
      } finally {
        await reload('app.emulateMobile(false)')
      }
    }, 180_000)

    it('the bookmark sits in the line under the page, and the list fits the drawer', async () => {
      const r = await run<{
        error?: string
        phone?: boolean
        button?: { left: number; right: number; top: number; bottom: number }
        screen?: { width: number; height: number }
        tabs?: {
          right: number
          left: number
          label: string
          rows: number
          strip: { left: number; right: number }
        }
        drawer?: { left: number; right: number }
        rows?: { left: number; right: number }[]
      }>(`
        const { leaf, view } = await open(${JSON.stringify(BOOK)})
        await unmarked(view)
        await chapterAt(view, 1)
        await press(view)
        await chapterAt(view, 2)
        await press(view)
        await shoot('button')
        const rect = (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom) } }
        const button = rect(view.contentEl.querySelector('.abele-book-reader__bookmark'))
        view.model.panelTab = 'bookmarks'; view.model.panel = true
        if (!await until(() => {
          const active = view.contentEl.querySelector('.abele-book-reader__panel-head .abele-book-reader__panel-tab[aria-selected="true"]')
          if (!active || active.getAttribute('aria-label') !== 'Bookmarks') return false
          const tab = active.getBoundingClientRect(), strip = active.parentElement.getBoundingClientRect()
          return view.contentEl.querySelectorAll('.abele-book-bookmarks__item').length === 2 &&
            tab.width > 0 && tab.left >= strip.left && tab.right <= strip.right
        })) throw new Error('bookmark drawer did not become ready')
        await shoot('list')
        const drawer = rect(view.contentEl.querySelector('.abele-book-reader__panel'))
        const tabEls = [...view.contentEl.querySelectorAll('.abele-book-reader__panel-head .abele-book-reader__panel-tab')]
        const active = view.contentEl.querySelector('.abele-book-reader__panel-head .abele-book-reader__panel-tab[aria-selected="true"]')
        const s = active.parentElement
        const strip = { ...rect(s), sw: s.scrollWidth, cw: s.clientWidth, sl: s.scrollLeft, head: rect(s.parentElement), css: getComputedStyle(s).overflowX + ' ' + getComputedStyle(s).flex }
        const tabs = { right: rect(active).right, left: rect(active).left, label: active.getAttribute('aria-label'), rows: new Set(tabEls.map((t) => rect(t).top)).size, strip }
        const rows = [...view.contentEl.querySelectorAll('.abele-book-bookmarks__item')].map(rect)
        view.model.panel = false
        await until(() => !view.contentEl.querySelector('.abele-book-reader__panel'))
        await unmarked(view)
        await marksWritten(view, 'id:' + ${JSON.stringify(BOOK_ID)})
        leaf.detach()
        return { phone: document.body.classList.contains('is-phone'), button, screen: { width: innerWidth, height: innerHeight }, tabs, drawer, rows }
      `)
      expect(r.error).toBeUndefined()
      expect(r.phone).toBe(true)
      expect(r.button!.left).toBeGreaterThanOrEqual(0)
      expect(r.button!.right).toBeLessThanOrEqual(r.screen!.width)
      expect(r.button!.bottom).toBeLessThanOrEqual(r.screen!.height)
      // The row of tab glyphs fits on one line on a phone; the tab showing is in view.
      expect(r.tabs!.label).toBe('Bookmarks')
      expect(r.tabs!.rows).toBe(1)
      expect(r.tabs!.left).toBeGreaterThanOrEqual(r.tabs!.strip.left)
      expect(r.tabs!.right).toBeLessThanOrEqual(r.tabs!.strip.right)
      expect(r.rows).toHaveLength(2)
      for (const row of r.rows!) {
        expect(row.left).toBeGreaterThanOrEqual(r.drawer!.left)
        expect(row.right).toBeLessThanOrEqual(r.drawer!.right)
      }
    })
  })
})
