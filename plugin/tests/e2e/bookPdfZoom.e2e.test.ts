import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * Zooming a PDF in the running app, through the app's own input (the DevTools protocol): Ctrl with
 * the wheel and a two-finger pinch keep the place under the pointer or the fingers where it was;
 * the page is drawn again sharp at its new size, its words (the text layer) over the same place of
 * it; the buttons under the page step and fit; the zoom is kept for the book when it is opened
 * again. While drawing, two fingers zoom rather than draw or move, ink already drawn stays on its
 * words, and a stroke drawn after the zoom lands where the pen went. Pages turned one at a time
 * zoom too, and a page wider than the screen scrolls from its left edge.
 *
 * A picture of the zoomed page and its line goes to `/tmp/abele-phone/zoom-desktop.png`; the line
 * on a phone is measured and pictured by `bookPdfInk.e2e.test.ts`.
 *
 * What cannot be checked here: an iPad's own touches, its memory, how smooth it is under a real
 * hand. The touches here are Chromium's.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  hasTestApi,
  isObsidianRunning,
  evalRaw,
  evalJson,
  evalLong,
  runCli,
} from './helpers/obsidianCli'
import { buildLongPdf } from '../fixtures/books/pdfFixture'
import { shotDir } from './helpers/shots'
import { WAIT_PRELUDE } from './helpers/wait'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele reader zoom e2e'
const PDF = `${DIR}/long.pdf`

