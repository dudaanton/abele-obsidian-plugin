import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { dateRelativeScript } from './helpers/dateRelativeClock'
/**
 * The calendar view of a base in the running app: a folder of task notes and a `.base` file
 * over it are made here, the base is opened, and each layout is asked where the notes landed —
 * on their day in the month, on their hour in the week, as a tint in the year. Then the same on
 * a phone (390×844 under `emulateMobile`): nothing past the right edge, the month as dots with
 * the picked day listed under it, the week scrolling within itself, a picture of each in
 * `/tmp/abele-phone/calendar-base-*.png`.
 *
 * Everything made is removed afterwards: the fixture vault holds `ScaleTest/` and nothing else.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  phoneEntry,
  reloadApp,
} from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { closeFixtureLeaves } from './helpers/fixtureBoundary'
import { until, WAIT_PRELUDE } from './helpers/wait'

const PHONE = { width: 390, height: 844 }
const SHOTS = shotDir('abele-phone')
const FOLDER = 'CalendarBaseE2E'
const available = isObsidianRunning() && hasTestApi()

const evalAsync = <T>(script: string, timeoutMs = 60_000): T =>
  JSON.parse(evalRaw(dateRelativeScript(script), timeoutMs)) as T

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const now = new Date(2032, 5, 15, 12)
const today = dayOf(now)
const plus = (n: number) => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n))
/** A day of this month with only the six busy notes, never another fixture's inclusive span. */
const busyDay = Array.from({ length: 28 }, (_, i) =>
  dayOf(new Date(now.getFullYear(), now.getMonth(), i + 1))
).find((day) => ![today, plus(1), plus(2), plus(3), plus(4)].includes(day))!
// Keep the drag probes in the middle rows, clear of the month grid's clipped last row.
const dragDays = Array.from({ length: 12 }, (_, i) => i + 6)
  .map((start) =>
    Array.from({ length: 5 }, (_, i) =>
      dayOf(new Date(now.getFullYear(), now.getMonth(), start + i))
    )
  )
  .find((days) =>
    days.every((day) => ![today, plus(1), plus(2), plus(3), plus(4), busyDay].includes(day))
  )!

const note = (fm: Record<string, string>) =>
  `---\ntype: task\n${Object.entries(fm)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join('\n')}\n---\n\n`

const FILES: Record<string, string> = {
  'Standup.md': note({ date: today, dateTime: '09:00' }),
  'Dentist.md': note({ date: plus(1), dateTime: '15:00', due: plus(1), dueTime: '16:30' }),
  'Trip.md': note({ date: plus(2), due: plus(4) }),
  'Only a deadline.md': note({ due: plus(1) }),
  'Done already.md': note({ date: today, completed: today }),
  'Undated.md': note({}),
  'Deadline drag.md': note({ due: dragDays[1] }),
  'Span drag.md': note({ date: dragDays[2], due: dragDays[4] }),
  ...Object.fromEntries(
    ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((n) => [
      `Busy ${n}.md`,
      note({ date: busyDay }),
    ])
  ),
}

const BASE = `filters:
  and:
    - file.inFolder("${FOLDER}/Tasks")
views:
  - type: abele-calendar
    name: Calendar
    sort:
      - property: file.name
        direction: DESC
`

