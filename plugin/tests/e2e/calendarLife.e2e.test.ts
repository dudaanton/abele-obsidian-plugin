import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { dateRelativeScript } from './helpers/dateRelativeClock'
/**
 * The calendar's life in weeks in the running app: a folder of notes and a `.base` over it
 * opening on the Life layout, first with no birth date — the prompt, filled in and saved —
 * then drawn: weeks lived and left, this week listed under the grid, a week years back pressed
 * on the canvas and listed instead. Then the same on a phone (390×844 under `emulateMobile`):
 * fifty-two weeks across with nothing past the right edge, and a finger's tap picking a week.
 * Pictures of each go to `/tmp/abele-phone/calendar-life-*.png`.
 *
 * The birth date and life expectancy the vault had are put back afterwards, and everything
 * made is removed: the fixture vault holds `ScaleTest/` and nothing else.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  enterPhone,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { lifeSummary, lifeWeekOf } from '@/bases/lifeWeeks'
import { shotDir } from './helpers/shots'
import { measureAnimationWork } from '../helpers/calendarAnimationWork'
import { closeFixtureLeaves } from './helpers/fixtureBoundary'

const PHONE = { width: 390, height: 844 }
const SHOTS = shotDir('abele-phone')
const FOLDER = 'CalendarLifeE2E'
const BIRTH = '1990-05-17'
const available = isObsidianRunning() && hasTestApi()

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const evalAsync = <T>(script: string, timeoutMs = 60_000): T =>
  JSON.parse(evalRaw(dateRelativeScript(script), timeoutMs)) as T

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const today = dayOf(new Date(2032, 5, 15, 12))
const OLD_DAY = '2001-03-10'
const thisWeek = lifeWeekOf(BIRTH, today)!.index
const oldWeek = lifeWeekOf(BIRTH, OLD_DAY)!.index
const summary = lifeSummary(BIRTH, 80, today)

const note = (fm: Record<string, string>) =>
  `---\ntype: task\n${Object.entries(fm)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join('\n')}\n---\n\n`

const FILES: Record<string, string> = {
  'Standup.md': note({ date: today }),
  'Review.md': note({ date: today }),
  'School play.md': note({ date: OLD_DAY }),
}

const BASE = `filters:
  and:
    - file.inFolder("${FOLDER}/Tasks")
views:
  - type: abele-calendar
    name: Calendar
    mode: life
`

const PRELUDE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) { const v = fn(); if (v) return v; await wait(100) }
    return null
  }
  const need = async (fn, what) => {
    const value = await until(fn, 15000)
    if (!value) throw Error('Timed out: ' + what)
    return value
  }
  /** The same reading five times in a row, 100 ms apart. */
  const still = async (read, what) => {
    const deadline = Date.now() + 15000
    let last, same = 0
    while (Date.now() < deadline) {
      const now = JSON.stringify(read())
      same = now === last ? same + 1 : 0
      last = now
      if (same >= 4) return
      await wait(100)
    }
    throw Error('Never came to rest: ' + what + '; last ' + last)
  }
  const name = (el) => el.tagName.toLowerCase() + '.' + [...el.classList].join('.')
  const overEdge = (root) => {
    const edge = Math.min(root.getBoundingClientRect().right, window.innerWidth)
    const over = []
    for (const el of root.querySelectorAll('*')) {
      const s = getComputedStyle(el)
      if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'absolute') continue
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.right > edge + 1) over.push(name(el) + ' +' + Math.round(r.right - edge))
    }
    return over.slice(0, 12)
  }
  const picture = async (file) => {
    require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true })
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
        if (img) { require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/' + file, img.toPNG()); return file }
      } catch (e) { await wait(500) }
    }
    return 'no picture'
  }
  const openBase = async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(`${FOLDER}/Calendar.base`)})
    if (!file) return null
    const leaf = (${createFixtureTab})(app.workspace)
    await leaf.openFile(file)
    app.workspace.setActiveLeaf(leaf, { focus: true })
    return await until(() => leaf.view.containerEl.querySelector('.abele-calendar-base'), 15000)
  }
  const chips = (el) => el ? [...el.querySelectorAll('.abele-calendar-chip__title')].map((c) => c.textContent.trim()) : []
  /** The middle of a week's box on the canvas, from the grid the view says it drew. */
  const weekPoint = (canvas, index) => {
    const g = JSON.parse(canvas.dataset.grid)
    const column = index % 52, row = Math.floor(index / 52)
    const x = g.label + column * (g.cell + g.gap) + (column >= 26 ? g.half : 0) + g.cell / 2
    const y = g.top + row * (g.cell + g.gap) + Math.floor(row / 10) * g.decade + g.cell / 2
    const box = canvas.getBoundingClientRect()
    return [box.left + x, box.top + y]
  }
  const press = async (canvas, index) => {
    canvas.scrollIntoView({ block: 'nearest' })
    await still(() => [weekPoint(canvas, index), canvas.dataset.grid], 'the grid before a week is pressed')
    const [cx, cy] = weekPoint(canvas, index)
    canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx, clientY: cy }))
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: cx, clientY: cy }))
    const panel = () => canvas.closest('.abele-calendar-base').querySelector('.abele-calendar-base__life-week')
    await need(() => panel()?.dataset.week === String(index) && chips(panel()).length > 0, 'the pressed week listed under the grid')
  }
  const cfg = window.__abeleTest.AbeleConfig.getInstance()
