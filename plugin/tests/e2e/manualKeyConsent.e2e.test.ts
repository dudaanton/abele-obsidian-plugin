import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { driver } from './helpers/phone'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'
import { manualKeyConsentProbe } from '../helpers/manualKeyConsentProbe'
import { stagedNativeControl } from '../helpers/stagedNativeControl'
import { nativeControlFrame } from '../helpers/nativeControlFrame'

targets('desktop', 'phone')
const shots = shotDir('abele-manual-key-consent')
const available = isObsidianRunning() && hasTestApi()

interface Control {
  id: number
  label: string
  kind: 'editable' | 'noneditable' | 'sizing-copy'
}

const modes = onPhone() ? ['physical'] : ['desktop', 'emulated']

describe.skipIf(!available).each(modes)(
  'native manual key consent with mock transport: %s',
  (mode) => {
    it('saves a protected key, approves just its recipient and retries the unchanged literal script', async () => {
      const physical = onPhone()
      let desktopSize: [number, number] | undefined
      const token = 'sample-consent-' + Date.now()
      let deadline = Date.now() + 90_000
      const allowance = () => {
        const remaining = deadline - Date.now()
        if (remaining <= 0) throw new Error('Sample consent probe exceeded its existing allowance')
        return Math.min(15_000, remaining)
      }
      const code = (action: string) => `(() => {
      const s=window.__sampleManualConsent
      if(!s||s.token!==${JSON.stringify(token)})throw Error('Sample consent owner mismatch')
      return (async()=>{
        const steps=[]
        const step=async(label,work)=>{
          const started=performance.now()
          try{return await work()}finally{steps.push({label,ms:Math.round(performance.now()-started)})}
        }
        try {
          const value=await ${action}
          return JSON.stringify({value,steps})
        }catch(error){throw new Error('Consent steps: '+JSON.stringify(steps),{cause:error})}
      })()
    })()`
      const timed = async <T>(label: string, work: () => T | Promise<T>): Promise<T> => {
        const started = performance.now()
        try {
          return await work()
        } finally {
          console.info('manual consent host step', label, Math.round(performance.now() - started))
        }
      }
      const invoke = async (label: string, action: string) =>
        timed(label, async () => {
          const { value, steps } = JSON.parse(await evalLong(code(action), allowance()))
          console.info('manual consent page steps', label, JSON.stringify(steps))
          return value
        })
      let report: Record<string, any> | undefined
      let failure: unknown
      let hasFailure = false
      const secondaryFailures: Array<{ stage: string; message: string }> = []
      const cleanupStage = async (stage: string, run: () => unknown | Promise<unknown>) => {
        try {
          await run()
        } catch (error) {
          if (!hasFailure) {
            failure = error
            hasFailure = true
          } else
            secondaryFailures.push({
              stage,
              message: error instanceof Error ? error.message : String(error),
            })
        }
      }
      let cleanup: Record<string, boolean | number> | undefined
      try {
        if (mode === 'emulated') {
          desktopSize = evalJson<[number, number]>(
            `require('@electron/remote').getCurrentWindow().getContentSize()`
          )
          await reloadApp('app.emulateMobile(true)')
          evalRaw(`require('@electron/remote').getCurrentWindow().setContentSize(390,844)`)
          deadline = Date.now() + 90_000
        }
        const controls = JSON.parse(
          await timed('setup', () =>
            evalLong(manualKeyConsentProbe(shots, token, physical), allowance())
          )
        ) as Control[]
        const identity = await invoke('identity', "step('identity',()=>s.identity())")
        const build = physical ? (process.env.ABELE_PHONE_BUILD ?? 'build') : 'build'
        for (const asset of identity.assets) {
          let path = join(build, asset.name)
          if (asset.name === 'styles.css' && !existsSync(path)) path = join(build, 'main.css')
          if (asset.name === 'manifest.json' && !existsSync(path)) path = '../manifest.json'
          expect(asset.sha256, asset.name).toBe(
            createHash('sha256').update(readFileSync(path)).digest('hex')
          )
        }
        console.info('manual consent installed development identity', JSON.stringify(identity))
        const status = physical
          ? await timed('driver status', () => JSON.parse(driver(['status'])))
          : null
        const screen = status?.screen ?? status?.driver?.screen
        const nativeFrame = physical ? nativeControlFrame(screen) : null
        for (const control of controls) {
          let geometry
          if (physical && control.kind === 'editable') {
            geometry = await stagedNativeControl({
              prepare: async () =>
                invoke(control.label, `step('prepare',()=>s.prepare(${control.id}))`),
              tap: async (point) =>
                timed('native tap: ' + control.label, () =>
                  JSON.parse(driver(['tap', String(point.x), String(point.y)], allowance()))
                ),
              measure: async (point, acknowledgment) => {
                const shot = 'focus-' + control.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')
                const measured = await invoke(
                  control.label,
                  `(async()=>{
                  const geometry=await step('measure',()=>s.measure(${control.id},${acknowledgment.ok}))
                  geometry.shot=await step('screenshot',()=>s.shot(${JSON.stringify(shot)}))
                  await step('blur',()=>s.blur(${control.id}))
                  return geometry
                })()`
                )
                return { ...measured, before: point, nativeFrame }
              },
            })
            expect(geometry.initialTarget, control.label).toBe(true)
            expect(geometry.trustedFocus, control.label).toBe(true)
            expect(geometry.keyboard, control.label).toBeGreaterThan(0)
          } else {
            geometry = await invoke(
              control.label,
              `(async()=>{
              await step('prepare',()=>s.prepare(${control.id}))
              const geometry=await step('measure',()=>s.measure(${control.id},false))
              await step('blur',()=>s.blur(${control.id}))
              return geometry
            })()`
            )
          }
          console.info('manual consent actual control geometry', JSON.stringify(geometry))
        }
        const finished = await invoke(
          'consent and removal',
          `(async()=>{
          const formShot=await step('masked screenshot',()=>s.shot('new-key-masked'))
          await step('approve and retry',()=>s.sequence())
          const allowedShot=await step('allowed screenshot',()=>s.shot('recipient-allowed'))
          const report=await step('remove',()=>s.remove())
          return {formShot,allowedShot,report}
        })()`
        )
        report = finished.report
        console.info(finished.formShot, finished.allowedShot)
      } catch (error) {
        failure = error
        hasFailure = true
        throw error
      } finally {
        await cleanupStage('browser', async () => {
          const raw = await evalLong(
            `(async()=>{
          const s=window.__sampleManualConsent
          return s?.token===${JSON.stringify(token)} ? await s.cleanup() : null
        })()`,
            30_000
          )
          cleanup = JSON.parse(raw)
          console.info('manual consent exact cleanup', JSON.stringify(cleanup))
        })
        if (desktopSize) {
          const size = desktopSize
          await cleanupStage('resize', () =>
            evalRaw(
              `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]},${size[1]})`
            )
          )
          await cleanupStage('reload', () => reloadApp('app.emulateMobile(false)'))
        }
        if (secondaryFailures.length)
          console.warn(
            'Manual consent secondary cleanup failures',
            JSON.stringify(secondaryFailures)
          )
      }
      if (hasFailure) throw failure
      expect(cleanup).not.toBeNull()
      for (const key of [
        'aiRestored',
        'localRestored',
        'keyRemoved',
        'modalClosed',
        'activeRestored',
        'layoutRestored',
        'windowRestored',
        'themeRestored',
        'panesRestored',
      ])
        expect(cleanup?.[key], key).toBe(true)
      expect(cleanup?.keyboard).toBe(0)
      expect(report?.blockedBefore).toBe(true)
      expect(report?.callsBefore).toBe(0)
      expect(report?.empty).toBe(true)
      expect(report?.masked).toBe(true)
      expect(report?.summary).toBe(true)
      expect(report?.secretAbsentFromText).toBe(true)
      expect(report?.outside).toEqual([])
      expect(report?.ringCuts).toEqual([])
      expect(report?.exactProtectedValue).toBe(true)
      expect(report?.pair).toEqual(['http://192.168.42.12:8123'])
      expect(report?.secretAbsentFromSettings).toBe(true)
      expect(report?.secretAbsentFromLocal).toBe(true)
      expect(report?.callsAfterConsent).toBe(0)
      expect(report?.literalUnchanged).toBe(true)
      expect(report?.retry).toBe(true)
      expect(report?.callsAfterRetry).toBe(1)
      expect(report?.blockedAfterRemoval).toBe(true)
      expect(report?.callsAfterRemoval).toBe(1)
    }, 120_000)
  }
)
