import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { failureScript, nodeFailureScript, type Report } from './helpers/chatScrollMatrix'
import { nativeInputProbe } from './helpers/nativeInput'
import { targets } from './helpers/target'

targets('desktop')
describe.runIf(isObsidianRunning() && hasTestApi())('chat follows a failed reply', () => {
  for (const phone of [false, true]) {
    describe(phone ? 'emulated phone' : 'desktop', () => {
      let size: [number, number]
      beforeAll(async () => {
        if (!phone) return
        size = evalJson<[number, number]>(
          `require('@electron/remote').getCurrentWindow().getContentSize()`
        )
        await enterPhone(390, 844)
      }, 180_000)
      afterAll(async () => {
        if (!phone) return
        try {
          await reloadApp('app.emulateMobile(false)')
        } finally {
          if (size)
            evalRaw(
              `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]}, ${size[1]})`
            )
        }
      }, 180_000)
      it.each([false, true])(
        'failure while reading history: %s',
        async (readingHistory) => {
          const report = JSON.parse(
            await evalLong(nativeInputProbe(failureScript(phone, readingHistory)), 120_000)
          ) as Report
          expect.soft(report.error).toBeUndefined()
          expect.soft(report.providerFailure).toContain('Sample provider failure')
          expect.soft(report.failureVisible).toBe(true)
          if (readingHistory) {
            const anchor = report.failureAnchor
            const drift =
              anchor?.before != null && anchor.after != null
                ? Math.abs(anchor.after - anchor.before)
                : Infinity
            expect
              .soft(
                drift,
                JSON.stringify({
                  scrollBefore: report.beforeFailureTop,
                  scrollAfter: report.readingTop,
                  anchor: report.failureAnchor,
                })
              )
              .toBeLessThan(2)
            expect.soft(report.failureGap).toBeGreaterThan(20)
          } else expect.soft(report.failureGap).toBeLessThan(2)
        },
        150_000
      )
      it('keeps node failure banners and rejected sends in view only while following', async () => {
        const results = JSON.parse(await evalLong(nodeFailureScript(), 30_000)) as {
          kind: string
          reading: boolean
          gap: number
          movement: number
          visible: boolean
        }[]
        expect(results).toHaveLength(6)
        for (const result of results) {
          expect.soft(result.visible, result.kind).toBe(true)
          if (result.reading) {
            expect.soft(Math.abs(result.movement), result.kind).toBeLessThan(2)
            expect.soft(result.gap, result.kind).toBeGreaterThan(20)
          } else expect.soft(result.gap, result.kind).toBeLessThan(2)
        }
      }, 45_000)
    })
  }
})
