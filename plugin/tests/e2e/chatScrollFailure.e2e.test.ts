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
import { failureScript, type Report } from './helpers/chatScrollMatrix'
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
          expect.soft(report.failureVisible).toBe(true)
          if (readingHistory) {
            expect.soft(Math.abs(report.readingTop! - report.beforeFailureTop!)).toBeLessThan(2)
            expect.soft(report.failureGap).toBeGreaterThan(20)
          } else expect.soft(report.failureGap).toBeLessThan(2)
        },
        150_000
      )
    })
  }
})
