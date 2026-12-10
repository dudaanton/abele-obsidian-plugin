/**
 * The quick button on a phone (390×844 under `emulateMobile`), in a note, in a book and over the
 * chat: it stands inside the screen, above whatever is at the bottom — Obsidian's navigation
 * bar, the line under a book's page, the chat's message box — and overlaps none of it; a tap
 * opens the menu with what that screen offers; a scroll down or a page turned forward tucks it to
 * the edge, and a field with focus takes it away.
 *
 * Pictures of each go to `/tmp/abele-phone/fab-*.png` — look at them. A real finger, iOS's own
 * keyboard and the real safe areas are for the phone itself.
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
import { shotDir } from './helpers/shots'
import { until, WAIT_PRELUDE } from './helpers/wait'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele quick button e2e'
const NOTE = `${DIR}/Long note.md`
const BOOK = `${DIR}/rich.epub`
const SHOTS = shotDir('abele-phone')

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
const attachDebugger = (): void => void runCli(['dev:debug', 'on'], 30_000)

const reload = async (how: string): Promise<void> => {
  await reloadApp(how)
  attachDebugger()
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWebContents().setBackgroundThrottling(false); return 'ok' })()`
  )
}

const PRELUDE = `
  ${WAIT_PRELUDE}
  const cdp = require('@electron/remote').getCurrentWebContents().debugger
  const input = { cancelled: false, pressed: false, phase: 'idle', timer: null, expire: null }
  if (typeof evalSignal !== 'undefined') evalSignal.addEventListener('abort', () => { input.cancelled = true }, { once: true })
  // The native-input helper acquires the lane before calling this facade. Check cancellation
  // there, not only before queuing: an expired admission must never deliver a late touch.
  const inputPort = {
    isAttached: () => cdp.isAttached(),
    sendCommand: async (method, params) => {
      if (input.cancelled) {
        if (params.type !== 'touchEnd' && params.type !== 'touchCancel')
          throw new Error('Quick button native input cancelled before delivery')
        if (!input.pressed) return
        params = { type: 'touchCancel', touchPoints: [] }
      }
      input.phase = 'CDP delivery ' + params.type
      // Delivery has its own watchdog. Admission is bounded by the renderer job,
      // outside both this timer and the CLI calls that poll that job.
      if (input.expire) input.timer = setTimeout(input.expire, 20000)
      if (params.type === 'touchStart') input.pressed = true
      const result = await Reflect.apply(cdp.sendCommand, cdp, [method, params])
      if (params.type === 'touchEnd' || params.type === 'touchCancel') input.pressed = false
      return result
    },
  }
  const touch = async (type, points = []) => {
    if (input.cancelled) throw new Error('Quick button native input already cancelled')
    input.phase = 'native input admission ' + type
    const deliveryTimeout = new Promise((_, reject) => {
      input.expire = () => {
        input.cancelled = true
        reject(new Error('Quick button step native touch ' + type + ' timed out after 20000 ms; phase: ' + input.phase))
      }
    })
    try {
      return await Promise.race([
        nativeInputCommand(inputPort, 'Input.dispatchTouchEvent', {
          type, touchPoints: points.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id })),
        }),
        deliveryTimeout,
      ])
    } catch (error) {
      input.cancelled = true
      // The injected port's finally releases a sent down through this facade while still
      // owning its lane. It becomes touchCancel, never a click or another queued gesture.
      throw error
    } finally { clearTimeout(input.timer); input.expire = null }
  }
  // Keep the emulated-phone tap/menu dwell: menu items exist before dismissal is accepted.
  // For a put-away button this is also the observation window in which no menu may open.
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await wait(60); await touch('touchEnd'); await wait(900) }
  const shoot = async (name) => {
    const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
    if (img) { require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true }); require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/fab-' + name + '.png', img.toPNG()) }
  }
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
  const fab = () => document.querySelector('.abele-floating-button')
  /** Waits out the button's slide, then says where it stands and what is under it. */
  const still = el => !el.getAnimations({ subtree: true }).some(a => a.playState === 'running' || a.playState === 'pending')
  const report = async (below, tucked) => {
    if (!await until(() => {
      const b = fab()
      const under = [...document.querySelectorAll(below)].filter(el => el.getClientRects().length)
      return b?.style.getPropertyValue('--abele-floating-button-top') && still(b) &&
        (tucked === undefined || b.classList.contains('abele-floating-button_tucked') === tucked) &&
        under.length > 0 && under.every(el => {
          const u = box(el)
          const sameColumn = u.right > b.offsetLeft && u.left < b.offsetLeft + b.offsetWidth
          return still(el) && (!sameColumn || b.offsetTop + b.offsetHeight <= u.top)
        })
    })) throw new Error('quick button did not finish placement and slide')
    const b = fab()
    const under = [...document.querySelectorAll(below)].filter((e) => e.getClientRects().length).map(box)
    // Where it stands, without the slide to the edge: offsets ignore a transform.
    const slot = b && { left: b.offsetLeft, right: b.offsetLeft + b.offsetWidth, top: b.offsetTop, bottom: b.offsetTop + b.offsetHeight }
    return {
      button: box(b), slot, tucked: !!b && b.classList.contains('abele-floating-button_tucked'),
      under, screen: { width: innerWidth, height: innerHeight },
    }
  }
  /** The middle of what is on screen of it: tucked, only a sliver is. */
  const tapFab = async () => {
    const r = fab().getBoundingClientRect()
    await tap((Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2, r.top + r.height / 2)
  }
  const swipe = async (from, to, steps = 6) => {
    await touch('touchStart', [from]); await wait(30)
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', [[from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]])
      await wait(16)
    }
    await touch('touchEnd')
    await wait(900) // Observation window: this swipe must open neither a menu nor a drawer.
  }
  const menuTitles = () => [...document.querySelectorAll('.menu .menu-item-title')].map((e) => e.textContent)
  // Keep the existing emulated-phone dismissal sequence and its DOM-removal fallback.
  const closeMenu = async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wait(400)
    document.querySelector('.menu')?.remove()
    await wait(200)
  }
