import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * A PDF as one continuous scroll, in the running app: pages under each other, only those near the
 * screen drawn, the page being read reported as the scroll moves, links and the place kept, zoom
 * by keys and pinch, and the switch back to pages. The PDF is `buildLongPdf` — forty pages —
 * written for the run; the settings are put back after it. The same on a phone at 390×844.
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
} from './helpers/obsidianCli'
import { buildLongPdf, buildPlainPdf } from '../fixtures/books/pdfFixture'
import { shotDir } from './helpers/shots'
import { until, WAIT_PRELUDE } from './helpers/wait'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Abele reader scroll e2e'
const LONG = `${DIR}/long.pdf`
const PLAIN = `${DIR}/plain.pdf`

const PRELUDE = `
  ${WAIT_PRELUDE}
  const ready = async (fn, label) => {
    const value = await until(fn)
    if (!value) throw Error('Timed out: ' + label)
    return value
  }
  const pageReady = async (view, index = view.engine.renderer.index) => {
    let previous = ''
    return ready(() => {
      const renderer = view.engine.renderer
      if (renderer.index !== index) return false
      const doc = renderer.getContents().find(c => c.index === index || c.index === undefined)?.doc
      const image = doc?.querySelector('#canvas img')
      const bounds = doc?.defaultView?.frameElement?.getBoundingClientRect()
      if (!image?.complete || !image.naturalWidth || !bounds?.width || !bounds.height) return false
      const position = JSON.stringify([bounds.left, bounds.top, bounds.width, bounds.height])
      const stable = position === previous
      previous = position
      return stable && doc
    }, 'PDF page ' + index + ' drawn and settled')
  }
  const written = async (view, path) => ready(async () => {
    const file = window.__abeleTest.AbeleConfig.getInstance().reader.placesPath || 'abele-book-places.json'
    const places = JSON.parse(await app.vault.adapter.read(file))
    return Object.values(places).some(p => p.path === path && p.cfi === view.engine.lastLocation?.cfi)
  }, 'PDF place persisted')
  const open = async (path) => {
    // Closing the last tab rebuilds its tab group on a later turn.
    const leaf = await ready(() => (${createFixtureTab})(app.workspace), 'reader tab group')
    await leaf.setViewState({ type: 'abele-book', state: { file: path }, active: true })
    const view = leaf.view
    await ready(() => view.model?.status === 'ready', 'reader ready')
    await pageReady(view)
    return { leaf, view }
  }
  const settings = async (over) => {
    const cfg = window.__abeleTest.AbeleConfig.getInstance()
    cfg.reader = { ...cfg.reader, ...over }
    await cfg.saveSettings()
  }
`

// Poll the probe so native-input admission and rendering do not share one eval deadline.
const run = async <T>(body: string): Promise<T> =>
  JSON.parse(
    await evalLong(
      `(async () => { ${PRELUDE}
      try { ${body} } catch (e) { return { error: String(e) + '\\n' + String((e && e.stack) || '') } }
    })()`,
      44_000
    )
  ) as T

