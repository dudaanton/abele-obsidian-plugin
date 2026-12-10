import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WAIT_PRELUDE } from '../e2e/helpers/wait'

const source = readFileSync(resolve(__dirname, '../e2e/quickButton.e2e.test.ts'), 'utf8')
const template = source.match(/const PRELUDE = `([\s\S]*?)`\n/)![1]
const prelude = new Function('WAIT_PRELUDE', 'SHOTS', `return \`${template}\``)(WAIT_PRELUDE, '')

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('keeps queue time outside delivery and prevents a late touch after the job budget expires', async () => {
  vi.useFakeTimers()
  let admit: () => void = () => {}
  const queue = new Promise<void>((resolve) => {
    admit = resolve
  })
  const send = vi.fn(async () => ({}))
  const controller = new AbortController()
  const command = async (
    api: { sendCommand(method: string, params: unknown): Promise<unknown> },
    method: string,
    params: unknown
  ) => {
    await queue
    return api.sendCommand(method, params)
  }
  const touch = new Function(
    'require',
    'nativeInputCommand',
    'evalSignal',
    `${prelude}; return touch`
  )(
    () => ({
      getCurrentWebContents: () => ({ debugger: { sendCommand: send, isAttached: () => true } }),
    }),
    command,
    controller.signal
  )
  let outcome: { error?: string; done?: boolean } | undefined
  const result = touch('touchStart', [[200, 600]]).then(
    () => {
      outcome = { done: true }
    },
    (error: Error) => {
      outcome = { error: error.message }
    }
  )
  await vi.advanceTimersByTimeAsync(20001)
  // The job, rather than a fixed per-touch timer, owns the admission deadline.
  expect(outcome).toBeUndefined()
  controller.abort()
  admit()
  await result
  await vi.advanceTimersByTimeAsync(1)
  expect(outcome?.error).toMatch(/cancelled before delivery/)
  expect(send).not.toHaveBeenCalled()
})

it('turns cleanup of a timed-out delivered down into cancellation rather than a click', async () => {
  vi.useFakeTimers()
  const send = vi.fn(async (_method: string, params: { type: string }) => {
    if (params.type === 'touchStart') await new Promise((resolve) => setTimeout(resolve, 50000))
  })
  let port: { sendCommand: typeof send } | undefined
  const command = (api: { sendCommand: typeof send }, method: string, params: { type: string }) => {
    port = api
    return api.sendCommand(method, params)
  }
  const touch = new Function('require', 'nativeInputCommand', `${prelude}; return touch`)(
    () => ({
      getCurrentWebContents: () => ({ debugger: { sendCommand: send, isAttached: () => true } }),
    }),
    command
  )
  const result = touch('touchStart', [[200, 600]]).catch((error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(20001)
  expect(await result).toMatch(/native touch touchStart.*CDP delivery touchStart/)
  // nativeInputSource closes the existing port with an up before its job reports completion.
  await command(port!, 'Input.dispatchTouchEvent', { type: 'touchEnd' })
  expect(send.mock.calls.map(([, params]) => params.type)).toEqual(['touchStart', 'touchCancel'])
  await vi.advanceTimersByTimeAsync(50000)
  await expect(touch('touchEnd')).rejects.toThrow('already cancelled')
  expect(send.mock.calls.map(([, params]) => params.type)).toEqual(['touchStart', 'touchCancel'])
})

it('does not measure the quick button before placement and its slide finish', async () => {
  vi.useFakeTimers()
  let placed = false
  let animating = true
  const rect = { left: 300, right: 350, top: 600, bottom: 650 }
  const button = {
    getBoundingClientRect: () => rect,
    getAnimations: () => (animating ? [{ playState: 'running' }] : []),
    style: { getPropertyValue: () => (placed ? '600px' : '') },
    classList: { contains: () => false },
    offsetLeft: 300,
    offsetTop: 600,
    offsetWidth: 50,
    offsetHeight: 50,
  }
  const obstacle = {
    getClientRects: () => [{ left: 0, right: 390, top: 700, bottom: 750 }],
    getBoundingClientRect: () => ({ left: 0, right: 390, top: 700, bottom: 750 }),
    getAnimations: () => [],
  }
  const report = new Function(
    'require',
    'document',
    'innerWidth',
    'innerHeight',
    `${prelude}; return report`
  )(
    () => ({ getCurrentWebContents: () => ({ debugger: {} }) }),
    { querySelector: () => button, querySelectorAll: () => [obstacle] },
    390,
    844
  ) as (below: string) => Promise<unknown>
  const done = vi.fn()
  void report('.sample-navbar').then(done)
  await vi.advanceTimersByTimeAsync(600)
  expect(done).not.toHaveBeenCalled()
  placed = true
  await vi.advanceTimersByTimeAsync(100)
  expect(done).not.toHaveBeenCalled()
  animating = false
  await vi.advanceTimersByTimeAsync(100)
  expect(done).toHaveBeenCalledOnce()
})