const PRELUDE = `
  ${WAIT_PRELUDE}
  const ready = async (fn, label) => {
    const value = await until(fn)
    if (!value) throw Error('Timed out: ' + label)
    return value
  }
  const pageReady = async (view, index = R(view).index) => {
    let previous = ''
    return ready(() => {
      if (R(view).index !== index) return false
      const doc = page(view, index), image = doc?.querySelector('#canvas img')
      if (!image?.complete || !image.naturalWidth) return false
      const f = frame(doc)
      if (!f.width || !f.height) return false
      const position = JSON.stringify([f.left, f.top, f.width, f.height])
      const stable = position === previous
      previous = position
      return stable && doc
    }, 'PDF page image and layout')
  }
  const go = async (view, index) => {
    await view.engine.goTo(index)
    return pageReady(view, index)
  }
  const zoomReady = async (view, applied) => {
    await ready(applied, 'PDF zoom applied')
    await pageReady(view)
    // The drawing toolbar replaces the zoom controls while ink is on.
    if (!view.model.ink.on)
      await ready(() => q(view, '.abele-book-reader__zoom')?.textContent.trim() === Math.round(R(view).scale * 100) + '%', 'PDF zoom label')
  }
  const reset = async (view) => {
    view.zoom('reset')
    await zoomReady(view, () => view.pdfZoom.value === null && R(view).getAttribute('zoom') === view.pdfZoom.zoom)
  }
  const cdp = require('@electron/remote').getCurrentWebContents().debugger
  const wheel = async (view, x, y, deltaY) => {
    const before = R(view).scale
    await nativeInputCommand(cdp, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(x), y: Math.round(y), deltaX: 0, deltaY, modifiers: 2 })
    // CDP acknowledgement precedes the wheel handler; measure only after this step applies.
    await zoomReady(view, () => R(view).scale !== before)
  }
  const touches = (type, pts) =>
    nativeInputCommand(cdp, 'Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id })) })
  /** Two fingers either side of a point, from one distance apart to another. */
  const pinch = async (cx, cy, d0, d1, dy = 0) => {
    const at = (d, k) => [{ id: 1, x: cx - d / 2, y: cy + dy * k }, { id: 2, x: cx + d / 2, y: cy + dy * k }]
    await touches('touchStart', at(d0, 0))
    for (let i = 1; i <= 12; i++) { await touches('touchMove', at(d0 + (d1 - d0) * i / 12, i / 12)); await wait(16) }
    // Held a moment before lifting, as fingers are: moves still queued behind a busy frame are
    // then heard before the lift, which on a loaded machine otherwise came first and cut the pinch short.
    await wait(100)
    await touches('touchEnd', [])
  }
  const input = (type, x, y, pointerType, force, buttons) =>
    nativeInputCommand(cdp, 'Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', buttons, clickCount: 1, pointerType, force })
  const draw = async (x0, y0, x1, y1) => {
    await input('mousePressed', x0, y0, 'pen', 0.5, 1)
    for (let i = 1; i <= 12; i++) { await input('mouseMoved', x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * i / 12, 'pen', 0.5, 1); await wait(8) }
    await input('mouseReleased', x1, y1, 'pen', 0, 0)
    // Observe the completed pen input before counting strokes and measuring their placement.
    await wait(200)
  }
  const open = async (path) => {
    await ready(() => app.workspace.layoutReady, 'workspace layout')
    const leaf = await ready(() => (${createFixtureTab})(app.workspace), 'reader tab group')
    await leaf.setViewState({ type: 'abele-book', state: { file: path }, active: true })
    await app.workspace.revealLeaf(leaf)
    await ready(() => leaf.view?.model?.status === 'ready' && leaf.view.pdfZoom, 'PDF zoom view')
    const view = leaf.view
    if (view.model.panel) view.model.panel = false
    await pageReady(view)
    return { leaf, view }
  }
  const R = (view) => view.engine.renderer
  const page = (view, index) => R(view).getContents().find((c) => c.index === index || (c.index === undefined && c.doc?.querySelector('#canvas img')))?.doc
  const frame = (doc) => doc.defaultView.frameElement.getBoundingClientRect()
  const q = (view, sel) => view.contentEl.querySelector(sel)
  /** Picks an item of the Obsidian menu open now by its title; false when there is none. */
  const pickMenu = async (title) => {
    const item = await until(() => [...document.querySelectorAll('.menu .menu-item')].find((el) => el.querySelector('.menu-item-title')?.textContent.trim() === title), 3000)
    if (!item) { document.querySelector('.menu')?.remove(); return false }
    item.click()
    await ready(() => !document.querySelector('.menu'), 'zoom menu closed')
    return true
  }
  /** Where a point of the screen is on a page, as fractions of the page. */
  const onPage = (doc, x, y) => { const f = frame(doc); return { fx: (x - f.left) / f.width, fy: (y - f.top) / f.height } }
  /** A box inside a page — measured in the page's own frame, whose origin is the page's corner — as fractions of the page. */
  const inPage = (doc, r) => { const f = frame(doc); return [r.left / f.width, r.top / f.height, r.width / f.width, r.height / f.height] }
  /** A word of the page's text layer, as fractions of the page: it has to stay on its words. */
  const word = (doc) => { const s = [...doc.querySelectorAll('.textLayer span')].find((e) => e.getBoundingClientRect().width > 4); return s ? inPage(doc, s.getBoundingClientRect()) : null }
  const sharp = (doc) => { const img = doc.querySelector('#canvas img'); return img.naturalWidth / frame(doc).width }
  const shoot = async (name) => {
    const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
    if (img) { require('fs').mkdirSync(${JSON.stringify(shotDir('abele-phone'))}, { recursive: true }); require('fs').writeFileSync(${JSON.stringify(shotDir('abele-phone') + '/zoom-')} + name + '.png', img.toPNG()) }
  }
  const settings = async (over) => {
    const cfg = window.__abeleTest.AbeleConfig.getInstance()
    cfg.reader = { ...cfg.reader, ...over }
    await cfg.saveSettings()
  }
`

const run = async <T>(body: string): Promise<T> =>
  JSON.parse(
    await evalLong(
      `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String(e?.message || e) + String(e?.stack || '') } }
    })()`,
      120_000
    )
  ) as T

const close = (a: number[] | null | undefined, b: number[] | null | undefined, within = 0.01) => {
  expect(a).toBeTruthy()
  expect(b).toBeTruthy()
  a!.forEach((v, i) => expect(Math.abs(v - b![i])).toBeLessThan(within))
}

