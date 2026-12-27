import { expect, it, vi } from 'vitest'
import { nativeInputProbe } from '../e2e/helpers/nativeInput'
import {
  script,
  endScript,
  followScript,
  handoffScript,
  failureScript,
  nodeFailureScript,
} from '../e2e/helpers/chatScrollMatrix'
import { wideScript } from '../e2e/helpers/chatScrollWide'
import { inputFrameClock } from '../e2e/helpers/inputFrameClock'

it('retains separate frame artifacts for matrix and derived probes', () => {
  const suffixes = [
    script('long', 'text', true),
    endScript('long', 'text', true),
    handoffScript(true),
    followScript(true),
    failureScript(true, true),
  ].map((source) => source.match(/state \+ '([^']*frames\.json)'/)?.[1])
  expect(suffixes).not.toContain(undefined)
  expect(new Set(suffixes).size).toBe(suffixes.length)
})

it.each([false, true])(
  'waits for the latest destination when preparing a full window with touch=%s',
  (phone) => {
    const source = handoffScript(phone)
    const navigation = source.slice(
      source.indexOf("    begin('prepare latest window')"),
      source.indexOf("    begin('prepare full window')")
    )
    const readiness = navigation.slice(
      navigation.indexOf('    first.click()') + '    first.click()'.length,
      navigation.indexOf('    // Cover the previous reading hold')
    )
    // Latest navigation keeps the oldest row evicted and scrolls to the bottom.
    const box = () => ({ scrollTop: 500, scrollHeight: 1300, clientHeight: 800 })
    const session = { messages: { value: [{ id: 'sample-latest' }] } }
    const item = (id: string) => id === 'sample-latest'
    const until = (check: () => boolean) => {
      expect(check()).toBe(true)
    }
    const run = new Function(
      'box',
      'session',
      'item',
      'until',
      `return (async () => { ${readiness} })()`
    )
    return run(box, session, item, until)
  }
)

it('observes the marker phase on a delayed animation frame even without an older page', async () => {
  vi.useFakeTimers()
  try {
    const source = script('medium', 'finished-tool', false)
    const marker = source.slice(
      source.indexOf("    begin('earlier marker')"),
      source.indexOf("    begin('navigation')")
    )
    const run = new Function(
      'row',
      `return (async () => {
      const box = () => ({ querySelector: () => null }), begin = () => {}, hold = async () => {}
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async check => { for (let n = 0; n < 20; n++) {
        if (check()) return; await wait(30)
      }; throw Error('No observed frame') }
      ${marker}
      return row.samples
    })()`
    )
    const row = { samples: 0 }
    setTimeout(() => row.samples++, 250)
    const pending = run(row)
    await vi.runAllTimersAsync()
    expect(await pending).toBeGreaterThan(0)
  } finally {
    vi.useRealTimers()
  }
})

vi.mock('../e2e/helpers/shots', () => ({
  shotDir: () => '/sample-shots',
  shotPath: () => '/sample-shots',
}))

it('keeps requesting real animation frames while matrix CPU replies are delayed', async () => {
  const source = script('short', 'idle', false)
  const prefix = source.slice(
    source.indexOf('  const readFrame ='),
    source.indexOf('    const el = box()', source.indexOf('  const readFrame ='))
  )
  const clock = inputFrameClock()
  const reads = new Set<Promise<void>>()
  const replies: (() => void)[] = []
  let next!: () => void
  let now = 0
  const run = new Function(
    'frameClock',
    'frameReads',
    'performance',
    'requestAnimationFrame',
    'cdp',
    `
    let stop = false, frame, gestureActive = true
    const report = {}
    ${prefix}
    }
    sample()
  `
  )
  run(
    clock,
    reads,
    { now: () => now },
    (callback: () => void) => {
      next = callback
      return 1
    },
    () => {
      const timestamp = (now + 35) / 1000,
        cpu = replies.length * 0.002
      return new Promise((resolve) =>
        replies.push(() =>
          resolve({
            metrics: [
              { name: 'Timestamp', value: timestamp },
              { name: 'ThreadTime', value: cpu },
            ],
          })
        )
      )
    }
  )
  for (let n = 1; n <= 6; n++) {
    now = (n * 1000) / 60
    next()
  }
  expect(replies).toHaveLength(7)
  expect(clock.fps).toBeCloseTo(60)
  replies.forEach((resolve) => resolve())
  await Promise.all(reads)
  expect(clock.cpuMs).toBeCloseTo(2)
})

