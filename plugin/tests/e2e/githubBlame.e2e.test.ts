/** File blame at 390 px and on the real phone: virtual rows, details, navigation and no overflow. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalJson,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import {
  enableGithub,
  evalAsync,
  PRELUDE,
  restoreGithub,
  startFakeGithub,
  type FakeGithub,
} from './helpers/githubLive'
import { onPhone, targets } from './helpers/target'
import { longPress } from './helpers/phone'
import { shotDir } from './helpers/shots'
import { modalMotion } from './helpers/modalMotion'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const SHOTS = shotDir('abele-phone')

describe.skipIf(!available)('file blame on a phone', () => {
  let gh: FakeGithub
  let size: [number, number] | undefined
  beforeAll(async () => {
    gh = await startFakeGithub()
    if (!onPhone()) {
      size = evalJson(`[...require('@electron/remote').getCurrentWindow().getContentSize()]`)
      await enterPhone(390, 844)
    }
    enableGithub(gh.origin, false)
  }, 180_000)
  afterAll(async () => {
    try {
      restoreGithub()
    } finally {
      await gh?.stop()
    }
    if (size) {
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]}, ${size[1]})`
      )
      await reloadApp('app.emulateMobile(false)')
    }
  }, 120_000)

  it('fits the phone layout, draws only visible attribution and keeps line selection working', () => {
    const report = evalAsync<{
      phone: boolean
      width: number
      sideways: number
      gutterWidth: number
      headers: number
      selected: boolean
      aligned: boolean
      shot: string
    }>(`(async () => {
      ${PRELUDE}
      const leaf = await openTab(${JSON.stringify(`${gh.web}/blob/main/src/long.ts`)})
      const root = leaf.view.containerEl
      const toggle = await until(() => root.querySelector('button[aria-label="Toggle line blame"]'))
      if (!toggle) throw Error('No blame toggle: ' + root.textContent.slice(0, 700))
      toggle.click()
      if (!(await until(() => root.querySelector('.abele-github-blame-range__open')))) throw Error('No attribution')
      // Wait for CodeMirror's measurement after the teleported range labels arrive.
      let previous = ''
      if (!(await until(() => {
        const rects = JSON.stringify([...root.querySelectorAll('.cm-line, .abele-github-blame-range')].map(e => {
          const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]
        }))
        const same = rects === previous; previous = rects; return same
      }))) throw Error('Layout did not settle')
      const editor = root.querySelector('.cm-editor')
      const gutter = root.querySelector('.abele-github-blame')
      const first = root.querySelector('.abele-github-blame-range')
      const line = root.querySelector('.cm-line')
      const numbers = root.querySelectorAll('.cm-lineNumbers .cm-gutterElement')
      const number = [...numbers].find(e => e.textContent === '2')
      number.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      number.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }))
      await until(() => root.querySelector('.abele-github-code__line_target'))
      const path = ${JSON.stringify(`${SHOTS}/github-blame.png`)}
      if (window.__e2eHost) await window.__e2eHost.shot(path)
      else {
        require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true })
        const image = await require('@electron/remote').getCurrentWebContents().capturePage()
        require('fs').writeFileSync(path, image.toPNG())
      }
      return {
        phone: document.body.classList.contains('is-phone'), width: innerWidth,
        sideways: root.scrollWidth - root.clientWidth,
        gutterWidth: gutter.getBoundingClientRect().width,
        headers: root.querySelectorAll('.abele-github-blame-range').length,
        selected: !!root.querySelector('.abele-github-code__line_target'),
        aligned: Math.abs(first.getBoundingClientRect().top - line.getBoundingClientRect().top) < 3,
        shot: path,
      }
    })()`)
    console.info(JSON.stringify(report))
    expect(report.phone).toBe(true)
    if (!onPhone()) expect(report.width).toBe(390)
    expect(report.sideways).toBe(0)
    expect(report.gutterWidth).toBeGreaterThan(60)
    expect(report.gutterWidth).toBeLessThan(160)
    expect(report.headers).toBeGreaterThan(0)
    expect(report.headers).toBeLessThan(100)
    expect(report.selected).toBe(true)
    expect(report.aligned).toBe(true)
    expect(report.shot).toMatch(/\.png$/)
  })

  it('shows full details on a long press and opens the range commit in the same tab', () => {
    const at = evalAsync<{ x: number; y: number }>(`(async () => {
      ${PRELUDE}
      const button = githubLeaves()[0].view.containerEl.querySelector('.abele-github-blame-range__open')
      button.scrollIntoView({ block: 'center' })
      let previous = '', observed
      const point = await until(() => {
        const r = button.getBoundingClientRect()
        const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
        const hit = button.ownerDocument.elementFromPoint(x, y)
        const hittable = button.isConnected && placeInView(button).inView && button.contains(hit)
        observed = { x, y, hittable, hit: hit?.getAttribute('class') }
        const current = hittable ? x + ',' + y : ''
        const stable = current && current === previous
        previous = current
        return stable && { x, y }
      })
      if (!point) throw Error('Range did not receive a stable hit: ' + JSON.stringify(observed))
      return point
    })()`)
    if (onPhone()) longPress(at.x, at.y)
    else
      evalRaw(`(() => {
      const button = document.elementFromPoint(${at.x}, ${at.y}).closest('button')
      button.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', button: 0, clientX: ${at.x}, clientY: ${at.y}, bubbles: true }))
      return 'pressed'
    })()`)
    const result = evalAsync<{
      details: string
      sameLeaf: boolean
      url: string
      sideways: number
    }>(`(async () => {
      ${PRELUDE}
      const pages = window.__e2eHost?.surfaces ?? document
      const modal = await until(() => pages.querySelector('.modal:has(.abele-github-blame-details)'))
      ${modalMotion}
      if (!modal) throw Error('Long press did not show details')
      const details = modal.textContent
      if (!(await until(() => modal.getBoundingClientRect().height > 0))) throw Error('Details not laid out')
      await modalReady(modal)
      const shot = ${JSON.stringify(`${SHOTS}/github-blame-details.png`)}
      if (window.__e2eHost) await window.__e2eHost.shot(shot)
      else {
        const image = await require('@electron/remote').getCurrentWebContents().capturePage()
        require('fs').writeFileSync(shot, image.toPNG())
      }
      const content = modal.querySelector('.modal-content')
      const sideways = content.scrollWidth - content.clientWidth
      const leaf = githubLeaves()[0]
      const open = [...modal.querySelectorAll('button')].find(b => b.textContent === 'Open commit')
      const container = modal.closest('.modal-container')
      open.click()
      if (!(await until(() => leaf.view.model.url.includes('/commit/') && !pages.querySelector('.abele-github-blame-details')))) throw Error('Commit did not open')
      await modalDetached(container)
      return { details, sideways, sameLeaf: githubLeaves()[0] === leaf, url: leaf.view.model.url }
    })()`)
    expect(result.sideways).toBe(0)
    expect(result.details).toContain('Full sample explanation for this range.')
    expect(result.details).toContain('4 Mar 2025')
    expect(result.sameLeaf).toBe(true)
    expect(result.url).toContain('/commit/')
  })

  it('draws attribution near a linked line far down the file without expanding every range', () => {
    const report = evalAsync<{
      marked: boolean
      lateRange: boolean
      count: number
      togglePinned: boolean
      toggleHit: boolean
      toggleObstruction: string | null
      toggledOff: boolean
    }>(`(async () => {
      ${PRELUDE}
      const leaf = githubLeaves()[0]
      await leaf.setViewState({ type: 'abele-github', state: { url: ${JSON.stringify(`${gh.web}/blob/main/src/long.ts#L350`)} }, active: true })
      const root = leaf.view.containerEl
      if (!(await until(() => root.querySelector('.abele-github-code__line_target')?.textContent.includes('setting350')))) throw Error('Linked line missing: ' + root.textContent.slice(0, 700))
      // A quick return from the commit can reuse the still-visible file pane with blame on.
      const blameToggle = root.querySelector('button[aria-label="Toggle line blame"]')
      if (blameToggle.getAttribute('aria-pressed') !== 'true') blameToggle.click()
      // The compact gutter paints author/date; its native tooltip retains the range message.
      const lateRange = () => [...root.querySelectorAll('.abele-github-blame-range__open')].some(e => e.getAttribute('aria-label')?.includes('Sample attribution 88'))
      if (!(await until(lateRange))) throw Error('Late attribution missing')
      const report = {
        marked: placeInView(root.querySelector('.abele-github-code__line_target')).inView,
        lateRange: lateRange(),
        count: root.querySelectorAll('.abele-github-blame-range').length,
      }
      const toggle = root.querySelector('button[aria-label="Toggle line blame"]')
      const main = root.querySelector('.abele-github-layout__main')
      const initial = main.scrollTop
      // A user scroll interrupts the link's settling pin; a bare scrollTop assignment does not.
      main.dispatchEvent(new Event('wheel', { bubbles: true }))
      main.scrollTop += 240
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      // File actions stay pinned with the path while reading deeper in the file.
      report.togglePinned = toggle.getBoundingClientRect().top >= main.getBoundingClientRect().top && toggle.getBoundingClientRect().bottom <= main.getBoundingClientRect().bottom && main.scrollTop - initial > 200
      const box = toggle.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      report.toggleHit = toggle === hit || toggle.contains(hit)
      report.toggleObstruction = report.toggleHit ? null : hit?.outerHTML.slice(0, 500) ?? 'No hit'
      const shot = ${JSON.stringify(`${SHOTS}/github-blame-sticky.png`)}
      if (window.__e2eHost) await window.__e2eHost.shot(shot)
      else {
        const image = await require('@electron/remote').getCurrentWebContents().capturePage()
        require('fs').writeFileSync(shot, image.toPNG())
      }
      toggle.click()
      report.toggledOff = !!(await until(() => !root.querySelector('.abele-github-blame')))
      return report
    })()`)
    expect(report.marked).toBe(true)
    expect(report.lateRange).toBe(true)
    expect(report.count).toBeLessThan(100)
    expect(report.togglePinned).toBe(true)
    expect(report.toggleHit, report.toggleObstruction ?? undefined).toBe(true)
    expect(report.toggledOff).toBe(true)
  })
})
