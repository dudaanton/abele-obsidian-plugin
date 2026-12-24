import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { dateRelativeScript } from './helpers/dateRelativeClock'
/** One owner checkbox, not a series edit, in the live timeline and calendar on both devices. */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { startCalendarProcess, type CalendarProcess } from './helpers/calendarProcess'
import { LINK_TOKEN } from '../helpers/fakeCalendarServer'
import { shotDir } from './helpers/shots'
import { closeFixtureLeaves } from './helpers/fixtureBoundary'
import { until } from './helpers/wait'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const SHOTS = shotDir('abele-phone')
const FOLDER = 'SampleCalendarCompletionE2E'
const KEY = 'sample-calendar-completion-key' + '-' + randomUUID()
const exec = <T>(code: string): T => {
  const result = evalRaw(dateRelativeScript(code), 120_000)
  if (result.startsWith('Error:')) throw new Error(result)
  return JSON.parse(result) as T
}
const profiles = onPhone() ? ['phone'] : ['desktop', 'emulated phone']

const today = new Date(2032, 5, 15, 12)
today.setHours(0, 0, 0, 0)
const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
const start = new Date(today.getTime() + 9 * 3600000)
const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:sample-series',
  `DTSTART:${stamp(start)}`,
  `DTEND:${stamp(new Date(start.getTime() + 3600000))}`,
  'RRULE:FREQ=DAILY;COUNT=3',
  'SUMMARY:Sample daily meeting',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')
const PRELUDE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, stage = 'event UI') => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) { const value = fn(); if (value) return value; await wait(100) }
    throw Error('Timed out waiting for ' + stage)
  }
  const shown = async (row, stage) => {
    let last, same = 0
    row.scrollIntoView({ block: 'center' })
    await until(() => {
      const r = row.getBoundingClientRect(), now = [r.x, r.y, r.width, r.height].join()
      same = row.isConnected && r.height > 0 && now === last ? same + 1 : 0
      last = now
      return same >= 3
    }, stage + ' at rest')
  }
  const shot = async (name) => {
    const path = ${JSON.stringify(SHOTS)} + '/calendar-completion-' + name + '.png'
    if (window.__e2eHost) { await window.__e2eHost.shot(path); return }
    const image = await require('@electron/remote').getCurrentWebContents().capturePage()
    require('fs').writeFileSync(path, image.toPNG())
  }