describe.skipIf(!available)('a PDF as one continuous scroll', () => {
  let saved: unknown = null

  beforeAll(() => {
    saved = evalJson<unknown>('window.__abeleTest.AbeleConfig.getInstance().reader')
    const files = {
      'long.pdf': Buffer.from(buildLongPdf(40)).toString('base64'),
      'plain.pdf': Buffer.from(buildPlainPdf()).toString('base64'),
    }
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
        cfg.reader = { ...cfg.reader, pdfLayout: 'scrolled', pdfZoom: 'fit-width' }
        await cfg.saveSettings()
        return 'ok'
      })()`,
      44_000
    )
  }, 60_000)

  afterAll(() => {
    evalRaw(
      `(async () => {
        for (const leaf of app.workspace.getLeavesOfType('abele-book')) leaf.detach()
        // Kept on this side: the phone part reloads the app, and the page's own memory with it.
        const cfg = window.__abeleTest.AbeleConfig.getInstance()
        cfg.reader = ${JSON.stringify(saved)}
        await cfg.saveSettings()
        const dir = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
        if (dir) await app.vault.delete(dir, true)
        return 'ok'
      })()`,
      44_000
    )
  }, 60_000)

  it('lays the pages under each other and draws only those near the screen', async () => {
    const r = await run<{
      error?: string
      tag?: string
      slots?: number
      drawn?: number[]
      afterScroll?: { index: number; chapter: string; drawn: number[] }
      findings?: string[]
      sandbox?: string | null
    }>(`
      const { leaf, view } = await open(${JSON.stringify(LONG)})
      await view.engine.goTo(0)
      await pageReady(view, 0)
      const r = view.engine.renderer
      const drawn = () => r.getContents().map((c) => c.index).sort((a, b) => a - b)
      const out = { tag: r.localName.replace(/-[a-z]{6}$/, ''), drawn: drawn(), findings: view.pages.flatMap((p) => p.findings), sandbox: view.pages[0]?.sandbox }
      // Scrolled by hand, the way a person scrolls: the page being read follows.
      for (let i = 0; i < 12; i++) {
        const before = view.model.fraction
        await r.next()
        await ready(() => view.model.fraction > before, 'scroll progress')
      }
      await pageReady(view)
      await ready(() => !drawn().includes(0) && drawn().includes(r.index) && view.model.chapter === 'Page ' + (r.index + 1) + ' of 40', 'scrolled page and recycled frames')
      out.afterScroll = { index: r.index, chapter: view.model.chapter, drawn: drawn() }
      leaf.detach()
      return out
    `)
    expect(r.error).toBeUndefined()
    expect(r.tag).toBe('abele-pdf-scroll')
    expect(r.drawn!.length).toBeGreaterThan(0)
    expect(r.drawn!.length).toBeLessThan(8)
    expect(r.drawn).toContain(0)
    expect(r.findings).toEqual([])
    expect(r.sandbox).toBe('allow-same-origin')
    expect(r.afterScroll!.index).toBeGreaterThan(3)
    expect(r.afterScroll!.chapter).toBe(`Page ${r.afterScroll!.index + 1} of 40`)
    expect(r.afterScroll!.drawn).toContain(r.afterScroll!.index)
    expect(r.afterScroll!.drawn).not.toContain(0)
    expect(r.afterScroll!.drawn.length).toBeLessThan(10)
  })

  it('follows links and the outline, and opens again on the page it was left on', async () => {
    const r = await run<{
      error?: string
      afterLink?: number
      afterToc?: number
      reopened?: number
    }>(`
      let { leaf, view } = await open(${JSON.stringify(PLAIN)})
      await view.engine.goTo(0)
      await pageReady(view, 0)
      const doc = await ready(() => view.engine.renderer.getContents().find((c) => c.index === 0 && c.doc?.querySelector('.annotationLayer a[href^="["]'))?.doc, 'page link on page one')
      doc.querySelector('.annotationLayer a[href^="["]').click()
      await ready(() => view.engine.renderer.index === 3, 'page the link leads to')
      const afterLink = view.engine.renderer.index
      await view.engine.goTo(view.model.toc[0].children[0].href)
      await ready(() => view.engine.renderer.index === 1, 'page of the outline entry')
      const afterToc = view.engine.renderer.index
      await view.engine.goTo(2)
      await pageReady(view, 2)
      await written(view, ${JSON.stringify(PLAIN)})
      leaf.detach()
      ;({ leaf, view } = await open(${JSON.stringify(PLAIN)}))
      await pageReady(view, 2)
      const reopened = view.engine.renderer.index
      leaf.detach()
      return { afterLink, afterToc, reopened }
    `)
    expect(r.error).toBeUndefined()
    expect(r.afterLink).toBe(3)
    expect(r.afterToc).toBe(1)
    expect(r.reopened).toBe(2)
  })

  it('zooms by keys and by a pinch, keeping the page being read, and back to the setting', async () => {
    const r = await run<{
      error?: string
      before?: number
      afterIn?: number
      afterPinch?: number
      reset?: number
      index?: number
      same?: boolean
    }>(`
      const { leaf, view } = await open(${JSON.stringify(LONG)})
      await view.engine.goTo(5)
      await pageReady(view, 5)
      const r = view.engine.renderer
      const before = r.scale
      view.zoom('in')
      await ready(() => r.scale > before, 'key zoom applied')
      await pageReady(view, 5)
      const afterIn = r.scale
      const doc = r.getContents().find((c) => c.index === r.index).doc
      doc.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true }))
      await ready(() => r.scale > afterIn, 'wheel zoom applied')
      await pageReady(view, 5)
      const afterPinch = r.scale
      const index = r.index
      view.zoom('reset')
      await ready(() => Math.abs(r.scale - before) < 0.0005, 'zoom reset applied')
      await pageReady(view, 5)
      const out = { before, afterIn, afterPinch, reset: r.scale, index, same: r.index === 5 }
      leaf.detach()
      return out
    `)
    expect(r.error).toBeUndefined()
    expect(r.afterIn!).toBeGreaterThan(r.before!)
    expect(r.afterPinch!).toBeGreaterThan(r.afterIn!)
    expect(r.index).toBe(5)
    expect(r.reset).toBeCloseTo(r.before!, 3)
    expect(r.same).toBe(true)
  })

  it('switches to pages and back at the same page', async () => {
    const r = await run<{
      error?: string
      paged?: string
      pagedIndex?: number
      back?: string
      backIndex?: number
    }>(`
      let { leaf, view } = await open(${JSON.stringify(LONG)})
      await view.engine.goTo(7)
      await pageReady(view, 7)
      await written(view, ${JSON.stringify(LONG)})
      await settings({ pdfLayout: 'paginated' })
      await ready(() => view.engine?.renderer?.localName.startsWith('foliate-fxl-') && view.model.status === 'ready', 'paginated PDF renderer')
      await pageReady(view, 7)
      const paged = view.engine.renderer.localName.replace(/-[a-z]{6}$/, '')
      const pagedIndex = view.engine.renderer.index
      await settings({ pdfLayout: 'scrolled' })
      await ready(() => view.engine?.renderer?.localName.startsWith('abele-pdf-scroll-') && view.model.status === 'ready', 'scrolled PDF renderer')
      await pageReady(view, 7)
      const out = { paged, pagedIndex, back: view.engine.renderer.localName.replace(/-[a-z]{6}$/, ''), backIndex: view.engine.renderer.index }
      leaf.detach()
      return out
    `)
    expect(r.error).toBeUndefined()
    expect(r.paged).toBe('foliate-fxl')
    expect(r.pagedIndex).toBe(7)
    expect(r.back).toBe('abele-pdf-scroll')
    expect(r.backIndex).toBe(7)
  })

  describe('on a phone', () => {
    const PHONE = { width: 390, height: 844 }
    let size: [number, number] = [0, 0]
    const reload = async (how: string): Promise<void> => {
      await reloadApp(how)
    }
    const setWindowSize = async (w: number, h: number) => {
      evalRaw(
        `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${w}, ${h}); return 'ok' })()`,
        30_000
      )
      const resized = await until(() => {
        const size = evalJson<number[]>(
          `require('@electron/remote').getCurrentWindow().getContentSize()`
        )
        return size[0] === w && size[1] === h
      })
      if (!resized) throw Error('PDF scroll window did not resize')
    }

    beforeAll(async () => {
      size = evalJson<[number, number]>(
        `require('@electron/remote').getCurrentWindow().getContentSize()`
      )
      await reload(phoneEntry(PHONE.width, PHONE.height))
    }, 180_000)

    afterAll(async () => {
      if (size[0]) await setWindowSize(size[0], size[1])
      await reload('app.emulateMobile(false)')
    }, 180_000)

    it('fits the page to the screen’s width, keeps clear of the bars, and scrolls', async () => {
      const r = await run<{
        error?: string
        phone?: boolean
        pageWidth?: number
        over?: number
        underBar?: number
        moved?: boolean
        shot?: string
      }>(`
        const { leaf, view } = await open(${JSON.stringify(LONG)})
        await view.engine.goTo(0)
        await pageReady(view, 0)
        const frame = view.engine.renderer.getContents().find((c) => c.index === 0).doc.defaultView.frameElement.getBoundingClientRect()
        const whole = view.contentEl.querySelector('.abele-book-reader').getBoundingClientRect()
        const bar = document.querySelector('.mobile-navbar')?.getBoundingClientRect()
        const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
        const shot = ${JSON.stringify(shotDir('abele-phone') + '/book-pdf-scroll.png')}
        if (img) { require('fs').mkdirSync(${JSON.stringify(shotDir('abele-phone'))}, { recursive: true }); require('fs').writeFileSync(shot, img.toPNG()) }
        await view.engine.renderer.next()
        await ready(() => view.model.fraction > 0.03, 'phone scroll progress')
        await pageReady(view)
        const out = {
          phone: document.body.classList.contains('is-phone'),
          pageWidth: Math.round(frame.width),
          over: Math.max(0, Math.round(Math.max(frame.right, whole.right) - window.innerWidth)),
          underBar: bar && bar.height ? Math.max(0, Math.round(whole.bottom - bar.top)) : 0,
          moved: view.model.fraction > 0.03,
          shot: img ? shot : 'no picture',
        }
        leaf.detach()
        return out
      `)
      expect(r.error).toBeUndefined()
      expect(r.phone).toBe(true)
      // The whole width, less the gaps either side.
      expect(r.pageWidth).toBeGreaterThan(PHONE.width - 40)
      expect(r.over).toBe(0)
      expect(r.underBar).toBe(0)
      expect(r.moved).toBe(true)
    })
  })
})