`

// Keep the existing scenario budget while input admission runs outside a single renderer eval.
const run = async <T>(body: string): Promise<T> =>
  JSON.parse(
    await evalLong(
      `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String((e && e.stack) || e) } }
    })()`,
      120_000
    )
  ) as T

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
interface Report {
  button: Box | null
  slot: Box | null
  tucked: boolean
  under: Box[]
  screen: { width: number; height: number }
}

/** Its place inside the screen, and above everything at the bottom its column meets. */
function standsClear(r: Report): void {
  const b = r.slot!
  expect(b).not.toBeNull()
  expect(b.left).toBeGreaterThanOrEqual(0)
  expect(b.right).toBeLessThanOrEqual(r.screen.width)
  expect(b.top).toBeGreaterThan(r.screen.height / 2)
  expect(r.under.length).toBeGreaterThan(0)
  for (const u of r.under) {
    const sameColumn = u.right > b.left && u.left < b.right
    if (sameColumn) expect(b.bottom).toBeLessThanOrEqual(u.top)
  }
}

describe.skipIf(!available)('the quick button on a phone', () => {
  let savedQuick: unknown = null
  let size: [number, number] = [0, 0]

  beforeAll(async () => {
    attachDebugger()
    const epub = Buffer.from(buildRichEpub()).toString('base64')
    const lines = Array.from(
      { length: 120 },
      (_, i) => `Paragraph ${i + 1}. Some ordinary words to read, long enough to wrap on a phone.`
    ).join('\n\n')
    savedQuick = evalJson<unknown>('window.__abeleTest.AbeleConfig.getInstance().quickButton')
    size = evalJson<[number, number]>(
      `require('@electron/remote').getCurrentWindow().getContentSize()`
    )
    evalRaw(
      `(async () => {
        const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (old) await app.vault.delete(old, true)
        await app.vault.createFolder(${JSON.stringify(DIR)})
        await app.vault.create(${JSON.stringify(NOTE)}, ${JSON.stringify(lines)})
        const bytes = Uint8Array.from(atob(${JSON.stringify(epub)}), (c) => c.charCodeAt(0))
        await app.vault.createBinary(${JSON.stringify(BOOK)}, bytes.buffer)
        app.saveLocalStorage('abele-quick-button-away', null)
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.quickButton = { enabled: true, tablet: false, side: 'right', lift: 0, actions: [
          { id: 'e2e1', type: 'command', commandId: 'abele:open-documentation', scriptName: '', name: 'Documentation', icon: 'life-buoy' },
        ] }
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
        app.saveLocalStorage('abele-quick-button-away', null)
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.quickButton = ${JSON.stringify(savedQuick)}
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

  it('in a note: above the navigation bar, a menu on a tap, tucked by a scroll, gone while typing', async () => {
    const r = await run<{
      error?: string
      rest?: Report
      menu?: string[]
      scrolled?: Report
      back?: Report
      typing?: boolean
    }>(`
      app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse()
      const leaf = app.workspace.getLeaf(false)
      await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}), { state: { mode: 'preview' } })
      await until(() => fab())
      await wait(800) // Keep the note's initial rendering/scroll-restoration dwell.
      document.activeElement?.blur?.()
      const rest = await report('.mobile-navbar', false)
      await shoot('note')
      await tapFab()
      await until(() => menuTitles().includes('Documentation') && menuTitles().includes('Command palette') && still(document.querySelector('.menu')))
      const menu = menuTitles()
      await shoot('note-menu')
      await closeMenu()
      const scroller = leaf.view.containerEl.querySelector('.markdown-preview-view')
      for (let i = 0; i < 8; i++) { scroller.scrollTop += 60; await wait(60) }
      const scrolled = await report('.mobile-navbar', true)
      await shoot('note-tucked')
      for (let i = 0; i < 4; i++) { scroller.scrollTop -= 60; await wait(60) }
      const back = await report('.mobile-navbar', false)
      await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: 'source' } })
      if (!await until(() => leaf.view.getMode() === 'source' && leaf.view.editor))
        throw new Error('note editor did not become ready')
      leaf.view.editor.focus()
      await until(() => !fab())
      const typing = !fab()
      leaf.view.editor.blur?.(); document.activeElement?.blur?.()
      return { rest, menu, scrolled, back, typing }
    `)
    expect(r.error).toBeUndefined()
    standsClear(r.rest!)
    expect(r.rest!.tucked).toBe(false)
    expect(r.menu).toContain('Documentation')
    expect(r.menu).toContain('Command palette')
    expect(r.scrolled!.tucked).toBe(true)
    expect(r.back!.tucked).toBe(false)
    expect(r.typing).toBe(true)
  })

  it('in a note: a swipe to the edge puts it away through a reload, a tap brings it back', async () => {
    const opened = await run<{
      error?: string
      before?: Report
      away?: Report
      drawer?: boolean
      menu?: boolean
    }>(`
      app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse()
      const leaf = app.workspace.getLeaf(false)
      await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}), { state: { mode: 'preview' } })
      await until(() => fab())
      await wait(800)
      document.activeElement?.blur?.()
      // From the top of the note, where a scroll has not tucked it.
      const top = leaf.view.containerEl.querySelector('.markdown-preview-view')
      top.scrollTop = 40; await wait(100); top.scrollTop = 0
      const before = await report('.mobile-navbar', false)
      before.hiddenNav = document.body.classList.contains('is-hidden-nav')
      const r = fab().getBoundingClientRect()
      const y = r.top + r.height / 2
      await swipe([r.left + r.width / 2, y], [innerWidth - 2, y + 4])
      const away = await report('.mobile-navbar', true)
      await shoot('swiped-away')
      return { before, away, drawer: !app.workspace.rightSplit.collapsed, menu: !!document.querySelector('.menu') }
    `)
    expect(opened.error).toBeUndefined()
    expect(opened.before, JSON.stringify(opened.before)).toMatchObject({ tucked: false })
    expect(opened.away!.tucked).toBe(true)
    // A sliver at the edge, still on screen to tap.
    expect(opened.away!.button!.left).toBeGreaterThanOrEqual(opened.away!.screen.width - 24)
    expect(opened.away!.button!.left).toBeLessThan(opened.away!.screen.width)
    // The swipe was the button's, not Obsidian's: no sidebar came out, no menu opened.
    expect(opened.drawer).toBe(false)
    expect(opened.menu).toBe(false)

    await reload('window.location.reload()')
    const after = await run<{ error?: string; reloaded?: Report; back?: Report; menu?: boolean }>(`
      const leaf = app.workspace.getLeaf(false)
      await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}), { state: { mode: 'preview' } })
      await until(() => fab())
      await wait(800)
      document.activeElement?.blur?.()
      const scroller = leaf.view.containerEl.querySelector('.markdown-preview-view')
      for (let i = 0; i < 4; i++) { scroller.scrollTop += 60; await wait(60) }
      for (let i = 0; i < 4; i++) { scroller.scrollTop -= 60; await wait(60) }
      const reloaded = await report('.mobile-navbar', true)
      await tapFab()
      const back = await report('.mobile-navbar', false)
      await shoot('brought-back')
      const menu = !!document.querySelector('.menu')
      return { reloaded, back, menu }
    `)
    expect(after.error).toBeUndefined()
    // Still away after a reload and a scroll up and down.
    expect(after.reloaded!.tucked).toBe(true)
    expect(after.back!.tucked).toBe(false)
    expect(after.menu).toBe(false)
    standsClear(after.back!)
  }, 180_000)

  it('in a book: a sliver above the line under the page, the book’s own items on a tap', async () => {
    const r = await run<{
      error?: string
      rest?: Report
      menu?: string[]
      turned?: Report
    }>(`
      for (const l of app.workspace.getLeavesOfType('abele-book')) l.detach()
      const leaf = app.workspace.getLeaf(false)
      await leaf.setViewState({ type: 'abele-book', state: { file: ${JSON.stringify(BOOK)} }, active: true })
      const view = leaf.view
      if (!await until(() => view.model?.status === 'ready', 15000)) throw new Error('reader did not become ready')
      // From the first chapter, whatever place an earlier run left the book at.
      // Keep this dwell and the one before turning: the progress watcher deliberately ignores
      // the first two seconds in a book, with no observable completion signal.
      await view.engine.goTo(view.model.toc[0].href); await wait(800)
      await until(() => fab())
      const rest = await report('.abele-book-reader__foot, .mobile-navbar', true)
      await shoot('book')
      await tapFab()
      await until(() => menuTitles().includes('Search in the book') && menuTitles().includes('Highlights') && still(document.querySelector('.menu')))
      const menu = menuTitles()
      await shoot('book-menu')
      await closeMenu()
      await wait(1500)
      const turn = async () => {
        const before = view.engine.lastLocation?.cfi
        await view.engine.next()
        if (!await until(() => view.engine.lastLocation?.cfi !== before)) throw new Error('book did not turn the page')
      }
      await turn()
      await turn()
      const turned = await report('.abele-book-reader__foot', true)
      await shoot('book-tucked')
      leaf.detach()
      return { rest, menu, turned }
    `)
    expect(r.error).toBeUndefined()
    standsClear(r.rest!)
    // The page is text to the edges: it rests as a sliver at the edge, in the margin.
    expect(r.rest!.tucked).toBe(true)
    expect(r.rest!.button!.left).toBeGreaterThanOrEqual(r.rest!.screen.width - 24)
    expect(r.rest!.button!.left).toBeLessThan(r.rest!.screen.width)
    expect(r.menu).toContain('Search in the book')
    expect(r.menu).toContain('Highlights')
    expect(r.turned!.tucked).toBe(true)
  })

  it('over the chat: above its message box, with a new chat in the menu', async () => {
    const r = await run<{ error?: string; rest?: Report; menu?: string[] }>(`
      app.commands.executeCommandById('abele:show-ai-sidebar')
      await until(() => !app.workspace.rightSplit.collapsed && document.querySelector('.workspace-drawer .abele-chat-input'))
      await wait(1200) // Obsidian's drawer-opening sequence remains outside this migration.
      document.activeElement?.blur?.()
      await until(() => fab())
      const rest = await report('.workspace-drawer .abele-chat-input')
      await shoot('chat')
      await tapFab()
      await until(() => menuTitles().includes('Start a new chat') && still(document.querySelector('.menu')))
      const menu = menuTitles()
      await shoot('chat-menu')
      await closeMenu()
      app.workspace.rightSplit.collapse()
      return { rest, menu }
    `)
    expect(r.error).toBeUndefined()
    standsClear(r.rest!)
    expect(r.menu).toContain('Start a new chat')
  })
})
