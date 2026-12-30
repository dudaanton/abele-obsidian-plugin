import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/**
 * Ticking a task or opening its description in the list under a note leaves the note where it
 * was and the editor without the focus.
 *
 * The list is drawn inside the editor, as a block at the end of the note. A press there that
 * the list does not claim goes on to the editor: it takes the focus, puts its cursor at the end
 * of the note and scrolls to it, so the page jumped and the keyboard landed in the note. Only
 * the app can show it — a synthetic `click()` has no press before it, and it is the press that
 * the browser and the editor act on.
 *
 * A group note with seventy tasks of its own, each with a description, in live preview, scrolled
 * so a task a dozen rows down is in the middle of the window. A real press — the mouse on a
 * desktop, a finger on a phone — on its checkbox, then on another task's chevron; once with
 * nothing focused, once with the editor focused and its cursor at the top of the note, as after
 * writing in it. After each:
 *
 * - the row above the one pressed is where it was, give or take two pixels;
 * - the editor does not have the focus;
 * - the ticked task's file says it is done, the opened task shows its description.
 *
 * Then a mouse drag across an opened description still selects its words, the block having
 * taken the focus the press would have given the editor (not on a phone, where a long press is
 * the system's own). Source mode and reading view draw no list under the note; the probe checks that too. On a
 * desktop window and under `emulateMobile`; with `E2E_TARGET=phone` on the phone. Writes its own
 * folder of notes and removes it.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  enterPhone,
  evalLong,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { phoneTapTarget } from './helpers/phoneTapTarget'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')

const FOLDER = 'Footer click probe'
const TASKS = 70

interface Press {
  /** The row above the pressed one, from the top of the window, before and after. */
  before: number
  after: number
  /** What had the focus afterwards, and whether it was inside the editor. */
  active: string
  inEditor: boolean
  /** The ticked task's file says done / the opened task shows its description. */
  done: boolean
}

interface Report {
  opened?: { dated: boolean; top: number; hidden: boolean }[]
  mobile?: boolean
  live?: {
    tick?: Press
    expand?: Press
    tickTyping?: Press
    expandTyping?: Press
    /** What a mouse drag across an opened description selected, and whether the editor had the focus. */
    selected?: string
    selectFocus?: boolean
    error?: string
  }
  /** Rows of the list drawn in source mode and in reading view. */
  sourceRows?: number
  readingRows?: number
  error?: string
}