`

const setWindowSize = async (width: number, height: number): Promise<void> => {
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  await pause(1500)
}

interface Report {
  error?: string
  phone?: boolean
  prompt?: boolean
  drawn?: boolean
  drawMs?: number
  drawFrames?: number
  wideCell?: number
  canvas?: [number, number]
  lived?: string
  left?: string
  percent?: string
  panelWeek?: string
  panelItems?: string[]
  pressedWeek?: string
  pressedItems?: string[]
  hint?: string
  over?: string[]
  shots?: string[]
}

describe.skipIf(!available)('the life in weeks of a calendar base', () => {
  let size: [number, number] = [0, 0]
  let saved = { birthDate: '', lifeExpectancy: 80 }
  let desktop: Report = {}
  let phone: Report = {}

  beforeAll(async () => {
    saved = evalAsync(`(async () => {
      const cfg = window.__abeleTest.AbeleConfig.getInstance()
      const saved = { birthDate: cfg.birthDate, lifeExpectancy: cfg.lifeExpectancy }
      cfg.birthDate = ''
      cfg.lifeExpectancy = 80
      await cfg.saveSettings()
      const old = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
      if (old) await app.vault.delete(old, true)
      await app.vault.createFolder(${JSON.stringify(`${FOLDER}/Tasks`)})
      const files = ${JSON.stringify(FILES)}
      for (const [name, content] of Object.entries(files)) {
        await app.vault.create(${JSON.stringify(`${FOLDER}/Tasks/`)} + name, content)
      }
      await app.vault.create(${JSON.stringify(`${FOLDER}/Calendar.base`)}, ${JSON.stringify(BASE)})
      // The base filters on the metadata cache, which reads the notes after they are created.
      const indexed = () => Object.keys(files).every((name) => {
        const file = app.vault.getAbstractFileByPath(${JSON.stringify(`${FOLDER}/Tasks/`)} + name)
        return file && app.metadataCache.getFileCache(file)?.frontmatter?.type === 'task'
      })
      for (let i = 0; i < 200 && !indexed(); i++) await new Promise((r) => setTimeout(r, 100))
      if (!indexed()) throw Error('Life calendar fixture metadata was not indexed')
      return JSON.stringify(saved)
    })()`)

    desktop = evalAsync<Report>(`(async () => {
      ${PRELUDE}
      const report = { shots: [] }
      try {
        const root = await openBase()
        if (!root) return { error: 'the calendar did not open' }
        const prompt = await need(() => root.querySelector('.abele-calendar-base__birth'), 'the birth date prompt')
        report.prompt = !!prompt
        report.shots.push(await picture('calendar-life-desktop-prompt.png'))
        const input = prompt?.querySelector('input')
        if (input) {
          input.value = ${JSON.stringify(BIRTH)}
          input.dispatchEvent(new Event('input', { bubbles: true }))
          await need(() => prompt.querySelector('button')?.disabled === false, 'the birth date can be saved')
          const work = (${measureAnimationWork.toString()})(window, () => performance.now())
          try {
            prompt.querySelector('button').click()
            const canvas = await until(() => {
              const el = root.querySelector('.abele-calendar-life__grid')
              return el?.dataset.grid && el.width > 0 ? el : null
            }, 15000)
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
            report.drawn = !!canvas && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)
          } finally {
            const measured = work.stop()
            report.drawMs = measured.maxMs
            report.drawFrames = measured.frames
          }
        }
        const panel = () => root.querySelector('.abele-calendar-base__life-week')
        await need(() => panel()?.dataset.week && chips(panel()).length > 1, 'this week listed under the grid')
        const canvas = root.querySelector('.abele-calendar-life__grid')
        report.canvas = canvas ? [canvas.width, canvas.height] : null
        report.lived = root.querySelector('.abele-calendar-life__lived')?.textContent.trim()
        report.left = root.querySelector('.abele-calendar-life__left')?.textContent.trim()
        report.percent = root.querySelector('.abele-calendar-life__percent')?.textContent.trim()
        report.panelWeek = panel()?.dataset.week
        report.panelItems = chips(panel())
        report.shots.push(await picture('calendar-life-desktop.png'))
        // With the sidebars away the boxes are big enough to carry their counts.
        const left = app.workspace.leftSplit, right = app.workspace.rightSplit
        const wasOpen = [!left?.collapsed, !right?.collapsed]
        const grid = () => [root.clientWidth, left?.collapsed, right?.collapsed, root.querySelector('.abele-calendar-life__grid')?.dataset.grid]
        left?.collapse?.(); right?.collapse?.()
        await need(() => left?.collapsed !== false && right?.collapsed !== false, 'both sidebars closed')
        await still(grid, 'the grid with the sidebars away')
        report.wideCell = JSON.parse(root.querySelector('.abele-calendar-life__grid')?.dataset.grid ?? '{}').cell
        report.shots.push(await picture('calendar-life-desktop-wide.png'))
        if (wasOpen[0]) left?.expand?.()
        if (wasOpen[1]) right?.expand?.()
        await still(grid, 'the grid with the sidebars back')
        if (canvas) {
          await press(canvas, ${oldWeek})
          report.pressedWeek = panel()?.dataset.week
          report.pressedItems = chips(panel())
          report.hint = root.querySelector('.abele-calendar-life__hint')?.textContent.trim()
          panel()?.scrollIntoView({ block: 'end' })
          await wait(300)
          report.shots.push(await picture('calendar-life-desktop-week.png'))
        }
      } catch (e) {
        report.error = String((e && e.message) || e)
      }
      return JSON.stringify(report)
    })()`)

    size = JSON.parse(
      evalRaw(`JSON.stringify(require('@electron/remote').getCurrentWindow().getContentSize())`)
    ) as [number, number]
    await enterPhone(PHONE.width, PHONE.height)

    phone = evalAsync<Report>(`(async () => {
      ${PRELUDE}
      const report = { phone: document.body.classList.contains('is-phone'), shots: [] }
      try {
        app.workspace.leftSplit?.collapse?.()
        app.workspace.rightSplit?.collapse?.()
        const root = await openBase()
        if (!root) return { ...report, error: 'the calendar did not open' }
        const canvas = await need(() => {
          const el = root.querySelector('.abele-calendar-life__grid')
          return el?.dataset.grid && el.width > 0 && el
        }, 'the weeks drawn on the phone')
        await still(() => [root.clientWidth, canvas.clientWidth, canvas.clientHeight, canvas.dataset.grid], 'the grid on the phone')
        report.canvas = canvas ? [canvas.clientWidth, canvas.clientHeight] : null
        report.over = overEdge(root)
        report.shots.push(await picture('calendar-life-phone.png'))
        if (canvas) {
          await press(canvas, ${oldWeek})
          const panel = root.querySelector('.abele-calendar-base__life-week')
          report.pressedWeek = panel?.dataset.week
          report.pressedItems = chips(panel)
          panel?.scrollIntoView({ block: 'end' })
          await wait(400)
          report.shots.push(await picture('calendar-life-phone-week.png'))
        }
      } catch (e) {
        report.error = String((e && e.message) || e)
      }
      return JSON.stringify(report)
    })()`)
    console.info(`\n  ${JSON.stringify({ desktop, phone })}\n`)
  }, 300_000)

  afterAll(async () => {
    if (!available) return
    try {
      evalRaw(
        `(async () => {
          await (${closeFixtureLeaves.toString()})(app.workspace.getLeavesOfType('bases').filter(leaf => leaf.view.file?.path?.startsWith(${JSON.stringify(FOLDER + '/')})))
          const folder = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
          if (folder) await app.vault.delete(folder, true)
          const cfg = window.__abeleTest.AbeleConfig.getInstance()
          cfg.birthDate = ${JSON.stringify(saved.birthDate)}
          cfg.lifeExpectancy = ${JSON.stringify(saved.lifeExpectancy)}
          await cfg.saveSettings()
          return 'removed'
        })()`,
        60_000
      )
    } catch (e) {
      console.warn('[abele e2e] calendar life fixture not removed', e)
    }
    if (size[0]) await setWindowSize(size[0], size[1])
    await reloadApp('app.emulateMobile(false)')
  }, 180_000)

  it('asks for the birth date, and draws the weeks once it is given', () => {
    expect(desktop.error).toBeUndefined()
    expect(desktop.prompt).toBe(true)
    expect(desktop.drawn).toBe(true)
    // Keep the one-second work budget; pool scheduling and frame admission are not rendering work.
    expect(desktop.drawFrames ?? 0).toBeGreaterThan(0)
    expect(desktop.drawMs ?? Infinity).toBeLessThan(1000)
    expect(desktop.wideCell ?? 0).toBeGreaterThanOrEqual(15)
  })

  it('says how many weeks are lived and left', () => {
    // The numbers are grouped the way the app's locale groups them.
    const digits = (text?: string) => Number((text ?? '').replace(/\D/g, ''))
    expect(desktop.lived).toMatch(/weeks lived$/)
    expect(digits(desktop.lived)).toBe(summary.lived)
    expect(digits(desktop.left)).toBe(summary.left)
    expect(desktop.percent).toBe(`${summary.percent}% of 80 years`)
  })

  it('lists this week under the grid, and a week pressed on the canvas instead', () => {
    expect(desktop.panelWeek).toBe(String(thisWeek))
    expect(desktop.panelItems).toEqual(expect.arrayContaining(['Standup', 'Review']))
    expect(desktop.pressedWeek).toBe(String(oldWeek))
    expect(desktop.pressedItems).toEqual(['School play'])
    expect(desktop.hint).toMatch(/1 note$/)
  })

  it('on a phone: fifty-two weeks across, nothing past the edge, a tap picks a week', () => {
    expect(phone.error).toBeUndefined()
    expect(phone.phone).toBe(true)
    expect(phone.over).toEqual([])
    expect(phone.canvas?.[0] ?? Infinity).toBeLessThanOrEqual(PHONE.width)
    expect(phone.pressedWeek).toBe(String(oldWeek))
    expect(phone.pressedItems).toEqual(['School play'])
  })
})