`

describe.skipIf(!available)('single external occurrence completion in the running app', () => {
  let server: CalendarProcess
  let size: number[] = []
  let emulated = false
  beforeAll(async () => {
    server = await startCalendarProcess(ICS)
    if (!onPhone())
      size = exec<number[]>(
        `JSON.stringify(require('@electron/remote').getCurrentWindow().getContentSize())`
      )
  })
  afterAll(async () => {
    await server?.stop()
    if (!onPhone()) {
      if (size.length)
        evalRaw(
          `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]}, ${size[1]})`
        )
      if (emulated) await reloadApp('app.emulateMobile(false)')
    }
  }, 180_000)

  it.each(profiles)(
    '%s: ticks from both views, refreshes, hides completed, and reopens only that occurrence',
    async (profile) => {
      if (!onPhone()) {
        emulated = profile === 'emulated phone'
        if (emulated) await enterPhone(390, 844)
        else {
          await reloadApp('app.emulateMobile(false)')
          evalRaw(
            `require('@electron/remote').getCurrentWindow().setContentSize(1100, 850); 'asked'`
          )
          const resized = await until(
            () => evalRaw('String(innerWidth === 1100 && innerHeight === 850)') === 'true'
          )
          if (!resized)
            throw Error(
              'The window did not take its size: ' + evalRaw(`innerWidth + 'x' + innerHeight`)
            )
        }
      }
      const link = `${server.origin}/secret/${LINK_TOKEN}.ics?fixture=${KEY}`
      try {
        const result = exec<{
          timeline: boolean[]
          calendar: boolean[]
          refreshed: boolean[]
          hidden: number
          checked: boolean
          reopened: boolean[]
          sideways: number
        }>(`(async () => {
        ${PRELUDE}
        const t = window.__abeleTest, config = t.AbeleConfig.getInstance(), service = t.calendars()
        const adapter = app.vault.adapter, dir = t.plugin.manifest.dir
        const data = dir + '/data.json', cache = dir + '/calendars-cache.json'
        // A record still here is what the vault had before a run whose restore failed.
        window.__sampleCompletionE2E ??= {
          calendars: JSON.stringify(config.calendars), marks: JSON.stringify(config.calendarCompletion ?? {}),
          secret: app.secretStorage.getSecret, layout: app.workspace.getLayout(), journals: config.journals,
          data, dataText: await adapter.exists(data) ? await adapter.read(data) : null,
          cache, cacheText: await adapter.exists(cache) ? await adapter.read(cache) : null,
        }
        const saved = window.__sampleCompletionE2E
        app.secretStorage.getSecret = (id) => id === ${JSON.stringify(KEY)} ? ${JSON.stringify(link)} : saved.secret.call(app.secretStorage, id)
        config.calendarCompletion = {}
        config.calendars = { refreshMinutes: 30, feeds: [{ id: 'sample-feed', name: 'Sample calendar', color: 'blue', enabled: true, source: 'ics', keyId: ${JSON.stringify(KEY)}, server: '', username: '', calendarUrl: '' }] }
        config.version.value++
        await service.refresh()
        const staleFixture = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
        const fixtureLeaves = () => ['markdown', 'bases'].flatMap(type => app.workspace.getLeavesOfType(type))
          .filter(leaf => leaf.view.file?.path?.startsWith(${JSON.stringify(FOLDER + '/')}))
        await (${closeFixtureLeaves.toString()})(fixtureLeaves())
        if (staleFixture) await app.vault.delete(staleFixture, true)
        // The index can miss a folder an interrupted run left on disk, and create() then refuses.
        if (await adapter.exists(${JSON.stringify(FOLDER)})) await adapter.rmdir(${JSON.stringify(FOLDER)}, true)
        await until(() => !app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)}), 'leftover fixture folder gone')
        // A startup/settings refresh can still be reading this newly configured feed.
        const events = await until(() => {
          const status = service.state.status['sample-feed']
          if (status?.error) throw Error('Fixture calendar refresh failed: ' + status.error)
          return status && !status.reading && status.at !== null && service.state.events['sample-feed']
        }, 'fixture calendar refresh complete')
        if (events.length !== 3) throw Error('Expected three recurring instances, got ' + events.length)
        const done = () => service.state.events['sample-feed'].map((e) => service.isDone(e))
        // The switch is on (aria-checked) while completed items are shown; start with them hidden.
        const hideCompleted = async root => {
          const toggle = await until(() => root()?.querySelector('.abele-timeline__completed-toggle'), 'completion filter')
          if (toggle.getAttribute('aria-checked') === 'true') toggle.click()
          await until(() => root()?.querySelector('.abele-timeline__completed-toggle')?.getAttribute('aria-checked') === 'false', 'completed items hidden')
        }
        await t.plugin.activateView('abele-timeline-sidebar-view')
        await until(() => (window.__e2eHost?.surfaces ?? document).querySelector('.abele-timeline-sidebar'), 'initial timeline sidebar')
        // The sidebar intentionally starts today. Past occurrences are shown in daily
        // notes, where they must remain ordinary history rather than overdue work.
        if (!app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})) await app.vault.createFolder(${JSON.stringify(FOLDER)})
        config.journals = [...config.journals, new t.Journal({ id: 'sample-completion-daily', name: 'Sample daily',
          type: 'sample-completion-daily', isDefault: true, recurrence: 'daily' })]
        const dailyFile = await app.vault.create(${JSON.stringify(FOLDER + '/2001-01-02.md')}, '---\\ntype: sample-completion-daily\\n---\\nSample past day.\\n')
        await until(() => app.metadataCache.getFileCache(dailyFile), 'daily note metadata')
        const pastEvent = { ...events[0], id: 'sample-feed:sample-past:once', uid: 'sample-past', recurrenceId: null,
          title: 'Sample past meeting', start: new Date(2001, 0, 2, 9).getTime(), end: new Date(2001, 0, 2, 10).getTime() }
        service.state.events['sample-feed'] = [pastEvent, ...events]
        service.state.version++
        const mainBeforePast = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)
        if (mainBeforePast) app.workspace.setActiveLeaf(mainBeforePast, { focus: false })
        const dailyLeaf = (${createFixtureTab})(app.workspace)
        await dailyLeaf.openFile(dailyFile, { state: { mode: 'source', source: false } })
        await app.workspace.revealLeaf(dailyLeaf)
        app.workspace.setActiveLeaf(dailyLeaf, { focus: true })
        const daily = await until(() => dailyLeaf.view.containerEl.querySelector('.abele-footer-view .abele-timeline'), 'past daily timeline')
        await hideCompleted(() => daily)
        // There used to be a "Past days" fold here. It is gone: the past, events with it, is in the
        // list while the completed switch shows done things, and nowhere while it hides them.
        const dailyToggle = await until(() => daily.querySelector('.abele-timeline__completed-toggle'), 'daily completion filter')
        const pastSelector = '[data-timeline-item="event:' + pastEvent.id + '"]'
        await wait(300)
        if (daily.querySelector('.abele-timeline__history')) throw Error('A past-days fold is back')
        // An event is never left undone: there is no Overdue fold for it.
        if (daily.querySelector('.abele-timeline__overdue')) throw Error('Past occurrence counted as unfinished')
        if (daily.querySelector(pastSelector)) throw Error('Past occurrence shown while done things are hidden')
        dailyToggle.click()
        const pastRow = await until(() => daily.querySelector(pastSelector), 'past daily row')
        if (daily.querySelector('.abele-timeline__history, .abele-timeline__overdue')) throw Error('Showing the past brought a fold')
        if (pastRow.hasAttribute('data-task')) throw Error('Past occurrence marked as a pending task')
        if (pastRow.closest('.abele-timeline__date-block').querySelector('.abele-timeline__date-indicator_overdue'))
          throw Error('Event-only past date shown as overdue')
        await shown(pastRow, 'past daily row')
        await shot(${JSON.stringify(profile.replaceAll(' ', '-'))} + '-past-neutral')
        pastRow.querySelector('input[type=checkbox]').click()
        const pastChecked = await until(() => service.isDone(pastEvent) && daily.querySelector(pastSelector + ' input:checked'), 'marked past event stays while shown')
        pastChecked.click()
        await until(() => !service.isDone(pastEvent), 'reopen past occurrence')
        daily.querySelector('.abele-timeline__completed-toggle').click()
        await until(() => !daily.querySelector(pastSelector), 'past hidden again with done things')
        service.state.events['sample-feed'] = events
        service.state.version++
        await (${closeFixtureLeaves.toString()})([dailyLeaf])
        await t.plugin.activateView('abele-timeline-sidebar-view')
        // Read the sidebar leaf's current root each time: a phone can re-render it while revealing.
        const sidebarLeaf = app.workspace.getLeavesOfType('abele-timeline-sidebar-view')[0]
        if (!sidebarLeaf) throw Error('Timeline sidebar leaf missing')
        await app.workspace.revealLeaf(sidebarLeaf)
        const timeline = () => sidebarLeaf.view.containerEl.querySelector('.abele-timeline-sidebar')
        await until(timeline, 'timeline sidebar after daily note')
        await hideCompleted(timeline)
        const selector = '[data-timeline-item="event:' + events[0].id + '"]'
        const row = await until(() => timeline()?.querySelector(selector), 'first recurring sidebar row after daily note')
        await shown(row, 'first recurring sidebar row')
        const input = row.querySelector('input[type=checkbox]')
        if (!input) throw Error('Timeline event has no completion checkbox')
        input.click()
        await until(() => service.isDone(events[0]), 'persist marked sidebar occurrence')
        await until(() => !timeline()?.querySelector(selector), 'hide marked sidebar occurrence').catch(error => {
          throw Error(error.message + ': ' + JSON.stringify({ done: done(), oldRowConnected: row.isConnected,
            rootConnected: timeline()?.isConnected, sidebars: app.workspace.getLeavesOfType('abele-timeline-sidebar-view').length,
            row: timeline()?.querySelector(selector)?.outerHTML.slice(0, 300),
            filter: timeline()?.querySelector('.abele-timeline__completed-toggle')?.getAttribute('aria-checked') }))
        })
        const timelineDone = done()
        timeline().querySelector('.abele-timeline__completed-toggle').click()
        const checked = await until(() => timeline()?.querySelector(selector + ' input:checked'), 'show marked sidebar occurrence')
        checked.scrollIntoView({ block: 'center' })
        await shot(${JSON.stringify(profile.replaceAll(' ', '-'))} + '-timeline')
        if (!app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})) await app.vault.createFolder(${JSON.stringify(FOLDER)})
        const path = ${JSON.stringify(FOLDER + '/sample-calendar-' + profile.replaceAll(' ', '-') + '.base')}
        await app.vault.create(path, 'filters:\\n  and:\\n    - file.inFolder("${FOLDER}/missing")\\nviews:\\n  - type: abele-calendar\\n    name: Sample calendar\\n    showCalendarEvents: true\\n')
        app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.()
        // getLeaf('tab') follows the active group: the timeline above made its sidebar active.
        const main = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)
        if (main) app.workspace.setActiveLeaf(main, { focus: false })
        const leaf = (${createFixtureTab})(app.workspace)
        await leaf.openFile(app.vault.getFileByPath(path))
        await app.workspace.revealLeaf(leaf)
        app.workspace.setActiveLeaf(leaf, { focus: true })
        const root = await until(() => leaf.view.containerEl.querySelector('.abele-calendar-base'), 'calendar root')
        const agenda = await until(() => root.querySelector('.abele-calendar-base__agenda input:checked'), 'checked calendar occurrence').catch(error => {
          throw Error(error.message + ': ' + JSON.stringify({
            done: done(), text: root.textContent, inputs: [...root.querySelectorAll('input')].map(input => ({checked: input.checked, label: input.getAttribute('aria-label')})),
            instances: [...t.GlobalStore.getInstance().calendarBaseInstances.value.values()].map(instance => ({events: instance.showEvents.value, mode: instance.mode.value})),
          }))
        })
        agenda.scrollIntoView({ block: 'center' })
        agenda.click()
        await until(() => !service.isDone(events[0]), 'occurrence reopened in the calendar')
        const calendarUndone = done()
        const checkbox = await until(() => root.querySelector('.abele-calendar-base__agenda input'))
        checkbox.click()
        await until(() => service.isDone(events[0]))
        await service.refresh()
        const refreshed = done()
        await until(() => root.querySelector('.abele-calendar-base__agenda input:checked'))
        const sideways = Math.max(0, root.scrollWidth - root.clientWidth)
        await shot(${JSON.stringify(profile.replaceAll(' ', '-'))} + '-calendar')
        root.querySelector('.abele-calendar-base__completed-toggle').click()
        await until(() => !root.querySelector('.abele-calendar-base__agenda input'), 'completed occurrence hidden in the calendar')
        const hidden = root.querySelectorAll('.abele-calendar-base__agenda input').length
        root.querySelector('.abele-calendar-base__completed-toggle').click()
        const restored = await until(() => root.querySelector('.abele-calendar-base__agenda input:checked'))
        restored.click()
        await until(() => !service.isDone(events[0]))
        return { timeline: timelineDone, calendar: calendarUndone, refreshed, hidden, checked: !!checked, reopened: done(), sideways }
      })()`)
        expect(result.timeline).toEqual([true, false, false])
        expect(result.calendar).toEqual([false, false, false])
        expect(result.refreshed).toEqual([true, false, false])
        expect(result.hidden).toBe(0)
        expect(result.checked).toBe(true)
        expect(result.reopened).toEqual([false, false, false])
        expect(result.sideways).toBe(0)
      } finally {
        exec(`(async () => {
        const removeFixture = async () => {
          await (${closeFixtureLeaves.toString()})(['markdown', 'bases'].flatMap(type => app.workspace.getLeavesOfType(type))
            .filter(leaf => leaf.view.file?.path?.startsWith(${JSON.stringify(FOLDER + '/')})))
          const fixture = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
          if (fixture) await app.vault.delete(fixture, true)
        }
        const saved = window.__sampleCompletionE2E
        if (!saved) { await removeFixture(); return { restored: false } }
        // Every step runs, and the first failure is still reported.
        const errors = []
        const attempt = async (label, step) => { try { await step() } catch (error) { errors.push(label + ': ' + String(error)) } }
        const config = window.__abeleTest.AbeleConfig.getInstance(), adapter = app.vault.adapter
        config.calendars = JSON.parse(saved.calendars); config.calendarCompletion = JSON.parse(saved.marks)
        config.journals = saved.journals
        app.secretStorage.getSecret = saved.secret
        config.version.value++
        await attempt('calendars', () => window.__abeleTest.calendars().refreshChanged())
        await attempt('fixture', removeFixture)
        await attempt('layout', () => app.workspace.changeLayout(saved.layout))
        for (const [path, text] of [[saved.data, saved.dataText], [saved.cache, saved.cacheText]])
          await attempt(path, async () => {
            if (text !== null) await adapter.write(path, text)
            else if (await adapter.exists(path)) await adapter.remove(path)
          })
        if (errors.length) throw Error('Calendar completion cleanup: ' + errors.join('; '))
        delete window.__sampleCompletionE2E
        return { restored: true }
      })()`)
      }
    },
    240_000
  )
})