const script = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms = 10000) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      const v = await fn()
      if (v) return v
      await wait(100)
    }
    return null
  }
  const folder = ${JSON.stringify(FOLDER)}
  const groupPath = folder + '/Footer click group.md'
  const taskPath = (i) => folder + '/Tasks/Sample task ' + String(i).padStart(2, '0') + '.md'
  const report = { mobile: !!app.isMobile }

  // A real press where the element is: a finger on a phone, the mouse through DevTools elsewhere.
  const cdp = window.__e2eHost ? null : require('@electron/remote').getCurrentWebContents().debugger
  // On a phone the request that carries the touch now and then dies on the reversed port before
  // it arrives; it is sent again only when nothing has happened, so a touch that did arrive is
  // never made twice.
  const press = async (el, settled) => {
    const r = el.getBoundingClientRect()
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
    if (window.__e2eHost) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try { return await window.__e2eHost.tap(x, y, el.matches('input[type="checkbox"]') ? {receipt:'click'} : {}) } catch (e) {
          if (!/connection was lost|no answer from the host/.test(String(e && e.message))) throw e
          await wait(1500)
          if (await settled()) return
        }
      }
      return
    }
    const mouse = (type, buttons) =>
      nativeInputCommand(cdp, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
    await mouse('mouseMoved', 0)
    await mouse('mousePressed', 1)
    await wait(60)
    await mouse('mouseReleased', 0)
  }

  const read = (path) => app.vault.cachedRead(app.vault.getAbstractFileByPath(path))
  const leaf = (${createFixtureTab})(app.workspace)
  const footer = () => leaf.view.containerEl.querySelector('.abele-footer-view')
  const rows = () => [...(footer()?.querySelectorAll('.abele-todo-list .abele-task-view') ?? [])]
  const describe = (el) =>
    !el || el === document.body ? 'body' : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')

  // Brings a row to the middle of the window, lets everything settle, then presses what \`pick\`
  // chose in it and measures the row above it. \`typing\`: the editor has the focus and its
  // cursor at the top of the note beforehand, as after writing in it and scrolling down;
  // otherwise nothing has. The editor draws only what is near the window, so the list is scrolled
  // back to and the row picked afresh after the editor jumped to its cursor.
  const measure = async (at, pick, typing) => {
    const editor = leaf.view.editor
    if (typing) {
      editor.setCursor({ line: 0, ch: 0 })
      editor.focus()
    } else {
      const a = document.activeElement
      if (a && a !== document.body) a.blur()
    }
    // A phone's keyboard comes up for a focused editor and scrolls to its cursor on the way.
    await wait(typing ? 1500 : 300)
    let row = null
    for (let attempt = 0; attempt < 3 && !row; attempt++) {
      await showRows()
      rows()[at].scrollIntoView({ block: 'center' })
      await wait(1200)
      row = rows()[at] ?? null
    }
    if (!row) throw new Error('the list went out of the editor before the press')
    let { target, settled } = pick(row)
    if (!target) throw new Error('nothing to press in row ' + at + ': ' + row.textContent)
    // A touchstart during scroll deceleration can stop the scroll without a click.
    // Finish positioning before measuring the row whose location must not change.
    if (window.__e2eHost && target.matches('input[type="checkbox"]'))
      await (${phoneTapTarget})(() => {
        const current = rows()[at]
        if (!current) return null
        ;({ target, settled } = pick(current))
        return target
      }, wait)
    const above = rows()[at - 1]
    if (!above) throw new Error('the preceding logical task is missing')
    const before = above.getBoundingClientRect().top
    await press(target, settled)
    const done = !!(await until(settled, 5000))
    // The editor scrolls to its cursor a frame or several after the press; a re-render follows
    // the file being written.
    await wait(1500)
    const active = document.activeElement
    return {
      before: Math.round(before),
      after: Math.round(above.getBoundingClientRect().top),
      active: describe(active),
      inEditor: editor.hasFocus() || !!(active && active.closest && active.closest('.cm-content') && !active.closest('.abele-footer-widget-container')),
      done,
    }
  }

  const showRows = async () => {
    const scroller = leaf.view.containerEl.querySelector('.cm-scroller')
    const filled = await until(() => {
      scroller.scrollTop = scroller.scrollHeight
      return rows().length >= 18
    }, 30000)
    if (!filled) throw new Error('the list under the note never filled')
  }

  const open = async (state) => {
    await leaf.setViewState({ type: 'markdown', state: { file: groupPath, ...state }, active: true })
    await wait(1500)
  }

  const runLive = async () => {
    const out = {}
    try {
      await open({ mode: 'source', source: false })
      await showRows()
      // A row draws its title once it has been on screen.
      rows()[11].scrollIntoView({ block: 'center' })
      const named = (i) => /Sample task \\d+/.test(rows()[i]?.textContent ?? '')
      if (!(await until(() => [8, 12, 14].every(named), 10000))) throw new Error('the rows never drew their titles')
      await wait(1000)
      const nameOf = (row) => /Sample task \\d+/.exec(row.textContent)[0]

      // Rows well inside the first page, so the list runs on past them on both sides. A ticked
      // row leaves the list, so the next tick takes the row that moved up into its place.
      const tick = (typing) =>
        measure(8, (row) => {
          const path = folder + '/Tasks/' + nameOf(row) + '.md'
          return {
            target: row.querySelector('input.task-list-item-checkbox'),
            settled: async () => /\\ncompleted: /.test(await read(path)),
          }
        }, typing)
      const expand = (at, typing) =>
        measure(at, (row) => {
          // Looked up again by its name: a tick just written may draw the list anew.
          const name = nameOf(row)
          return {
            target: row.querySelector('.abele-entry-row__more'),
            settled: () => !!rows().find((r) => r.textContent.includes(name))?.querySelector('.abele-task-view__description'),
          }
        }, typing)
      out.tick = await tick(false)
      out.expand = await expand(12, false)
      out.tickTyping = await tick(true)
      out.expandTyping = await expand(14, true)

      // The opened description's words can still be selected with the mouse, with the block
      // taking the focus the press would have given the editor. A phone selects by a long
      // press, which is the system's own, so only the mouse is tried.
      if (!window.__e2eHost) {
        const a = document.activeElement
        if (a && a !== document.body) a.blur()
        window.getSelection().removeAllRanges()
        // The editor may still be scrolling to its cursor, or the list re-rendering after the last
        // press, when the drag starts; a description that moved under the pointer is pressed in
        // the middle of its words, and a list redrawn under a drag in progress (a tick written a
        // moment before) drops the start of the selection. So the drag waits until the list has
        // not changed and the words have held still for a while, and are under the point pressed.
        let changed = 0
        const watch = new MutationObserver((m) => { changed += m.length })
        watch.observe(footer(), { childList: true, subtree: true, characterData: true, attributes: true })
        const frame = () => new Promise((done) => requestAnimationFrame(() => done()))
        let text = null
        let r = null
        let same = 0
        let last = ''
        let ready = false
        const deadline = Date.now() + 10000
        while (Date.now() < deadline) {
          await frame()
          text = rows()[14]?.querySelector('.abele-task-view__description p') ?? null
          if (!text) { same = 0; last = ''; continue }
          r = text.getBoundingClientRect()
          const at = [r.left, r.top, r.width, r.height].map(Math.round).join()
          same = at === last && !changed ? same + 1 : 0
          last = at
          changed = 0
          const hit = document.elementFromPoint(Math.round(r.left + 1), Math.round(r.top + r.height / 2))
          if (same >= 20 && hit && text.contains(hit)) { ready = true; break }
        }
        watch.disconnect()
        if (!text) throw new Error('no description to select')
        if (!ready) throw new Error('the description never held still under the pointer')
        const content = document.createRange()
        content.selectNodeContents(text)
        const lines = [...content.getClientRects()].filter(rect => rect.width && rect.height)
        if (!lines.length) throw new Error('description has no painted text lines')
        const first = lines[0], lastLine = lines[lines.length - 1]
        const start = { x: first.left + 1, y: first.top + first.height / 2 }
        const end = { x: lastLine.right - 1, y: lastLine.top + lastLine.height / 2 }
        const startHit = document.elementFromPoint(Math.round(start.x), Math.round(start.y))
        const endHit = document.elementFromPoint(Math.round(end.x), Math.round(end.y))
        out.selectionGesture = { lines: lines.map(rect => [rect.left, rect.top, rect.width, rect.height]), start, end,
          startHit: !!startHit && text.contains(startHit), endHit: !!endHit && text.contains(endHit) }
        if (!out.selectionGesture.startHit || !out.selectionGesture.endHit)
          throw new Error('description text moved out from under selection endpoints')
        const drag = (type, point, buttons) =>
          nativeInputCommand(cdp, 'Input.dispatchMouseEvent', { type, x: Math.round(point.x), y: Math.round(point.y), button: 'left', buttons, clickCount: 1 })
        await drag('mouseMoved', start, 0)
        await drag('mousePressed', start, 1)
        for (let i = 1; i <= 8; i++) {
          await drag('mouseMoved', { x: start.x + (end.x - start.x) * i / 8, y: start.y + (end.y - start.y) * i / 8 }, 1)
          await wait(20)
          // Without its first words the selection says nothing of who took them.
          if (!text.isConnected) {
            await drag('mouseReleased', end, 0)
            throw new Error('the description was drawn anew under the drag, at step ' + i + ' of 8')
          }
        }
        await drag('mouseReleased', end, 0)
        await wait(500)
        out.selected = window.getSelection().toString()
        out.selectFocus = leaf.view.editor.hasFocus()
        window.getSelection().removeAllRanges()
      }
    } catch (e) {
      out.error = String((e && e.message) || e)
    }
    return out
  }

  try {
    const old = app.vault.getAbstractFileByPath(folder)
    if (old) await app.vault.delete(old, true)
    await app.vault.createFolder(folder)
    await app.vault.createFolder(folder + '/Tasks')
    report.opened = []
    for (const dated of [false, true]) {
      // A new path has no saved reading position. Reuse the task's tab and editor.
      const name = 'Sample short group ' + crypto.randomUUID()
      const short = folder + '/' + name + '.md'
      const task = folder + '/Tasks/' + name + ' task.md'
      const date = dated ? 'date: ' + window.moment().format('YYYY-MM-DD') + '\\n' : ''
      await app.vault.create(short, 'Short note\\n')
      await app.vault.create(task, '---\\ntype: task\\n' + date + 'groups:\\n  - "[[' + name + ']]"\\n---\\nOne task\\n')
      if (!await until(() => app.metadataCache.resolvedLinks[task]?.[short])) throw Error('Missing group link')
      await open({ file: task, mode: 'source', source: false })
      await open({ file: short, mode: 'source', source: false })
      const selector = dated ? '.abele-timeline [data-timeline-item]' : '.abele-todo-list .abele-task-view'
      if (!await until(() => footer()?.querySelectorAll(selector).length === 1)) throw Error('Single task did not render')
      await wait(1000)
      const editor = leaf.view.containerEl.querySelector('.cm-scroller')
      report.opened.push({ dated, top: editor.scrollTop, hidden: editor.ownerDocument.body.classList.contains('is-hidden-nav') })
    }
    const intro = Array.from({ length: 30 }, (_, i) => 'Paragraph ' + (i + 1) + ' of the sample group note.').join('\\n\\n')
    await app.vault.create(groupPath, intro + '\\n')
    for (let i = 1; i <= ${TASKS}; i++) {
      await app.vault.create(
        taskPath(i),
        '---\\ntype: task\\ncreated: 2026-01-01\\ngroups:\\n  - "[[Footer click group]]"\\n---\\n' +
          'Sample task ' + String(i).padStart(2, '0') + '\\n\\nThe description of sample task ' + i + '.\\n'
      )
    }
    // The link index takes the new notes in over a moment.
    const unlinked = () => Array.from({ length: ${TASKS} }, (_, i) => i + 1).filter((i) => !app.metadataCache.resolvedLinks[taskPath(i)]?.[groupPath])
    if (!(await until(() => !unlinked().length, 20000))) throw new Error('tasks never linked to the group: ' + unlinked().join(', '))
    await wait(1500)

    report.live = await runLive()
    // Source mode and reading view draw no list under the note, so there is nothing to press.
    await open({ mode: 'source', source: true })
    report.sourceRows = leaf.view.containerEl.querySelectorAll('.abele-task-view').length
    await open({ mode: 'preview' })
    report.readingRows = leaf.view.containerEl.querySelectorAll('.abele-task-view').length
  } catch (e) {
    report.error = String((e && e.message) || e)
  } finally {
    leaf.detach()
    const f = app.vault.getAbstractFileByPath(folder)
    if (f) await app.vault.delete(f, true)
  }
  return JSON.stringify(report)
})()`

const available = isObsidianRunning() && hasTestApi()

const stays = (p: Press | undefined) => {
  expect(p).toBeDefined()
  expect(p!.done).toBe(true)
  expect(Math.abs(p!.after - p!.before)).toBeLessThanOrEqual(2)
  expect(p!.inEditor, `focus went to ${p!.active}`).toBe(false)
}

const suite = (title: string, prepare: () => Promise<void>, restore: () => Promise<void>) =>
  describe.skipIf(!available)(title, () => {
    let report: Report = {}

    beforeAll(async () => {
      await prepare()
      report = JSON.parse(await evalLong(script, 240_000)) as Report
      console.info(`\n  ${JSON.stringify(report)}\n`)
    }, 400_000)

    afterAll(restore, 180_000)

    it('runs to the end', () => {
      expect(report.error ?? '').toBe('')
      expect(report.live?.error ?? '').toBe('')
    })

    it('opens a short group at the top with navigation visible after a task in the same tab', () => {
      expect(report.opened).toEqual([
        { dated: false, top: 0, hidden: false },
        { dated: true, top: 0, hidden: false },
      ])
    })

    it('ticking a task keeps the note in place and the focus out of it', () => {
      stays(report.live?.tick)
    })

    it('opening a task keeps the note in place and the focus out of it', () => {
      stays(report.live?.expand)
    })

    it('ticking a task while writing in the note keeps it in place and takes the focus out', () => {
      stays(report.live?.tickTyping)
    })

    it('opening a task while writing in the note keeps it in place and takes the focus out', () => {
      stays(report.live?.expandTyping)
    })

    it.skipIf(onPhone())('a mouse drag across a description still selects its words', () => {
      expect(report.live?.selected ?? '').toMatch(/The description of sample task \d+/)
      expect(report.live?.selectFocus).toBe(false)
    })

    it('source mode and reading view draw no list under the note', () => {
      expect(report.sourceRows).toBe(0)
      expect(report.readingRows).toBe(0)
    })
  })

if (onPhone()) {
  suite(
    'pressing a task in the list under a note, on the phone',
    async () => {},
    async () => {}
  )
} else {
  suite(
    'pressing a task in the list under a note, on a desktop',
    async () => {},
    async () => {}
  )

  suite(
    'pressing a task in the list under a note, in the phone layout',
    () => enterPhone(390, 844),
    () => reloadApp('app.emulateMobile(false)')
  )
}