/** Shared by every script: waiting, measuring what reaches past an edge, taking a picture. */
const PRELUDE = `
  ${WAIT_PRELUDE}
  const ready = async (fn, label) => {
    const value = await until(fn)
    if (!value) throw Error('Timed out: ' + label)
    return value
  }
  const scrollShown = async (el, block) => {
    if (!el) throw Error('Missing scroll target')
    el.scrollIntoView({ block })
    let previous = ''
    await ready(() => {
      const r = el.getBoundingClientRect()
      const position = JSON.stringify([r.left, r.top, r.width, r.height])
      const stable = position === previous
      previous = position
      return stable && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight
    }, 'scroll target visible and settled')
  }
  const agendaFor = (root, day) => ready(() => {
    const agenda = root.querySelector('.abele-calendar-base__agenda')
    return agenda?.dataset.day === day && agenda
  }, 'calendar agenda for ' + day)
  const name = (el) => el.tagName.toLowerCase() + '.' + [...el.classList].join('.')
  const overEdge = (root, skip) => {
    const edge = Math.min(root.getBoundingClientRect().right, window.innerWidth)
    const over = []
    for (const el of root.querySelectorAll('*')) {
      if (skip && el.closest(skip)) continue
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
    return await ready(() => {
      const root = leaf.view.containerEl.querySelector('.abele-calendar-base')
      return root?.querySelector('.abele-calendar-base__undated') && root
    }, 'calendar with indexed notes')
  }
  const tab = async (root, label) => {
    const t = [...root.querySelectorAll('.abele-calendar-base__modes .abele-tabs__tab')].find((x) => x.textContent.trim() === label)
    t.click()
    const mode = label.toLowerCase()
    await ready(() => root.dataset.mode === mode && root.querySelector('.abele-calendar-' + mode), 'calendar mode ' + mode)
  }
  const chips = (el) => el ? [...el.querySelectorAll('.abele-calendar-chip__title')].map((c) => c.textContent.trim()) : []
  const chipOf = (el, title) => [...(el?.querySelectorAll('.abele-calendar-chip') ?? [])].find((c) => c.querySelector('.abele-calendar-chip__title')?.textContent.trim() === title)
  const pe = (type, x, y, kind) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: kind || 'mouse', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 })
  const center = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }
  /** Drags a chip to a point the way a mouse or a finger would, a picture taken on the way. */
  const drag = async (chip, x, y, kind, shot) => {
    if (!chip) return 'no chip'
    const [sx, sy] = center(chip)
    chip.dispatchEvent(pe('pointerdown', sx, sy, kind))
    // Gesture durations: a held finger, then two distinct pointer moves.
    if (kind === 'touch') await wait(600)
    window.dispatchEvent(pe('pointermove', sx + 8, sy + 8, kind))
    await wait(50)
    window.dispatchEvent(pe('pointermove', x, y, kind))
    await wait(150)
    const under = document.querySelector('.abele-calendar-drop-target')?.dataset.dropDay ?? null
    if (shot) await picture(shot)
    window.dispatchEvent(pe('pointerup', x, y, kind))
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return under
  }
  const fm = async (name, expected) => ready(() => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(`${FOLDER}/Tasks/`)} + name + '.md')
    const value = app.metadataCache.getFileCache(file)?.frontmatter
    return value && Object.entries(expected).every(([key, wanted]) => value[key] === wanted) && { ...value }
  }, 'updated calendar frontmatter: ' + name)
`

/** Reloads the page, the phone emulation this window alone asked for kept or changed. */
const reload = (how: string): Promise<void> => reloadApp(how)

const windowSize = (): [number, number] =>
  JSON.parse(
    evalRaw(`JSON.stringify(require('@electron/remote').getCurrentWindow().getContentSize())`)
  ) as [number, number]

const setWindowSize = async (width: number, height: number): Promise<void> => {
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  const resized = await until(() => {
    const [w, h] = windowSize()
    return w === width && h === height
  })
  if (!resized) throw Error('Calendar window did not resize')
}

/** The folder is this file's own; a run stopped before its cleanup leaves it behind. */
const REMOVE = `
  await (${closeFixtureLeaves.toString()})(['markdown', 'bases'].flatMap((type) => app.workspace.getLeavesOfType(type))
    .filter((leaf) => leaf.view.file?.path?.startsWith(${JSON.stringify(FOLDER + '/')})))
  const left = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
  if (left) await app.vault.delete(left, true)
`

interface Desktop {
  error?: string
  month?: Record<string, string[]>
  more?: string
  undated?: string
  done?: boolean
  weekBlocks?: Record<string, string[]>
  weekAllDay?: Record<string, string[]>
  heat?: string
  stored?: string
  sorted?: string[]
  panel?: { day?: string; items?: string[]; mode?: string }
  moves?: Record<string, unknown>
  dragErrors?: Record<string, string>
  dragWitness?: Record<string, unknown>
}

