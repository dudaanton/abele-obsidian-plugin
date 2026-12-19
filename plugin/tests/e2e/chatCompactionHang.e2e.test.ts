import { expect, it } from 'vitest'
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
      const reports = JSON.parse(await evalLong(chatCompactionProbe(), 240000)) as {
        compact: number
        count: number
        phases: { name: string; start: number; end: number }[]
        tasks: { start: number; duration: number }[]
        profile: Parameters<typeof ownScrollTaskCpu>[0]
        navigationStart: number
        historyReachable: boolean
      }[]
      console.info('COMPACTION_PROFILE', JSON.stringify(reports))
      expect(reports.map((report) => report.compact)).toEqual([1, 50])
      expect(reports.map((report) => report.count)).toEqual([503, 25150])
      for (const report of reports) {
        expect(report.historyReachable).toBe(true)
        expect(report.profile.samples?.length).toBeGreaterThan(0)
        const opening = report.phases.find((phase) => phase.name === 'open')!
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
  300000
)
