import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import Module from 'node:module'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { script, endScript, followScript, handoffScript } from '../e2e/helpers/chatScrollMatrix'
import { nativeInputProbe, withNativeInput } from '../e2e/helpers/nativeInput'

vi.mock('../e2e/helpers/shots', () => ({
  shotDir: () => '/sample-shots',
  shotPath: () => '/sample-shots',
}))

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(process.cwd(), 'node_modules/gesture-ownership-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const probes = [
  ['matrix', (phone: boolean) => script('short', 'idle', phone)],
  ['End', (phone: boolean) => endScript('short', 'text', phone)],
  ['follow', followScript],
  ['handoff', handoffScript],
] as const

it.each(probes.flatMap(([name, build]) => [false, true].map((phone) => ({ name, build, phone }))))(
  'owns all receipt waits and final measurement in $name (touch=$phone)',
  async ({ build, phone }) => {
    await checkGesture(build(phone), phone, false)
  }
)

it.each([false, true])('releases an interrupted measured gesture (touch=%s)', async (phone) => {
  await checkGesture(script('short', 'idle', phone), phone, true)
})

async function checkGesture(source: string, phone: boolean, fail: boolean) {
  // Execute the generated probe's actual measured gesture, supplying only its
  // surrounding fixture. This catches gaps at the 24ms wait and after touchend.
  const start = source.indexOf('  const gesture = async ')
  const end = source.indexOf('  const hold = async ', start)
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  const lock = join(dir, 'input.lock')
  const events: string[] = []
  const pendingFrames = new Set<Promise<void>>()
  let competing: Promise<void> | undefined
  const nativeEvents = new EventTarget()
  let scrollTop = 1000
  const element = {
    ownerDocument: document,
    addEventListener: nativeEvents.addEventListener.bind(nativeEvents),
    removeEventListener: nativeEvents.removeEventListener.bind(nativeEvents),
    get scrollTop() {
      expect(existsSync(lock)).toBe(true)
      return scrollTop
    },
    scrollHeight: 5000,
    clientHeight: 400,
    getBoundingClientRect: () => {
      expect(existsSync(lock)).toBe(true)
      return { left: 0, top: 0, width: 300, height: 400 }
    },
    querySelector: () => null,
  }
  const debuggerApi = {
    sendCommand: async (_method: string, params: { type: string; deltaY?: number }) => {
      expect(existsSync(lock)).toBe(true)
      events.push(params.type)
      if (params.type === 'touchEnd') nativeEvents.dispatchEvent(new Event('touchend'))
      if (params.type === 'mouseWheel' || params.type === 'touchMove') {
        if (params.type === 'mouseWheel')
          nativeEvents.dispatchEvent(new WheelEvent('wheel', { deltaY: params.deltaY }))
        scrollTop += params.deltaY ?? -40
        nativeEvents.dispatchEvent(new Event('scroll'))
      }
    },
  }
  const held = (ms: number) => {
    expect(existsSync(lock)).toBe(true)
    events.push(`wait-${ms}`)
    if (!pendingFrames.size)
      pendingFrames.add(
        new Promise((resolve) =>
          setTimeout(() => {
            events.push(existsSync(lock) ? 'cpu-ready' : 'cpu-without-lock')
            nativeEvents.dispatchEvent(new Event('scrollend'))
            resolve()
          }, 30)
        )
      )
    competing ??= withNativeInput(() => {
      events.push('competitor')
    }, lock)
    if (fail) throw new Error('receipt interrupted')
  }
  const between = async () => {
    await competing
    await withNativeInput(() => {}, lock, 0)
  }
  const nodeRequire = Module.createRequire(import.meta.url)
  const requireProbe = (name: string) =>
    name === '@electron/remote'
      ? { getCurrentWebContents: () => ({ debugger: debuggerApi }) }
      : nodeRequire(name)
  const program = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    const inputGesture = async run => run()
    const frameReads = pendingFrames
    const box = () => element, visibleAnchor = () => ({ isConnected: true })
    const offset = () => -element.scrollTop, item = () => null
    const phone = ${phone}, size = 'short', state = 'idle', session = { messages: { value: [] } }
    const row = { move: 'one screen up', moved: 0, requested: 0, lost: 0 }, trace = []
    let gestureIndex = 0, receivedInputs = 0, deliveredDelta, touchY, pendingDirection, direction
    let gestureAnchor, measureInputStart, measureWheelReceipt, measureFollowingOrigin, boundaryGeometry
    let gestureActive = false, touchDown = false
    const traceDesktopWheel = () => !phone && size === 'long' && row.move === 'expanded tail'
    let worstWheel, recordTouchEnd
    const wait = async ms => { held(ms); await Promise.resolve() }
    const until = async fn => {
      for (let n = 0; n < 100; n++) { if (fn()) return; await wait(1) }
      throw Error('Native receipt did not arrive')
    }
    element.addEventListener('wheel', event => { deliveredDelta += event.deltaY; receivedInputs++ })
    element.addEventListener('touchend', () => recordTouchEnd?.())
    ${source.slice(start, end)}
    await between()
    try { await gesture(-120, 3) }
    finally {
      // The full probe also has this outer fallback. A gesture scope that has
      // already ended native touch must retire its caller's flag before this fallback.
      if (touchDown) await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await between()
    return row.gestures
  })()`
  const execute = new Function(
    'require',
    'debuggerApi',
    'element',
    'held',
    'between',
    'pendingFrames',
    `return ${nativeInputProbe(program, lock)}`
  )
  try {
    const result = execute(requireProbe, debuggerApi, element, held, between, pendingFrames)
    if (fail) await expect(result).rejects.toThrow('receipt interrupted')
    else {
      await expect(result).resolves.toEqual([
        expect.objectContaining({ settlement: phone ? 'quiet' : 'distance' }),
      ])
      expect(events).toContain('wait-24')
    }
  } finally {
    await competing
    await Promise.all(pendingFrames)
  }
  expect(events).toContain('cpu-ready')
  expect(events.at(-1)).toBe('competitor')
  if (phone) expect(events.filter((event) => event === 'touchEnd')).toHaveLength(1)
  expect(existsSync(lock)).toBe(false)
}
