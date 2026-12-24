import { modalDismiss } from './helpers/modalDismiss'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * The reader's controls on a phone, under `emulateMobile`, with touches sent through the app's
 * own input pipeline (the DevTools protocol, from inside the app):
 *
 * - dragging the progress slider moves through the book and does not open Obsidian's side panel;
 * - the text and layout dialog scrolls to its last row, and the note and comment dialogs show
 *   their buttons;
 * - a dialog with a search field keeps its size when the keyboard comes up (the keyboard is
 *   mimicked the way Obsidian's iPhone app reports it), and what the keyboard covers can be
 *   scrolled up above it;
 * - pictures and tables (`tests/fixtures/books/figureBook.ts`), upright and on the side: a
 *   picture that stands alone is centred, a small one among the words is left alone, a wide
 *   table scrolls sideways without turning the page, a tap on either opens it full screen,
 *   where a pinch zooms and a swipe down closes, and turning the phone keeps the place.
 *
 * Pictures of each go to `/tmp/abele-phone/controls-*.png` — look at them. On the desktop a real
 * keyboard, a real finger and iOS's own gestures cannot be had. Run on a real phone
 * (`npm run test:e2e:phone`), every touch below is replayed as the phone's own gesture — a tap,
 * a swipe, a pinch — the keyboard is the system's, and the phone is really turned on its side.
 */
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
import { buildRichEpub } from '../fixtures/books/richBook'
import { buildFigureEpub } from '../fixtures/books/figureBook'
import { RESTORE_PHONE_SCRIPT } from './helpers/phoneState'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { evalAsync } from './helpers/githubLive'
import { WAIT_PRELUDE } from './helpers/wait'
import { sliderTrackPoint } from './helpers/sliderTrackPoint'
import { drawersClosed } from './helpers/readerGestureReadiness'

// Adapted for a real phone, not yet green there: see docs/Testing.md, "On a real phone".
targets('desktop')

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele reader controls e2e'
const RICH = `${DIR}/rich.epub`
const FIGURES = `${DIR}/figures.epub`
const SHOTS = shotDir('abele-phone')
/** An iPhone keyboard with its suggestion bar, in points. */
const KEYBOARD = 336

const setWindowSize = async (width: number, height: number): Promise<void> => {
  if (onPhone()) return
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  const sized = evalAsync<boolean>(`(async () => {
    ${WAIT_PRELUDE}
    return !!(await until(() => innerWidth === ${width} && innerHeight === ${height}))
  })()`)
  if (!sized) throw new Error('The window did not reach its requested size')
}
/**
 * The app's DevTools debugger, which the touches and clicks here are sent through, attached the
 * way the CLI attaches it: after a fresh start of the app nothing has, and input sent through it
 * goes nowhere.
 */
const attachDebugger = (): void => {
  if (!onPhone()) runCli(['dev:debug', 'on'], 30_000)
}

const reload = async (how: string): Promise<void> => {
  await reloadApp(how)
  if (onPhone()) return
  attachDebugger()
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWebContents().setBackgroundThrottling(false); return 'ok' })()`
  )
}

const PRELUDE = `
  ${WAIT_PRELUDE}
  // These intervals also test that a tap or a sideways swipe does NOT turn a book page.
  // A condition that is already true immediately after the gesture would miss a late turn.
  const observeTap = () => wait(800)
  const observeTableSwipe = () => wait(900)
  const painted = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))), new Promise((r) => setTimeout(r, 250))])
  /** Until a reading holds for three polls in a row; null if it never does. */
  const steady = async (read, ms = 15000) => {
    let previous, still = 0
    return until(() => {
      const value = JSON.stringify(read())
      still = value === previous ? still + 1 : 0
      previous = value
      return still >= 2
    }, ms)
  }
  /** The relocations the engine reports from now on. */
  const relocations = (view) => {
    let n = 0
    const on = () => n++
    view.engine.addEventListener('relocate', on)
    return { count: () => n, stop: () => view.engine.removeEventListener('relocate', on) }
  }
  /** The pages at rest: where the engine is and what the reader shows of it, unchanged between polls. */
  const rested = (view, more = () => null) =>
    steady(() => [R(view).start, R(view).size, view.engine.lastLocation?.cfi, view.model.fraction, more()])
  /** A move of the engine finished: it said where it went, and the pages and the reader came to rest. */
  const moved = async (view, step, more) => {
    const moves = relocations(view)
    try {
      await step()
      if (!(await until(() => moves.count() > 0))) throw Error('The engine reported no move')
      if (!(await rested(view, more))) throw Error('The page did not come to rest after its move')
    } finally { moves.stop() }
  }
  // On a real phone the harness's host touches the screen and takes the pictures (helpers/phone.ts).
  const host = window.__e2eHost
  const cdp = host ? null : require('@electron/remote').getCurrentWebContents().debugger
  // There a gesture is gathered as it is described and replayed whole when the finger lifts:
  // one finger that stayed put is a tap, one that moved a swipe, two a pinch.
  let gesture = null
  const touch = async (type, points = []) => {
    if (!host) return nativeInputCommand(cdp, 'Input.dispatchTouchEvent', {
      type, touchPoints: points.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id })),
    })
    if (type === 'touchStart') { gesture = { start: points, last: points }; return }
    if (type === 'touchMove') { gesture.last = points; return }
    const g = gesture
    gesture = null
    if (g.start.length > 1) {
      const apart = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1])
      return host.pinch(apart(g.last) / apart(g.start))
    }
    const [[x0, y0]] = g.start, [[x1, y1]] = g.last
    if (Math.hypot(x1 - x0, y1 - y0) < 8) return host.tap(x0, y0)
    return host.swipe(x0, y0, x1, y1)
  }
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await wait(60); await touch('touchEnd'); await observeTap() }
  const shoot = async (name) => {
    if (host) return host.shot(${JSON.stringify(SHOTS)} + '/controls-' + name + '.png')
    const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
    if (img) { require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true }); require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/controls-' + name + '.png', img.toPNG()) }
  }
  const open = async (path) => {
    for (const l of app.workspace.getLeavesOfType('abele-book')) l.detach()
    let leaf
    try { leaf = (${createFixtureTab})(app.workspace) } catch { leaf = app.workspace.createLeafInParent(app.workspace.rootSplit, 0) }
    await leaf.setViewState({ type: 'abele-book', state: { file: path }, active: true })
    const view = leaf.view
    await until(() => view.model?.status === 'ready', 15000)
    const doc = await until(() => view.reading && view.engine.renderer.getContents()[0]?.doc)
    if (!doc) throw Error('The book did not open its document')
    await doc.fonts.ready
    if (!(await until(() => doc.body.getBoundingClientRect().height > 0 &&
      [...doc.images].every(img => img.complete && img.naturalWidth > 0))))
      throw Error('The book did not draw its content')
    return { leaf, view }
  }
  const R = (view) => view.engine.renderer
  const docOf = (view) => R(view).getContents()[0].doc
  /** An element of the page, in the window's coordinates. */
  const onScreen = (view, el) => {
    const f = el.ownerDocument.defaultView.frameElement.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return { left: r.left + f.left, top: r.top + f.top, width: r.width, height: r.height, x: r.left + f.left + r.width / 2, y: r.top + f.top + r.height / 2 }
  }
  /** A dialog's last movement over: a bottom sheet is mounted before it has slid into place. */
  const sheetStill = async (el) => {
    const container = el.closest('.modal-container')
    // Its opening is started by the next frame.
    await painted()
    const slid = await until(() => container.getAnimations({ subtree: true }).every((a) => a.playState !== 'running' && !a.pending))
    if (!slid || !(await steady(() => { const b = el.getBoundingClientRect(); return [b.top, b.bottom] })))
      throw Error('The dialog did not stop moving')
  }
  /** Turns until an element of the page is on screen. */
  const turnTo = async (view, el) => {
    // A picture has no size until it has loaded, and would then seem to be anywhere.
    if (!(await until(() => el.localName !== 'img' || (el.complete && el.naturalWidth))))
      throw Error('The picture ' + el.id + ' did not load')
    await el.ownerDocument.fonts.ready
    await R(view).scrollToAnchor(el)
    if (!(await until(() => {
      const s = R(view).getBoundingClientRect(), p = onScreen(view, el)
      return !!p.width && p.left >= s.left - 2 && p.left + p.width / 2 < s.right
    }))) throw Error(el.id + ' did not come on screen')
    // On screen while the page still slides under it: measured and tapped once it stands.
    if (!(await rested(view, () => { const p = onScreen(view, el); return [p.left, p.top, p.width, p.height] })))
      throw Error('The page did not come to rest at ' + el.id)
  }
  const keyboard = (height) => {
    if (height) document.documentElement.style.setProperty('--keyboard-height', height + 'px')
    else document.documentElement.style.removeProperty('--keyboard-height')
    const ev = new Event(height ? 'keyboardWillShow' : 'keyboardWillHide')
    if (height) ev.keyboardHeight = height
    window.dispatchEvent(ev)
  }
