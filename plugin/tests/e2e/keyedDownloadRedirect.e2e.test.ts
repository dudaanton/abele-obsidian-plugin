import { describe, expect, it } from 'vitest'
import {
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  restoreDesktopWindow,
} from './helpers/obsidianCli'
import { approvalScript } from './helpers/approvalFlowScript'
import { targets } from './helpers/target'

targets('desktop')

describe('saved-key download redirects', () => {
  it.each(['desktop', 'mobile'])(
    '%s downloads across two local origins with one consent and strips the key',
    async (screen) => {
      expect(isObsidianRunning() && hasTestApi()).toBe(true)
      try {
        if (screen === 'mobile') {
          await reloadApp('app.emulateMobile(true)')
          evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390, 844)")
        }
        const raw = await evalLong(approvalScript(screen + '-redirect', true), 180_000)
        const report = JSON.parse(raw)
        expect(report.error).toBeUndefined()
        expect(report.downloadHops).toEqual([
          'authenticated',
          'signed redirect',
          'authenticated',
          'signed redirect',
          'authenticated',
          'signed redirect',
        ])
        expect(
          [...new Set(report.cards)].filter((card) => String(card).startsWith('image'))
        ).toEqual(['image-once:image-once', 'image:image-first'])
        expect(report.shots.some((path: string) => path.startsWith('no picture:'))).toBe(false)
        console.info(report.shots)
      } finally {
        if (screen === 'mobile') await restoreDesktopWindow()
      }
    },
    240_000
  )
})
