import { expect, it } from 'vitest'
import { chatSaveProbe } from './helpers/chatSaveProbe'
import {
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  restoreDesktopWindow,
} from './helpers/obsidianCli'
import { ownScrollTaskCpu } from './helpers/scrollBlocking'
import { targets } from './helpers/target'

targets('desktop')

it.each(['desktop', 'phone'])(
  '%s persists updates to a large compacted chat without blocking the renderer',
  async (screen) => {
    expect(isObsidianRunning() && hasTestApi()).toBe(true)
    try {
      if (screen === 'phone') {
        await reloadApp('app.emulateMobile(true)')
        evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390,844)")
      }
      const reports = JSON.parse(await evalLong(chatSaveProbe(), 180000)) as {
        phases: { name: string; start: number; end: number; reads: number }[]
        tasks: { start: number; duration: number }[]
        profile: Omit<Parameters<typeof ownScrollTaskCpu>[0], 'nodes'> & {
          nodes: {
            id: number
            callFrame: { functionName: string; url: string }
            children?: number[]
          }[]
        }
        navigationStart: number
        evidence: unknown[]
        bytes: number
        savedResponse: boolean
        savedResult: boolean
      }[]
      expect(reports).toHaveLength(1)
      const [report] = reports
      expect(report.phases.map(({ name }) => name)).toEqual([
        'send',
        'stream',
        'finish',
        'tool result',
      ])
      expect(report.bytes).toBeGreaterThan(5_000_000)
      expect.soft(report.savedResponse).toBe(true)
      expect.soft(report.savedResult).toBe(true)
      expect(report.profile.samples?.length).toBeGreaterThan(0)
      const measurements = report.phases.map(({ name, start, end, reads }) => ({
        name,
        reads,
        ownCpuMs: ownScrollTaskCpu(
          report.profile,
          report.tasks.filter((task) => task.start + task.duration > start && task.start < end),
          report.navigationStart
        ),
      }))
      const frames = new Map(report.profile.nodes.map(({ id, callFrame }) => [id, callFrame]))
      const sampledFunctions = new Map<string, number>()
      let sampleTime = report.profile.startTime / 1000 - report.navigationStart * 1000
      for (const [index, id] of (report.profile.samples ?? []).entries()) {
        sampleTime += (report.profile.timeDeltas?.[index] ?? 0) / 1000
        if (!report.phases.some(({ start, end }) => start <= sampleTime && sampleTime <= end))
          continue
        const frame = frames.get(id)
        if (!frame?.url.includes('abele') || !frame.functionName) continue
        sampledFunctions.set(
          frame.functionName,
          (sampledFunctions.get(frame.functionName) ?? 0) + 1
        )
      }
      const hotFunctions = [...sampledFunctions].sort((a, b) => b[1] - a[1]).slice(0, 15)
      const unexpectedRead = measurements.some(({ name, reads }) => name !== 'send' && reads > 1)
      console.info(
        'CHAT_SAVE_PROFILE',
        JSON.stringify({
          screen,
          measurements,
          hotFunctions,
          evidence: unexpectedRead ? report.evidence : undefined,
        })
      )
      for (const { name, ownCpuMs, reads } of measurements) {
        expect.soft(ownCpuMs, name).toBeLessThanOrEqual(50)
        // A whole-file write needs one confirmation read. Send may also hydrate history.
        expect.soft(reads, name).toBeLessThanOrEqual(name === 'send' ? 3 : 1)
      }
    } finally {
      if (screen === 'phone') await restoreDesktopWindow()
    }
  },
  210000
)
