import { expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  restoreDesktopWindow,
} from './helpers/obsidianCli'
import { targets } from './helpers/target'
import { chatCompactionProbe } from './helpers/chatCompactionProbe'
import { ownScrollTaskCpu } from './helpers/scrollBlocking'
import { shotDir } from './helpers/shots'

targets('desktop')

it.each(['desktop', 'phone'])(
  '%s reopens and uses a repeatedly compacted tool conversation',
  async (screen) => {
    expect(isObsidianRunning() && hasTestApi()).toBe(true)
    try {
      if (screen === 'phone') {
        await reloadApp('app.emulateMobile(true)')
        evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390,844)")
      }
      const reports = JSON.parse(await evalLong(chatCompactionProbe(), 600000)) as {
        compact: number
        count: number
        loadedAtOpen: number
        archivedAtOpen: number
        toolFactsAtOpen: number
        completedToolCount: number
        screenshot: string
        phases: { name: string; start: number; end: number }[]
        tasks: { start: number; duration: number }[]
        profile: Parameters<typeof ownScrollTaskCpu>[0]
        navigationStart: number
        historyReachable: boolean
        archivePageReachable: boolean
      }[]
      console.info(
        'COMPACTION_PROFILE',
        JSON.stringify(
          reports.map(({ screenshot, ...report }) => {
            writeFileSync(
              join(shotDir('abele-compaction'), `${screen}-${report.compact}.png`),
              Buffer.from(screenshot, 'base64')
            )
            return report
          })
        )
      )
      expect(reports.map((report) => report.compact)).toEqual([1, 50, 200])
      expect(reports.map((report) => report.count)).toEqual([503, 25150, 100600])
      const firstOpen = reports[0].phases.find((phase) => phase.name === 'open')!
      const firstOpenMs = firstOpen.end - firstOpen.start
      for (const report of reports) {
        expect(report.loadedAtOpen).toBeLessThanOrEqual(500)
        expect(report.completedToolCount).toBe(report.compact * 500)
        expect(report.toolFactsAtOpen).toBe(0)
        expect(report.loadedAtOpen + report.archivedAtOpen).toBe(report.compact * 503)
        expect(report.historyReachable).toBe(true)
        expect(report.archivePageReachable).toBe(true)
        expect(report.profile.samples?.length).toBeGreaterThan(0)
        const opening = report.phases.find((phase) => phase.name === 'open')!
        expect(
          opening.end - opening.start,
          'opening remains bounded as the archive grows'
        ).toBeLessThanOrEqual(firstOpenMs + 500)
        expect(
          ownScrollTaskCpu(
            report.profile,
            [{ start: opening.start, duration: opening.end - opening.start }],
            report.navigationStart
          ),
          'opening must contain attributed plugin samples'
        ).toBeGreaterThan(0)
        for (const phase of report.phases) {
          const tasks = report.tasks.filter(
            (task) => task.start + task.duration > phase.start && task.start < phase.end
          )
          expect(
            ownScrollTaskCpu(report.profile, tasks, report.navigationStart),
            `${report.compact} compactions: ${phase.name}`
          ).toBeLessThanOrEqual(50)
        }
      }
    } finally {
      if (screen === 'phone') await restoreDesktopWindow()
    }
  },
  660000
)