`

/** Long on a phone, where every touch is a real gesture: see `evalLong`. */
const run = async <T>(body: string): Promise<T> =>
  JSON.parse(
    await evalLong(
      `(async () => { ${PRELUDE}
      // The message and the stack: WebKit's stack does not carry the message.
      try { ${body} } catch (e) { return { error: String(e && e.message) + '\\n' + String((e && e.stack) || e) } }
    })()`,
      120_000
    )
  ) as T

describe.skipIf(!available)('the reader’s controls on a phone', () => {
  let savedReader: unknown = null
  let size: [number, number] = [0, 0]

  beforeAll(async () => {
    attachDebugger()
    const files = {
      'rich.epub': Buffer.from(buildRichEpub()).toString('base64'),
      'figures.epub': Buffer.from(buildFigureEpub()).toString('base64'),
    }
    savedReader = evalJson<unknown>('window.__abeleTest.AbeleConfig.getInstance().reader')
    size = onPhone()
      ? [0, 0]
      : evalJson<[number, number]>(
          `require('@electron/remote').getCurrentWindow().getContentSize()`
        )
    evalRaw(
      `(async () => {
        const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (old) await app.vault.delete(old, true)
        await app.vault.createFolder(${JSON.stringify(DIR)})
        for (const [name, data] of Object.entries(${JSON.stringify(files)})) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          await app.vault.createBinary(${JSON.stringify(DIR)} + '/' + name, bytes.buffer)
        }
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = { ...cfg.reader, flow: 'paginated' }
        await cfg.saveSettings()
        return 'ok'
      })()`,
      60_000
    )
    await reload(phoneEntry(390, 844))
  }, 240_000)

  afterAll(async () => {
    evalRaw(
      `(async () => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = ${JSON.stringify(savedReader)}
        await cfg.saveSettings()
        const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (dir) await app.vault.delete(dir, true)
        return 'ok'
      })()`,
      60_000
    )
    if (size[0]) await setWindowSize(size[0], size[1])
    await reload('app.emulateMobile(false)')
  }, 180_000)

  it('dragging the progress slider moves through the book, not Obsidian’s side panel', async () => {
    const r = await run<{ error?: string; closed?: boolean[]; fraction?: number[] }>(`
      const { leaf, view } = await open(${JSON.stringify(RICH)})
      // From the start of the book, with room to move to the right.
      await moved(view, () => view.engine.goTo(view.model.toc[0].href))
      app.workspace.leftSplit.collapse()
      const slider = view.contentEl.querySelector('.abele-book-reader__footer input[type=range]')
      const b = slider.getBoundingClientRect(), y = b.top + b.height / 2
      const f0 = view.model.fraction
      const thumb = parseFloat(getComputedStyle(slider).getPropertyValue('--slider-thumb-width')) || 18
      const x0 = b.left + thumb / 2 + (b.width - thumb) * Number(slider.value) / 1000
      await touch('touchStart', [[x0, y]])
      for (let i = 1; i <= 10; i++) { await touch('touchMove', [[x0 + i * 24, y]]); await wait(20) }
      await touch('touchEnd'); await wait(1200)
      // The panel had its time to open; the book may need more to get where the slider was let go.
      await until(() => view.model.fraction > f0 + 0.2)
      const out = { closed: [true, app.workspace.leftSplit.collapsed], fraction: [f0, view.model.fraction] }
      app.workspace.leftSplit.collapse()
      leaf.detach()
      return out
    `)
    expect(r.error).toBeUndefined()
    expect(r.closed).toEqual([true, true])
    expect(r.fraction![1]).toBeGreaterThan(r.fraction![0] + 0.2)
  })

  it('swiping across the progress track opens the sidebar without moving the book', async () => {
    const r = await run<{
      error?: string
      opened?: boolean[]
      unchanged?: boolean[]
      diagnostics?: { seeks: unknown[]; changes: unknown[]; emissions: unknown[] }[]
    }>(`
      const { leaf, view } = await open(${JSON.stringify(RICH)})
      try {
        await moved(view, () => view.engine.goTo(view.model.toc[0].href))
        const opened = [], unchanged = [], diagnostics = []
        const location = () => {
          const loc = view.engine.lastLocation
          const index = view.engine.resolveNavigation(loc.cfi).index
          const start = loc.range.cloneRange(), end = loc.range.cloneRange()
          start.collapse(true); end.collapse(false)
          return { cfi: loc.cfi, start: view.engine.getCFI(index, start), end: view.engine.getCFI(index, end), reason: loc.reason }
        }
        for (const direction of [1, -1]) {
          app.workspace.leftSplit.collapse()
          app.workspace.rightSplit.collapse()
          // Phones use shared root/navbar backdrops, separate from each drawer's own.
          // collapsed becomes true before the closing motion removes those backdrops.
          // Until it leaves, the next touch can hit it rather than the track below.
          if (!(await until(() => (${drawersClosed.toString()})([
            app.workspace.leftSplit, app.workspace.rightSplit,
          ], document.querySelectorAll('.workspace-drawer-backdrop, .workspace-drawer-navbar-backdrop').length))))
            throw new Error('The sidebars did not finish closing before the track swipe')
          const slider = view.contentEl.querySelector('.abele-book-reader__footer input[type=range]')
          const b = slider.getBoundingClientRect(), y = b.top + b.height / 2
          const before = location(), seeks = [], changes = [], emissions = [], relocations = []
          const component = window.__abeleTest.component(slider), emit = component.emit
          component.emit = function (...args) { emissions.push(args); return emit.apply(this, args) }
          const goToFraction = view.engine.goToFraction
          view.engine.goToFraction = function (...args) { seeks.push(args); return goToFraction.apply(this, args) }
          const change = event => changes.push({ type: event.type, value: slider.value })
          const relocate = () => relocations.push(location())
          slider.addEventListener('input', change)
          slider.addEventListener('change', change)
          view.engine.addEventListener('relocate', relocate)
          // Cross half the drawer even without a fling; a short track-relative swipe
          // otherwise tests the host's release-velocity estimator instead of swipe ownership.
          const thumbWidth = parseFloat(getComputedStyle(slider).getPropertyValue('--slider-thumb-width')) || 18
          const thumbCenter = b.left + thumbWidth / 2 + (b.width - thumbWidth) * Number(slider.value) / 1000
          const x0 = (${sliderTrackPoint.toString()})(b.left, b.width, thumbCenter, thumbWidth,
            b.left + b.width * (direction === 1 ? 0.1 : 0.9))
          const x1 = direction === 1 ? innerWidth - 8 : 8
          const origin = { x0, x1, sliderLeft: b.left, sliderWidth: b.width,
            value: Number(slider.value), thumbWidth, thumbCenter, startsOnThumb: Math.abs(x0 - thumbCenter) <= thumbWidth / 2,
            hitTrack: document.elementFromPoint(Math.round(x0), Math.round(y)) === slider }
          if (!origin.hitTrack) {
            const hit = document.elementFromPoint(Math.round(x0), Math.round(y))
            await shoot('footer-sidebar-covered-' + direction)
            throw new Error('The exposed track is covered before the sidebar swipe: ' + JSON.stringify({
              direction, origin, y, hitTag: hit?.tagName, hitClass: hit?.className,
              overlays: [...document.querySelectorAll('.workspace-drawer-backdrop, .workspace-drawer-navbar-backdrop')]
                .map(e => ({ className: e.className, opacity: getComputedStyle(e).opacity })),
            }))
          }
          await touch('touchStart', [[x0, y]])
          for (let i = 1; i <= 10; i++) {
            await touch('touchMove', [[x0 + (x1 - x0) * i / 10, y]])
            await wait(20)
          }
          // A late seek of the book is what this pause would show; the sidebar may need longer.
          await touch('touchEnd'); await wait(1200)
          const side = direction === 1 ? app.workspace.leftSplit : app.workspace.rightSplit
          await until(() => !side.collapsed)
          opened.push(!side.collapsed)
          const after = location()
          component.emit = emit
          view.engine.goToFraction = goToFraction
          slider.removeEventListener('input', change)
          slider.removeEventListener('change', change)
          view.engine.removeEventListener('relocate', relocate)
          diagnostics.push({ direction, origin, before, after, seeks, changes, emissions, relocations })
          // Reflow can change the visible range end without changing the reading position.
          unchanged.push(after.start === before.start)
          await shoot('footer-sidebar-swipe-' + direction)
        }
        return { opened, unchanged, diagnostics }
      } finally {
        app.workspace.leftSplit.collapse()
        app.workspace.rightSplit.collapse()
        leaf.detach()
      }
    `)
    expect(r.error).toBeUndefined()
    console.log('Sidebar swipe diagnostics', JSON.stringify(r))
    for (const swipe of r.diagnostics!) {
      expect(swipe.seeks).toEqual([])
      expect(swipe.changes).toEqual([])
      expect(swipe.emissions).toEqual([])
    }
    expect(r.unchanged).toEqual([true, true])
    expect(r.opened).toEqual([true, true])
  })

  it('the line under the page shows the page of the chapter, and a tap goes round its other ways', async () => {
    const r = await run<{
      error?: string
      shown?: string[]
      turned?: string
      fits?: boolean
      scrolled?: string
    }>(`
      const cfg = window.__abeleTest.AbeleConfig.getInstance()
      cfg.reader = { ...cfg.reader, progressShow: 'page', flow: 'paginated' }
      await cfg.saveSettings()
      const { leaf, view } = await open(${JSON.stringify(RICH)})
      const measure = () => view.contentEl.querySelector('.abele-book-reader__measure')
      await moved(view, () => view.engine.goTo(view.model.toc[0].href), () => measure()?.textContent)
      if (!(await until(() => measure()))) throw Error('The line under the page shows no measure')
      const first = measure().textContent.trim()
      await moved(view, () => R(view).next(), () => measure()?.textContent)
      const turned = measure().textContent.trim()
      await shoot('footer-page')
      const shown = [first]
      for (let i = 0; i < 4; i++) {
        const b = measure().getBoundingClientRect()
        await tap(b.left + b.width / 2, b.top + b.height / 2)
        shown.push(measure().textContent.trim())
        if (i === 1) await shoot('footer-location')
      }
      const footer = view.contentEl.querySelector('.abele-book-reader__footer').getBoundingClientRect()
      const m = measure().getBoundingClientRect()
      const fits = m.right <= footer.right + 1 && m.left >= footer.left - 1
      // A chapter scrolled through counts its screens.
      await moved(view, async () => {
        cfg.reader = { ...cfg.reader, flow: 'scrolled' }
        await cfg.saveSettings()
        if (!(await until(() => R(view).scrolled))) throw Error('The book did not become scrolled')
      }, () => measure()?.textContent)
      await moved(view, () => R(view).next(), () => measure()?.textContent)
      const scrolled = measure().textContent.trim()
      await shoot('footer-scrolled')
      cfg.reader = { ...cfg.reader, flow: 'paginated' }
      await cfg.saveSettings()
      leaf.detach()
      return { shown, turned, fits, scrolled }
    `)
    expect(r.error).toBeUndefined()
    const [page, left, loc, pct, back] = r.shown!
    expect(page).toMatch(/^Page 1 of \d+$/)
    expect(r.turned).toMatch(/^Page 2 of \d+$/)
    expect(left).toMatch(/^\d+ pages? left in chapter$|^Last page in chapter$/)
    expect(loc).toMatch(/^Loc \d+ of \d+$/)
    expect(pct).toMatch(/^\d+%$/)
    expect(back).toMatch(/^Page 2 of \d+$/)
    expect(r.fits).toBe(true)
    expect(r.scrolled).toMatch(/^Page 2 of \d+$/)
  })

  it('the text and layout dialog scrolls to its last row; the note and comment dialogs show their buttons', async () => {
    const r = await run<{
      error?: string
      settings?: {
        scrolls: boolean
        last: string
        lastBottom: number
        boxBottom: number
        height: number
      }
      note?: number[]
      comment?: number[]
    }>(`
      const { leaf, view } = await open(${JSON.stringify(RICH)})
      view.model.settingsOpen = true
      const box = await until(() => document.querySelector('.abele-book-reader__settings'))
      if (!(await until(() => [...box.querySelectorAll('.setting-item-name')].some(el => el.textContent === 'Template') &&
        box.getBoundingClientRect().bottom <= innerHeight)))
        throw Error('Settings did not finish opening: ' + JSON.stringify({ bottom: box.getBoundingClientRect().bottom, height: innerHeight, names: [...box.querySelectorAll('.setting-item-name')].map(el => el.textContent) }))
      // A mounted bottom sheet can still be sliding into place; measure its final geometry.
      await new Promise(resolve => requestAnimationFrame(resolve))
      if (!(await until(() => box.closest('.modal-container').getAnimations({ subtree: true }).every(a => a.playState !== 'running'))))
        throw Error('Settings opening animation did not finish')
      const rows = [...box.querySelectorAll('.setting-item')]
      const scrolls = box.scrollHeight > box.clientHeight + 10
      box.scrollTop = box.scrollHeight
      if (!(await until(() => Math.round(rows[rows.length - 1].getBoundingClientRect().bottom) <= Math.round(box.getBoundingClientRect().bottom))))
        throw Error('Settings did not reach the end: ' + JSON.stringify({ top: box.scrollTop, client: box.clientHeight, height: box.scrollHeight }))
      const last = rows[rows.length - 1]
      const settings = { scrolls, last: last.querySelector('.setting-item-name')?.textContent ?? '', lastBottom: Math.round(last.getBoundingClientRect().bottom), boxBottom: Math.round(box.getBoundingClientRect().bottom), height: innerHeight }
      await shoot('settings-bottom')
      view.model.settingsOpen = false
      if (!(await until(() => !document.querySelector('.modal-container')))) throw Error('Settings modal did not close')

      // A note, as a tap on its mark opens it.
      await moved(view, () => view.engine.goTo(view.model.toc[0].href))
      await painted()
      const ref = docOf(view).getElementById('ref1')
      const at = onScreen(view, ref)
      await tap(at.x, at.y)
      const action = await until(() => document.querySelector('.abele-book-reader__note-actions button'))
      if (!action) throw Error('A tap on the note mark did not open the note')
      await sheetStill(action)
      const button = action.getBoundingClientRect()
      const note = [Math.round(button.top), Math.round(button.bottom), innerHeight]
      await shoot('note')
      // Phone dialogs put Close in the header; the desktop close control may not exist.
      ;(${modalDismiss})(document)?.click()
      if (!(await until(() => !document.querySelector('.modal-container')))) throw Error('Footnote modal did not close')

      // A comment on a highlight.
      view.model.commenting = { cfi: 'epubcfi(/6/2!/4/2,/1:0,/1:5)', color: 'yellow', text: 'Chapter', comment: '', label: 'Chapter 1' }
      const area = await until(() => document.querySelector('.modal textarea'))
      if (!area) throw Error('The comment dialog did not open')
      await sheetStill(area)
      const buttons = [...document.querySelectorAll('.modal button')].map((b) => b.getBoundingClientRect())
      const comment = buttons.length ? [Math.round(Math.min(...buttons.map((b) => b.top))), Math.round(Math.max(...buttons.map((b) => b.bottom))), innerHeight] : []
      await shoot('comment')
      view.model.commenting = null
      if (!(await until(() => !document.querySelector('.modal-container')))) throw Error('Comment modal did not close')
      leaf.detach()
      return { settings, note, comment }
    `)
    expect(r.error).toBeUndefined()
    expect(r.settings!.scrolls).toBe(true)
    expect(r.settings!.last).toBe('Template')
    expect(r.settings!.lastBottom).toBeLessThanOrEqual(r.settings!.boxBottom)
    expect(r.settings!.boxBottom).toBeLessThanOrEqual(r.settings!.height)
    expect(r.note!.length).toBe(3)
    expect(r.note![1]).toBeLessThanOrEqual(r.note![2])
    expect(r.comment!.length).toBe(3)
    expect(r.comment![1]).toBeLessThanOrEqual(r.comment![2])
  })

  it('a dialog with a search field keeps its size over the keyboard, and what is under it scrolls up', async () => {
    const r = await run<{
      error?: string
      before?: number
      after?: number
      cover?: string
      scroller?: { reach: number; under: number }
      field?: number
    }>(`
      window.__abeleTest.openIconPicker('play')
      if (!(await until(() => document.querySelector('.modal input')))) throw Error('The icon picker did not open')
      for (const el of document.querySelectorAll('.modal, .modal-container')) el.style.transition = 'none'
      await until(() => document.querySelector('.modal')?.getBoundingClientRect().height > 0)
      const dialog = document.querySelector('.modal')
      const before = Math.round(dialog.getBoundingClientRect().height)
      const input = dialog.querySelector('input')
      // On a real phone: a finger on the field, and the system's keyboard, however tall it is.
      const kb = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--keyboard-height')) || 0
      if (host) {
        const f = input.getBoundingClientRect()
        await host.tap(f.left + f.width / 2, f.top + f.height / 2)
        await until(() => kb() > 0, 5000)
      } else {
        input.focus()
        await until(() => document.activeElement === input)
        keyboard(${KEYBOARD})
      }
      await until(() => document.querySelector('.modal-container')?.classList.contains('abele-keyboard-cover') &&
        (dialog.querySelector('.abele-keyboard-scroller') || dialog.classList.contains('abele-keyboard-scroller') ||
          (host && dialog.querySelector('.abele-icon-picker__scroller'))))
      const after = Math.round(dialog.getBoundingClientRect().height)
      const cover = document.querySelector('.modal-container').className
      const given = dialog.querySelector('.abele-keyboard-scroller') ?? (dialog.classList.contains('abele-keyboard-scroller') ? dialog : null)
      // Where nothing needed room given — Obsidian's phone app already stops a dialog's content
      // above its keyboard — the picker's own list is what scrolls.
      const sc = given ?? (host ? dialog.querySelector('.abele-icon-picker__scroller') : null)
      const keyboardTop = innerHeight - (host ? kb() : ${KEYBOARD})
      // How much of the scroller lies under the keyboard, and how far it can scroll past the end
      // of what it holds: at least that much, so its last row can be brought above the keyboard.
      const scroller = sc ? { under: Math.round(sc.getBoundingClientRect().bottom - keyboardTop), reach: given ? parseInt(sc.style.getPropertyValue('--abele-keyboard-cover')) : 0 } : null
      if (sc) {
        sc.scrollTop = sc.scrollHeight
        await until(() => sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1)
      }
      const lastItem = sc && (host ? [...sc.querySelectorAll('.abele-icon-picker__icon')].pop() : sc.lastElementChild)
      const field = lastItem ? Math.round(lastItem.getBoundingClientRect().bottom - keyboardTop) : 999
      await shoot('keyboard-icon-picker')
      if (!host) keyboard(0)
      input.blur()
      // A phone's dialog has its close button in the header instead.
      ;(${modalDismiss})(document)?.click()
      await until(() => !dialog.isConnected)
      return { before, after, cover, scroller, field }
    `)
    expect(r.error).toBeUndefined()
    expect(r.after).toBe(r.before)
    expect(r.cover).toContain('abele-keyboard-cover')
    expect(r.scroller).toBeTruthy()
    expect(r.scroller!.reach).toBeGreaterThanOrEqual(r.scroller!.under - 1)
    // Scrolled to the end, the last icon stands above the keyboard.
    expect(r.field).toBeLessThanOrEqual(0)
  })

  it('pictures and tables: centred, left small, scrolled sideways, opened full screen, zoomed and closed', async () => {
    const r = await run<{
      error?: string
      scan?: { centred: boolean; width: number }
      dot?: { display: string; width: number; opens: boolean }
      table?: { scrolls: boolean; pages: number[]; scrolled: number }
      viewer?: { opened: string; pages: number[]; zoomed: boolean; closed: boolean }
      tableViewer?: { opened: string; frame: boolean; sandbox: string | null }
    }>(`
      const { leaf, view } = await open(${JSON.stringify(FIGURES)})
      const doc = docOf(view)
      const scanEl = doc.getElementById('scan'), dotEl = doc.getElementById('dot'), tableEl = doc.getElementById('wide')
      // The small picture among the words: left as it is, and a tap on it opens nothing.
      await turnTo(view, dotEl)
      const d = onScreen(view, dotEl)
      await tap(d.x, d.y)
      const dot = { display: getComputedStyle(dotEl).display, width: Math.round(d.width), opens: !!view.model.figure }
      view.model.figure = null
      // The scan: centred in its column, and opened by a tap without turning the page.
      await turnTo(view, scanEl)
      const s = onScreen(view, scanEl)
      const column = scanEl.parentElement.getBoundingClientRect()
      const scan = { centred: Math.abs((scanEl.getBoundingClientRect().left - column.left) - (column.right - scanEl.getBoundingClientRect().right)) < 3, width: Math.round(s.width) }
      await shoot('figure-page')
      const p0 = R(view).page
      await tap(s.x, s.y)
      await until(() => view.model.figure)
      const opened = view.model.figure?.kind ?? ''
      if (!(await until(() => document.querySelector('.abele-book-figure')))) throw Error('A tap on the picture did not open it')
      const canvas = () => document.querySelector('.abele-book-figure__canvas').style.transform
      const scaleOf = () => Number(/scale\\(([\\d.]+)\\)/.exec(canvas())?.[1] ?? 0)
      await until(() => scaleOf() > 0)
      await shoot('figure-viewer')
      const fitScale = scaleOf()
      const f = document.querySelector('.abele-book-figure').getBoundingClientRect()
      const cx = f.left + f.width / 2, cy = f.top + f.height / 2
      await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]])
      for (let i = 1; i <= 6; i++) { await touch('touchMove', [[cx - 30 - i * 25, cy], [cx + 30 + i * 25, cy]]); await wait(30) }
      await touch('touchEnd')
      await until(() => scaleOf() > fitScale * 2)
      const zoomed = scaleOf() > fitScale * 2
      await shoot('figure-zoomed')
      document.querySelector('.abele-book-figure__controls [aria-label="Fit it on the screen"]').click()
      await until(() => Math.abs(scaleOf() - fitScale) < 0.000001)
      await touch('touchStart', [[cx, cy - 80]])
      for (let i = 1; i <= 6; i++) { await touch('touchMove', [[cx + 2, cy - 80 + i * 30]]); await wait(20) }
      await touch('touchEnd')
      // The content unmounts before the closing modal stops intercepting page gestures.
      await until(() => !view.model.figure && !document.querySelector('.modal-container'))
      const viewer = { opened, pages: [p0, R(view).page], zoomed, closed: !view.model.figure && !document.querySelector('.abele-book-figure') }
      // The wide table: it scrolls sideways under a finger, and the page stays.
      await turnTo(view, tableEl)
      const t = onScreen(view, tableEl)
      const pt0 = R(view).page
      const scrolls = tableEl.scrollWidth > tableEl.clientWidth + 10 && getComputedStyle(tableEl).overflowX === 'auto'
      const ty = t.top + Math.min(t.height / 2, 20)
      await touch('touchStart', [[t.left + t.width - 20, ty]])
      for (let i = 1; i <= 6; i++) { await touch('touchMove', [[t.left + t.width - 20 - i * 30, ty]]); await wait(16) }
      await touch('touchEnd'); await observeTableSwipe()
      const table = { scrolls, pages: [pt0, R(view).page], scrolled: tableEl.scrollLeft }
      await tap(t.left + 30, ty)
      const tableOpened = view.model.figure?.kind ?? ''
      await until(() => document.querySelector('.abele-book-figure__table')?.contentDocument?.querySelector('table'))
      const frame = document.querySelector('.abele-book-figure__table')
      await shoot('figure-table')
      const tableViewer = { opened: tableOpened, frame: !!frame, sandbox: frame?.getAttribute('sandbox') ?? null }
      view.model.figure = null
      await until(() => !document.querySelector('.modal-container'))
      leaf.detach()
      return { scan, dot, table, viewer, tableViewer }
    `)
    expect(r.error).toBeUndefined()
    expect(r.dot).toMatchObject({ display: 'inline', opens: false })
    expect(r.dot!.width).toBeLessThan(40)
    expect(r.scan!.centred).toBe(true)
    expect(r.viewer).toMatchObject({ opened: 'image', zoomed: true, closed: true })
    expect(r.viewer!.pages[1]).toBe(r.viewer!.pages[0])
    expect(r.table!.scrolls).toBe(true)
    expect(r.table!.pages[1]).toBe(r.table!.pages[0])
    expect(r.table!.scrolled).toBeGreaterThan(20)
    expect(r.tableViewer).toEqual({ opened: 'table', frame: true, sandbox: 'allow-same-origin' })
  })

  it('turned on its side, the page is laid out anew at the same place, the picture centred', async () => {
    const r = await run<{ error?: string; kept?: boolean; pages?: number[]; centred?: boolean }>(`
      const { leaf, view } = await open(${JSON.stringify(FIGURES)})
      await moved(view, () => view.engine.goTo(view.model.toc[0].href))
      for (let i = 0; i < 3; i++) await moved(view, () => R(view).next())
      await painted()
      const before = view.engine.lastLocation.range
      const start = [before.startContainer, before.startOffset]
      const p0 = R(view).page
      const win = host ? null : require('@electron/remote').getCurrentWindow()
      try {
      // Laid out anew for its new shape: the window turned, the engine placed its page again, and
      // the page, the place and the picture all held still.
      const turned = relocations(view)
      try {
        if (host) await host.orientation('landscape')
        else win.setContentSize(844, 390)
        await until(() => (host ? innerWidth > innerHeight : innerWidth === 844 && innerHeight === 390) && turned.count() > 0)
        await rested(view, () => [innerWidth, innerHeight, turned.count(), docOf(view).getElementById('scan')?.getBoundingClientRect().left])
        await painted()
      } finally { turned.stop() }
      // What began the page upright is on the page on its side.
      const after = view.engine.lastLocation.range
      const kept = after.comparePoint(start[0], start[1]) === 0
      const scanEl = docOf(view).getElementById('scan')
      const column = scanEl.parentElement.getBoundingClientRect(), own = scanEl.getBoundingClientRect()
      const centred = Math.abs((own.left - column.left) - (column.right - own.right)) < 3
      await turnTo(view, scanEl)
      await shoot('figure-landscape')
      return { kept, pages: [p0], centred }
      } finally {
        if (host) await ${RESTORE_PHONE_SCRIPT}
        else {
          win.setContentSize(390, 844)
          await until(() => innerWidth === 390 && innerHeight === 844, 5000)
          await rested(view, () => [innerWidth, innerHeight])
        }
        leaf.detach()
      }
    `)
    expect(r.error).toBeUndefined()
    expect(r.kept).toBe(true)
    expect(r.centred).toBe(true)
  })
})