it('collects CPU frame evidence in every matrix without opt-in blocking guards', () => {
  for (const source of [
    script('long', 'idle', false),
    endScript('long', 'text', true),
    followScript(false),
    handoffScript(true),
    wideScript(),
  ]) {
    for (const marker of [
      'scrollBlocking',
      'blocking.',
      'cpuPending',
      'sampleCpu',
      'extendInputDeadline',
    ])
      expect(source.includes(marker), marker).toBe(false)
    expect(source).toContain("cdp('Performance.getMetrics'")
    expect(source).toContain('report.maxInputFrameCpuMs = frameClock.cpuMs')
    expect(source).toContain('report.inputFps = frameClock.fps')
  }
  expect(nativeInputProbe(script('long', 'idle', false))).toContain(
    'const inputGesture = run => nativeDispatch.gesture(run, true)'
  )
  const touch = script('long', 'text', true)
  expect(touch).toContain('await acquireMetrics(debuggerApi); metricsHeld = true')
  expect(touch).toContain('if (metricsHeld) await releaseMetrics(debuggerApi)')
  // The page-edge regression needs the whole swipe while history mounts.
  expect(touch).toContain('await gesture(-desired, 2, true)')
  expect(touch).not.toContain('topTravel(box().scrollTop, desired)')
  expect(touch).toContain('Math.abs(dy) <= 100 ? 1 : 12')
  expect(touch).toContain("await until(() => item('m0')")
})

it('assembles the provider failure probe for desktop and phone', () => {
  for (const phone of [false, true])
    for (const readingHistory of [false, true]) {
      const source = failureScript(phone, readingHistory)
      expect(() => new Function(source)).not.toThrow()
      expect(source).toContain('Sample provider failure')
      expect(source).toContain('report.failureGap')
      expect(source).toContain('report.failureAnchor')
      expect(source).toContain('CSS.escape(failureMessageId)')
      expect(source).toContain(
        'currentFailureAnchor?.getClientRects().length ? offset(currentFailureAnchor) : null'
      )
      const failureCheck = source.slice(
        source.indexOf('    finishInitial = true', source.indexOf("begin('fail while following')")),
        source.indexOf("await capture('provider-failure')")
      )
      expect(failureCheck).not.toContain('await until(')
      expect(failureCheck).toContain('session.error.value')
    }
})

it('retains the desktop wheel loss timeline in the returned report', () => {
  const source = script('long', 'finished-tool', false)
  expect(source.includes('report.wheelLossTrace')).toBe(true)
  expect(source.includes("markWheel('scrollend')")).toBe(true)
  expect(source.includes("markWheel('receipt', event.deltaY)")).toBe(true)
})

it('retains the input phase when a matrix command fails', () => {
  const source = script('long', 'finished-reply', true)
  expect(source).toContain('report.failureInput')
  expect(source).toContain('move: row?.move')
  expect(source).toContain('receivedInputs, touchDown')
})

it('assembles the node failure geometry probe', () => {
  const source = nodeFailureScript()
  expect(() => new Function(source)).not.toThrow()
  for (const kind of ['run', 'connection', 'rejected']) expect(source).toContain(`'${kind}'`)
})

it('emits direct blocking guards only for an explicitly measured matrix', () => {
  const source = script('long', 'idle', false, 8000, true)
  expect(source).toContain('blocking.install(require)')
  expect(source).toContain('report.blockingCalls = blocking.calls')
  expect(source).toContain('blocking.stop()')
  expect(source).not.toContain('sampleCpu')
  expect(source).not.toContain('cpuPending')
})

it.each([false, true])('assembles gesture-scoped chat probes with touch=%s', (phone) => {
  for (const source of [
    script('short', 'running-tool', phone),
    script('long', 'idle', phone, 8000, true),
    endScript('long', 'text', phone),
    followScript(phone),
    handoffScript(phone),
    ...(!phone ? [wideScript()] : []),
    ...(!phone ? [script('medium', 'text', false, 0, false, 6)] : []),
  ]) {
    const wrapped = nativeInputProbe(source)
    // Probe variants splice async phases and cleanup code into the full scenario.
    // Validate the final renderer program, including the injected awaited teardown.
    expect(() => new Function(`return ${wrapped}`)).not.toThrow()
  }
})