describe.skipIf(!available)('zooming a PDF', () => {
  let savedReader: unknown = null

  beforeAll(() => {
    runCli(['dev:debug', 'on'], 30_000)
    savedReader = evalJson<unknown>('window.__abeleTest.AbeleConfig.getInstance().reader')
    const data = Buffer.from(buildLongPdf(6)).toString('base64')
    evalRaw(
      `(async () => {
        const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (old) await app.vault.delete(old, true)
        await app.vault.createFolder(${JSON.stringify(DIR)})
        const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (c) => c.charCodeAt(0))
        await app.vault.createBinary(${JSON.stringify(PDF)}, bytes.buffer)
        app.saveLocalStorage('abele-pdf-zoom', null)
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = { ...cfg.reader, pdfLayout: 'scrolled', pdfZoom: 'fit-width' }
        await cfg.saveSettings()
        return 'ok'
      })()`,
      60_000
    )
  }, 90_000)

  afterAll(() => {
    evalRaw(
      `(async () => {
        const leaves = app.workspace.getLeavesOfType('abele-book')
        const inks = leaves.map(leaf => leaf.view.ink)
        for (const leaf of leaves) leaf.detach()
        // Cleanup must finish pending ink writes before removing their folder.
        await Promise.all(inks.map(ink => ink?.flush()))
        app.saveLocalStorage('abele-pdf-zoom', null)
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = ${JSON.stringify(savedReader)}
        await cfg.saveSettings()
        const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (dir) await app.vault.delete(dir, true)
        return 'ok'
      })()`,
      60_000
    )
  }, 90_000)

  it('zooms by Ctrl and the wheel around the pointer, drawn again sharp, its words on the page', async () => {
    const r = await run<{
      error?: string
      before?: number
      after?: number
      at?: { fx: number; fy: number }
      still?: { fx: number; fy: number }
      wordBefore?: number[] | null
      wordAfter?: number[] | null
      sharpness?: number
      dpr?: number
      label?: string
    }>(`
      const { view } = await open(${JSON.stringify(PDF)})
      const doc = await go(view, 1)
      const f = frame(doc)
      const x = f.left + f.width * 0.3, y = Math.min(f.top + f.height * 0.3, innerHeight - 200)
      const at = onPage(doc, x, y)
      const before = R(view).scale
      const wordBefore = word(doc)
      for (let i = 0; i < 4; i++) { await wheel(view, x, y, -60); await wait(30) }
      await zoomReady(view, () => R(view).scale > before * 1.3)
      const after = R(view).scale
      const still = onPage(doc, x, y)
      // As many pixels as the screen has, or as a page may take in memory (8 million), not fewer.
      const meta = doc.querySelector('meta[name="viewport"]').content
      const pw = Number(/width=([\\d.]+)/.exec(meta)[1]), ph = Number(/height=([\\d.]+)/.exec(meta)[1])
      const dpr = Math.max(1, Math.min(devicePixelRatio, Math.sqrt(8e6 / (pw * after * ph * after))))
      await until(() => Math.abs(sharp(doc) - dpr) < 0.05, 4000)
      await shoot('desktop')
      return { before, after, at, still, wordBefore, wordAfter: word(doc), sharpness: sharp(doc), dpr, label: q(view, '.abele-book-reader__zoom')?.textContent.trim() }
    `)
    expect(r.error).toBeUndefined()
    expect(r.after!).toBeGreaterThan(r.before! * 1.3)
    expect(Math.abs(r.still!.fx - r.at!.fx)).toBeLessThan(0.01)
    expect(Math.abs(r.still!.fy - r.at!.fy)).toBeLessThan(0.01)
    close(r.wordBefore, r.wordAfter)
    expect(Math.abs(r.sharpness! - r.dpr!)).toBeLessThan(0.05)
    expect(r.label).toBe(`${Math.round(r.after! * 100)}%`)
  })

  it('zooms by two fingers around them, then steps and fits from the buttons, and keeps the zoom for the book', async () => {
    const r = await run<{
      error?: string
      before?: number
      pinched?: number
      at?: { fx: number; fy: number }
      still?: { fx: number; fy: number }
      stepped?: number
      menu?: boolean
      fitPage?: boolean
      kept?: number
      afterReset?: number
      forgotten?: boolean
    }>(`
      const view = app.workspace.getLeavesOfType('abele-book')[0].view
      await reset(view)
      const doc = page(view, 1)
      const f = frame(doc)
      const cx = f.left + f.width * 0.5, cy = Math.min(f.top + f.height * 0.4, innerHeight - 250)
      const at = onPage(doc, cx, cy)
      const before = R(view).scale
      await pinch(cx, cy, 100, 200)
      await zoomReady(view, () => R(view).scale > before * 1.7)
      const pinched = R(view).scale
      const still = onPage(page(view, 1), cx, cy)
      q(view, '.abele-book-reader__zoom-in').click()
      await zoomReady(view, () => R(view).scale > pinched)
      const stepped = R(view).scale
      // Fit the page, from the menu of the zoom shown between the buttons.
      q(view, '.abele-book-reader__zoom').click()
      const menu = await pickMenu('Fit the page')
      await zoomReady(view, () => R(view).getAttribute('zoom') === 'fit-page')
      const box = R(view).getBoundingClientRect()
      const fitPage = frame(page(view, R(view).index)).height <= box.height
      const fitScale = R(view).scale
      view.zoom('in')
      await zoomReady(view, () => R(view).scale > fitScale)
      const kept0 = R(view).scale
      await ready(() => Number(JSON.parse(app.loadLocalStorage('abele-pdf-zoom') || '{}')[view.key]) === kept0, 'book zoom persisted')
      for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
      const again = await open(${JSON.stringify(PDF)})
      const kept = R(again.view).scale - kept0
      await reset(again.view)
      const afterReset = R(again.view).scale - before
      const forgotten = !JSON.parse(app.loadLocalStorage('abele-pdf-zoom') || '{}')[again.view.key]
      return { before, pinched, at, still, stepped, menu, fitPage, kept, afterReset, forgotten }
    `)
    expect(r.error).toBeUndefined()
    expect(r.pinched! / r.before!).toBeGreaterThan(1.7)
    expect(r.pinched! / r.before!).toBeLessThan(2.3)
    expect(Math.abs(r.still!.fx - r.at!.fx)).toBeLessThan(0.02)
    expect(Math.abs(r.still!.fy - r.at!.fy)).toBeLessThan(0.02)
    expect(r.stepped!).toBeGreaterThan(r.pinched!)
    expect(r.menu).toBe(true)
    expect(r.fitPage).toBe(true)
    expect(Math.abs(r.kept!)).toBeLessThan(0.001)
    expect(Math.abs(r.afterReset!)).toBeLessThan(0.001)
    expect(r.forgotten).toBe(true)
  })

  it('zooms by two fingers while drawing, drawing nothing, the ink staying on its words', async () => {
    const r = await run<{
      error?: string
      before?: number
      pinched?: number
      wheeled?: number
      paths?: number
      pathsAfter?: number
      inkBefore?: number[] | null
      inkAfter?: number[] | null
      svgFits?: boolean
      point?: number[]
    }>(`
      const view = app.workspace.getLeavesOfType('abele-book')[0]?.view ?? (await open(${JSON.stringify(PDF)})).view
      await go(view, 2)
      q(view, '.abele-book-reader__draw').click()
      await ready(() => q(view, '.abele-ink-overlay'), 'drawing surface')
      const doc = await pageReady(view, 2)
      let f = frame(doc)
      await draw(f.left + f.width * 0.2, f.top + f.height * 0.2, f.left + f.width * 0.6, f.top + f.height * 0.25)
      const path = () => doc.querySelector(':scope > svg.abele-ink path:last-child')
      await ready(() => path(), 'pen stroke')
      const paths = doc.querySelectorAll(':scope > svg.abele-ink path').length
      const inkBefore = inPage(doc, path().getBoundingClientRect())
      const before = R(view).scale
      f = frame(doc)
      const cx = f.left + f.width * 0.4, cy = f.top + f.height * 0.22
      await pinch(cx, cy, 120, 200)
      // Negative observation: a pinch must add no stroke, including after input has settled.
      // Keep the original 900 ms post-lift plus 600 ms observation window.
      await wait(1500)
      const pinched = R(view).scale
      const pathsAfter = doc.querySelectorAll(':scope > svg.abele-ink path').length
      const inkAfter = inPage(doc, path().getBoundingClientRect())
      const svg = doc.querySelector(':scope > svg.abele-ink').getBoundingClientRect()
      f = frame(doc)
      const svgFits = Math.abs(svg.width - f.width) < 1.5 && Math.abs(svg.height - f.height) < 1.5
      // A stroke drawn now, at the zoom, is kept where the pen went on the page — the part of it
      // on screen, which is the sheet's: a page wider than the tab runs under the sidebar.
      const sheet = q(view, '.abele-ink-overlay').getBoundingClientRect()
      const px = Math.max(f.left, sheet.left) + 60, py = Math.max(f.top, sheet.top) + 120
      const want = onPage(doc, px, py)
      await draw(px, py, px + 40, py + 10)
      await ready(() => view.ink.pages.get(2).strokes.length === 2, 'pen stroke at the zoom')
      const last = view.ink.pages.get(2).strokes.at(-1)
      const point = [last.points[0] / view.ink.pages.get(2).width - want.fx, last.points[1] / view.ink.pages.get(2).height - want.fy]
      const o = q(view, '.abele-ink-overlay').getBoundingClientRect()
      for (let i = 0; i < 3; i++) { await wheel(view, o.left + o.width / 2, o.top + o.height / 2, 60); await wait(30) }
      await zoomReady(view, () => R(view).scale < pinched)
      const wheeled = R(view).scale
      q(view, '.abele-book-ink__done').click()
      await ready(() => !q(view, '.abele-ink-overlay'), 'drawing overlay closed')
      return { before, pinched, wheeled, paths, pathsAfter, inkBefore, inkAfter, svgFits, point }
    `)
    expect(r.error).toBeUndefined()
    expect(r.pinched! / r.before!).toBeGreaterThan(1.4)
    expect(r.wheeled!).toBeLessThan(r.pinched!)
    expect(r.paths).toBe(1)
    expect(r.pathsAfter).toBe(1)
    close(r.inkBefore, r.inkAfter)
    expect(r.svgFits).toBe(true)
    expect(Math.abs(r.point![0])).toBeLessThan(0.01)
    expect(Math.abs(r.point![1])).toBeLessThan(0.01)
  })

  it('zooms pages turned one at a time, a page wider than the screen scrolling from its left edge', async () => {
    const r = await run<{
      error?: string
      before?: number
      after?: number
      wide?: boolean
      leftEdge?: number
      swiped?: number
    }>(`
      for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
      app.saveLocalStorage('abele-pdf-zoom', null)
      await settings({ pdfLayout: 'paginated', pdfZoom: 'auto' })
      const { view } = await open(${JSON.stringify(PDF)})
      await go(view, 1)
      const before = R(view).scale
      const el = R(view)
      // Stepped in until the page is wider than the tab, not a fixed number of steps: how wide
      // the tab is depends on the sidebars the file before left open, and six steps made the
      // page wider than a tab between two sidebars but not than one filling the window.
      const overflows = () => el.scrollWidth > el.clientWidth + 1
      for (let i = 0; i < 16 && !overflows(); i++) {
        const previous = R(view).scale
        view.zoom('in')
        await zoomReady(view, () => R(view).scale > previous)
      }
      const after = R(view).scale
      const wide = overflows()
      el.scrollLeft = 0
      await ready(() => el.scrollLeft === 0, 'left edge scrolled into view')
      const doc = await until(() => R(view).getContents().map((c) => c.doc).find((d) => d?.querySelector('#canvas img') && frame(d).width > 0))
      const leftEdge = frame(doc).left - el.getBoundingClientRect().left
      await reset(view)
      await settings({ pdfLayout: 'scrolled', pdfZoom: 'fit-width' })
      await ready(() => R(view).localName.startsWith('abele-pdf-scroll-') && view.model.status === 'ready', 'scrolled renderer restored')
      return { before, after, wide, leftEdge }
    `)
    expect(r.error).toBeUndefined()
    expect(r.after!).toBeGreaterThan(r.before!)
    expect(r.wide).toBe(true)
    expect(r.leftEdge!).toBeGreaterThanOrEqual(-1)
  })
})