interface Phone {
  error?: string
  phone?: boolean
  narrow?: boolean
  dots?: number
  agenda?: string[]
  over?: Record<string, string[]>
  weekScrolls?: boolean
  shots?: string[]
  touchOver?: string | null
  touchMoved?: string
  agendaAfter?: string
}

describe.skipIf(!available)('the calendar view of a base', () => {
  let size: [number, number] = [0, 0]
  let sidebars: [boolean, boolean] | null = null
  let desktop: Desktop = {}
  let phone: Phone = {}

  beforeAll(async () => {
    evalAsync<string>(`(async () => {
      ${REMOVE}
      await app.vault.adapter.mkdir(${JSON.stringify(`${FOLDER}/Tasks`)})
      const files = ${JSON.stringify(FILES)}
      for (const [name, content] of Object.entries(files)) {
        await app.vault.create(${JSON.stringify(`${FOLDER}/Tasks/`)} + name, content)
      }
      await app.vault.create(${JSON.stringify(`${FOLDER}/Calendar.base`)}, ${JSON.stringify(BASE)})
      return JSON.stringify('ok')
    })()`)
    // The metadata cache has to have read the notes before the base can filter on them.
    const indexed = await until(() =>
      evalAsync<boolean>(`JSON.stringify(${JSON.stringify(Object.keys(FILES))}.every(name => {
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(`${FOLDER}/Tasks/`)} + name)
      return app.metadataCache.getFileCache(file)?.frontmatter?.type === 'task'
    }))`)
    )
    if (!indexed) throw Error('Calendar fixture metadata was not indexed')
    // The month shows its notes as lines only when the view is wide enough; narrower it shows
    // dots, as on a phone. Open sidebars left by whatever ran in this window before can take a
    // 1024-pixel window below that, so the desktop half makes its own room and gives it back.
    sidebars = evalAsync<[boolean, boolean]>(`(async () => {
      const ws = app.workspace
      const was = [ws.leftSplit.collapsed, ws.rightSplit.collapsed]
      ws.leftSplit.collapse()
      ws.rightSplit.collapse()
      return JSON.stringify(was)
    })()`)

    desktop = evalAsync<Desktop>(`(async () => {
      ${PRELUDE}
      const report = {}
      try {
        const root = await openBase()
        if (!root) return { error: 'the calendar did not open' }
        await ready(() => root.querySelectorAll('.abele-calendar-month__day .abele-calendar-chip').length > 0 && !root.classList.contains('abele-calendar-base_narrow'), 'desktop month chips')
        const cell = (d) => root.querySelector('.abele-calendar-month__day[data-day="' + d + '"]')
        report.month = {}
        for (const d of ${JSON.stringify([today, plus(1), plus(3), busyDay])}) report.month[d] = chips(cell(d))
        report.more = cell(${JSON.stringify(busyDay)})?.querySelector('.abele-calendar-month__more')?.textContent.trim()
        report.undated = root.querySelector('.abele-calendar-base__undated')?.textContent.trim()
        report.done = !!cell(${JSON.stringify(today)})?.querySelector('.abele-calendar-chip_done')
        report.sorted = chips(cell(${JSON.stringify(today)}))
        cell(${JSON.stringify(plus(1))}).click()
        const agenda = await agendaFor(root, ${JSON.stringify(plus(1))})
        report.panel = { day: agenda?.dataset.day, items: chips(agenda), mode: root.dataset.mode }
        await picture('calendar-base-desktop-month.png')
        await scrollShown(agenda, 'end')
        await picture('calendar-base-desktop-day.png')
        await scrollShown(root, 'start')

        await tab(root, 'Week')
        report.weekBlocks = {}
        report.weekAllDay = {}
        for (const col of root.querySelectorAll('.abele-calendar-week__column')) {
          const list = chips(col)
          if (list.length) report.weekBlocks[col.dataset.day] = list
        }
        for (const cellEl of root.querySelectorAll('.abele-calendar-week__all-day-cell')) {
          const list = chips(cellEl)
          if (list.length) report.weekAllDay[cellEl.dataset.day] = list
        }
        await picture('calendar-base-desktop-week.png')

        await tab(root, 'Year')
        report.heat = root.querySelector('.abele-calendar-year__day[data-day="' + ${JSON.stringify(busyDay)} + '"]')?.className
        await picture('calendar-base-desktop-year.png')
        report.stored = await ready(async () => {
          const text = await app.vault.adapter.read(${JSON.stringify(`${FOLDER}/Calendar.base`)})
          return /mode: year/.test(text) && text
        }, 'calendar mode persisted')
        await tab(root, 'Month')

        // Dragging: a deadline and a span one day back, keeping the span's length.
        report.moves = {}
        report.dragErrors = {}
        report.dragWitness = {}
        const describe = (el) => el ? { tag: el.tagName, className: typeof el.className === 'string' ? el.className : '', text: el.textContent?.trim().slice(0, 80) } : null
        const endpoint = (el) => {
          const rect = el.getBoundingClientRect(), [x, y] = center(el)
          return { rect: rect.toJSON(), point: [x, y], top: document.elementsFromPoint(x, y).slice(0, 4).map(describe) }
        }
        const dragDay = async (from, title, to, shot) => {
          const source = chipOf(cell(from), title), target = cell(to)
          if (!source || !target) throw Error('Missing calendar drag endpoint: ' + title + ' to ' + to)
          await scrollShown(source, 'center')
          await scrollShown(target, 'center')
          const witness = { source: endpoint(source), target: endpoint(target), viewport: { width: innerWidth, height: innerHeight } }
          report.dragWitness[title] = witness
          const [sx, sy] = center(source), [tx, ty] = center(target)
          if (!source.contains(document.elementFromPoint(sx, sy))) throw Error('Calendar drag source is covered: ' + title + ' ' + JSON.stringify(witness))
          if (!target.contains(document.elementFromPoint(tx, ty))) throw Error('Calendar drag target is covered: ' + to + ' ' + JSON.stringify(witness))
          const over = await drag(source, tx, ty, 'mouse', shot)
          if (over !== to) throw Error('Calendar drag missed ' + to + ': ' + over + ' ' + JSON.stringify(witness))
          return over
        }
        try {
          report.moves.deadlineOver = await dragDay(${JSON.stringify(dragDays[1])}, 'Deadline drag', ${JSON.stringify(dragDays[0])}, 'calendar-base-desktop-drag.png')
          report.moves.deadline = (await fm('Deadline drag', { due: ${JSON.stringify(dragDays[0])} })).due
        } catch (e) { report.dragErrors.deadline = String((e && e.message) || e) + ' ' + JSON.stringify(report.dragWitness['Deadline drag']) }
        try {
          report.moves.tripOver = await dragDay(${JSON.stringify(dragDays[2])}, 'Span drag', ${JSON.stringify(dragDays[1])})
          const trip = await fm('Span drag', { date: ${JSON.stringify(dragDays[1])}, due: ${JSON.stringify(dragDays[3])} })
          report.moves.trip = [trip.date, trip.due]
          report.moves.opened = app.workspace.getActiveFile()?.path ?? null
        } catch (e) { report.dragErrors.trip = String((e && e.message) || e) + ' ' + JSON.stringify(report.dragWitness['Span drag']) }

        // On the week's hours: the standup to two in the afternoon.
        try {
        await tab(root, 'Week')
        const column = root.querySelector('.abele-calendar-week__column[data-day="' + ${JSON.stringify(today)} + '"]')
        const hours = root.querySelector('.abele-calendar-week__hours')
        const scrollTop = Math.min(column.offsetHeight * 12 / 24, hours.scrollHeight - hours.clientHeight)
        hours.scrollTop = scrollTop
        await ready(() => Math.abs(hours.scrollTop - scrollTop) < 1, 'week hours scrolled')
        const box = column.getBoundingClientRect()
        const standup = chipOf(column, 'Standup')
        const grab = standup ? standup.getBoundingClientRect() : null
        // Taken by its middle, let go where its top reaches 14:00.
        const y = box.top + box.height * 14 / 24 + (grab ? grab.height / 2 : 0) + 2
        report.moves.standupOver = await drag(chipOf(column, 'Standup'), box.left + box.width / 2, y, 'mouse', 'calendar-base-desktop-week-drag.png')
        const moved = await fm('Standup', { date: ${JSON.stringify(today)}, dateTime: '14:00' })
        report.moves.standup = [moved.date, moved.dateTime]
        report.moves.created = app.vault.getFiles().filter((f) => f.path.startsWith(${JSON.stringify(`${FOLDER}/`)}) && f.path.includes('Untitled')).length
        await tab(root, 'Month')
        } catch (e) { report.dragErrors.week = String((e && e.message) || e) }
      } catch (e) {
        report.error = String((e && e.message) || e)
      }
      return JSON.stringify(report)
    })()`)

    size = windowSize()
    await reload(phoneEntry(PHONE.width, PHONE.height))

    phone = evalAsync<Phone>(`(async () => {
      ${PRELUDE}
      const report = { phone: document.body.classList.contains('is-phone'), over: {}, shots: [] }
      try {
        app.workspace.leftSplit?.collapse?.()
        app.workspace.rightSplit?.collapse?.()
        const root = await openBase()
        if (!root) return { ...report, error: 'the calendar did not open' }
        await ready(() => root.classList.contains('abele-calendar-base_narrow'), 'narrow calendar')
        // The base opens in whatever layout it was left in; the phone checks start on the month.
        await tab(root, 'Month')
        report.narrow = root.classList.contains('abele-calendar-base_narrow')
        report.dots = root.querySelectorAll('.abele-calendar-month__dot').length
        report.agenda = chips(root.querySelector('.abele-calendar-base__agenda'))
        report.over.month = overEdge(root)
        report.shots.push(await picture('calendar-base-month.png'))

        const tomorrow = root.querySelector('.abele-calendar-month__day[data-day="' + ${JSON.stringify(plus(1))} + '"]')
        if (tomorrow) {
          tomorrow.click()
          await scrollShown(await agendaFor(root, ${JSON.stringify(plus(1))}), 'end')
          report.shots.push(await picture('calendar-base-month-day.png'))
        }

        await tab(root, 'Week')
        const week = root.querySelector('.abele-calendar-week')
        report.weekScrolls = !!week && week.scrollWidth > week.clientWidth
        // The week moves sideways within itself on purpose; everything else must fit.
        report.over.week = overEdge(root, '.abele-calendar-week__inner')
        report.shots.push(await picture('calendar-base-week.png'))

        await tab(root, 'Year')
        report.over.year = overEdge(root)
        report.shots.push(await picture('calendar-base-year.png'))
        await tab(root, 'Month')

        // A finger holds a note in the day's list and carries it onto another day.
        root.querySelector('.abele-calendar-month__day[data-day="' + ${JSON.stringify(today)} + '"]')?.click()
        const list = await agendaFor(root, ${JSON.stringify(today)})
        const target = root.querySelector('.abele-calendar-month__day[data-day="' + ${JSON.stringify(busyDay)} + '"]')
        await scrollShown(target, 'center')
        const [tx, ty] = center(target)
        report.touchOver = await drag(chipOf(list, 'Standup'), tx, ty, 'touch', 'calendar-base-month-drag.png')
        report.touchMoved = (await fm('Standup', { date: ${JSON.stringify(busyDay)} })).date
        report.agendaAfter = (await agendaFor(root, ${JSON.stringify(busyDay)})).dataset.day
        report.shots.push(await picture('calendar-base-month-dropped.png'))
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
          ${REMOVE}
          return 'removed'
        })()`,
        60_000
      )
    } catch (e) {
      console.warn('[abele e2e] calendar base fixture not removed', e)
    }
    if (size[0]) await setWindowSize(size[0], size[1])
    await reload('app.emulateMobile(false)')
    if (sidebars) {
      const [left, right] = sidebars
      evalRaw(
        `(async () => {
          const ws = app.workspace
          if (!${left}) ws.leftSplit.expand()
          if (!${right}) ws.rightSplit.expand()
          return 'restored'
        })()`,
        30_000
      )
    }
  }, 180_000)

  it('puts each note on its day in the month, a span on every day of it', () => {
    expect(desktop.error).toBeUndefined()
    expect(desktop.month?.[today]).toEqual(expect.arrayContaining(['Standup', 'Done already']))
    expect(desktop.month?.[plus(1)]).toEqual(expect.arrayContaining(['Dentist', 'Only a deadline']))
    expect(desktop.month?.[plus(3)] ?? ['Trip']).toContain('Trip')
    expect(desktop.done).toBe(true)
  })

  it('folds a full day and counts the notes with no date', () => {
    expect(desktop.more).toBe('+3 more')
    expect(desktop.undated).toBe('1 note has no date')
  })

  it("lists a day in the base's own sort, the done task last", () => {
    expect(desktop.sorted).toEqual(['Standup', 'Done already'])
    expect(desktop.month?.[busyDay]).toEqual(['Busy Two', 'Busy Three', 'Busy Six'])
  })

  it('shows a pressed day under the month instead of opening its week', () => {
    expect(desktop.panel?.mode).toBe('month')
    expect(desktop.panel?.day).toBe(plus(1))
    expect(desktop.panel?.items).toEqual(expect.arrayContaining(['Dentist', 'Only a deadline']))
  })

  it('moves a dragged note to its new day, a span keeping its length, nothing opened', () => {
    expect(desktop.dragErrors?.deadline).toBeUndefined()
    expect(desktop.dragErrors?.trip).toBeUndefined()
    expect(desktop.moves?.deadlineOver).toBe(dragDays[0])
    expect(desktop.moves?.deadline).toBe(dragDays[0])
    expect(desktop.moves?.tripOver).toBe(dragDays[1])
    expect(desktop.moves?.trip).toEqual([dragDays[1], dragDays[3]])
    expect(String(desktop.moves?.opened ?? '')).not.toMatch(/Tasks\//)
  })

  it('moves a note dragged on the hours of the week to that hour', () => {
    expect(desktop.dragErrors?.week).toBeUndefined()
    expect(desktop.moves?.standupOver).toBe(today)
    expect(desktop.moves?.standup).toEqual([today, '14:00'])
    expect(desktop.moves?.created).toBe(0)
  })

  it('on a phone: a note held in the day list and carried onto another day moves there', () => {
    expect(phone.touchOver).toBe(busyDay)
    expect(phone.touchMoved).toBe(busyDay)
    expect(phone.agendaAfter).toBe(busyDay)
  })

  it('puts timed notes on the hours of the week and the rest at the top', () => {
    expect(desktop.weekBlocks?.[today]).toEqual(['Standup'])
    expect(desktop.weekAllDay?.[today]).toEqual(['Done already'])
  })

  it('tints a busy day in the year, and remembers the layout in the base', () => {
    expect(desktop.heat).toContain('abele-calendar-year__day_heat-4')
    expect(desktop.stored).toMatch(/mode: year/)
  })

  it('on a phone: dots, the picked day listed, the week scrolling within itself', () => {
    expect(phone.error).toBeUndefined()
    expect(phone.phone).toBe(true)
    expect(phone.narrow).toBe(true)
    expect(phone.dots).toBeGreaterThan(0)
    expect(phone.agenda).toEqual(expect.arrayContaining(['Standup']))
    expect(phone.weekScrolls).toBe(true)
  })

  it.each(['month', 'week', 'year'])('on a phone, %s: nothing reaches past the edge', (m) => {
    expect(phone.over?.[m] ?? ['no report']).toEqual([])
  })
})
