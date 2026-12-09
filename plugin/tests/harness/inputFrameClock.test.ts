import { expect, it } from 'vitest'
import {
  inputFrameClock,
  assertInputFrameDelay,
  sampleInputFrame,
  synchronousThreadCpuMs,
  inputTimingClock,
} from '../e2e/helpers/inputFrameClock'

it('uses wall time when the renderer has no thread CPU API', () => {
  expect(inputTimingClock(undefined)).toEqual({ measure: 'wall', readCpu: undefined })
  expect(inputTimingClock({})).toEqual({ measure: 'wall', readCpu: undefined })
})

it('keeps the thread CPU reader bound to the desktop process', () => {
  const runtime = {
    threadCpuUsage() {
      expect(this).toBe(runtime)
      return { user: 1000, system: 500 }
    },
  }
  const clock = inputTimingClock(runtime)
  expect(clock.measure).toBe('thread-cpu')
  expect(clock.readCpu?.()).toEqual({ user: 1000, system: 500 })
})

it('measures executing thread time inside a synchronous input call', () => {
  const reads = [
    { user: 1000, system: 500 },
    { user: 10000, system: 1500 },
  ]
  let called = false
  const cpuMs = synchronousThreadCpuMs(
    () => {
      called = true
    },
    () => reads.shift()!
  )
  expect(called).toBe(true)
  expect(cpuMs).toBe(10)
})

it('retains a delayed final CPU stall after the inactive frame and next gesture begin', async () => {
  const clock = inputFrameClock()
  const errors: unknown[] = []
  for (let n = 0; n < 60; n++) {
    await sampleInputFrame(
      clock,
      (n * 1000) / 60,
      true,
      async () => ({ wall: (n * 1000) / 60, cpu: n * 0.001 }),
      (error) => errors.push(error)
    )
  }
  let finish!: (metric: { wall: number; cpu: number }) => void
  const pending = sampleInputFrame(
    clock,
    1600,
    true,
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    (error) => errors.push(error)
  )
  await sampleInputFrame(
    clock,
    1616,
    false,
    async () => ({ wall: 1616, cpu: 0.66 }),
    (error) => errors.push(error)
  )
  await sampleInputFrame(
    clock,
    1632,
    true,
    async () => ({ wall: 1632, cpu: 0.661 }),
    (error) => errors.push(error)
  )
  finish({ wall: 1600, cpu: 0.659 })
  await pending
  expect(errors).toEqual([])
  expect(clock.cpuMs).toBeCloseTo(600)
  expect(() => assertInputFrameDelay(clock.cpuMs, false, 90, clock.fps)).toThrow(
    'Gesture frame gap'
  )
})

it('keeps CPU failures ahead of a low-FPS environment verdict', () => {
  expect(() => assertInputFrameDelay(600, false, 90, 20)).toThrow('Gesture frame gap 600')
  expect(() => assertInputFrameDelay(100, true, 90, 20)).toThrow('Gesture frame gap 100')
})

it('counts every animation frame while CPU replies take 35 ms', async () => {
  const clock = inputFrameClock()
  const pending: (() => void)[] = []
  const errors: unknown[] = []
  for (let n = 0; n <= 6; n++) {
    sampleInputFrame(
      clock,
      (n * 1000) / 60,
      true,
      () =>
        new Promise((resolve) => {
          pending.push(() => resolve({ wall: (n * 1000) / 60 + 35, cpu: n * 0.002 }))
        }),
      (error) => errors.push(error)
    )
  }
  expect(clock.fps).toBeCloseTo(60)
  expect(clock.wallMs).toBeCloseTo(1000 / 60)
  for (const resolve of pending) {
    resolve()
    await Promise.resolve()
    await Promise.resolve()
  }
  expect(clock.cpuMs).toBeCloseTo(2)
  expect(errors).toEqual([])
})

it('allows busy frames by default but fails a single 500 ms gesture gap', () => {
  expect(() => assertInputFrameDelay(248)).not.toThrow()
  expect(() => assertInputFrameDelay(499.9)).not.toThrow()
  expect(() => assertInputFrameDelay(500)).toThrow('500')
  expect(() => assertInputFrameDelay(750)).toThrow()
})

it('keeps the 90 ms frame budget confined to opt-in measurement', () => {
  expect(() => assertInputFrameDelay(90, true, 90)).not.toThrow()
  expect(() => assertInputFrameDelay(90.1, true, 90)).toThrow('90')
})

it('separates renderer CPU from a scheduling gap without excusing expensive frames', () => {
  const clock = inputFrameClock()
  clock.sample(0, 1, true)
  clock.sample(248, 1.008, true)
  expect(clock.wallMs).toBe(248)
  expect(clock.cpuMs).toBeCloseTo(8)
  clock.sample(350, 1.109, true)
  expect(clock.cpuMs).toBeCloseTo(101)
})

it('excludes idle and input queue time and requires CPU evidence', () => {
  const clock = inputFrameClock()
  clock.sample(0, 0, true)
  clock.sample(1000, 0.5, false)
  clock.sample(1100, 0.6, true)
  clock.sample(1116, 0.604, true)
  expect(clock.wallMs).toBe(16)
  expect(clock.cpuMs).toBeCloseTo(4)
  expect(() => clock.sample(1200, undefined, true)).toThrow('ThreadTime')
})

it('reserves the host FPS requirement for opt-in timing measurements', () => {
  const clock = inputFrameClock()
  clock.sample(0, 0, true)
  clock.sample(50, 0.004, true)
  expect(clock.fps).toBe(20)
  // A loaded host is not evidence that the renderer executed expensive code.
  expect(() => assertInputFrameDelay(clock.cpuMs, false, 90, clock.fps)).not.toThrow()
  expect(() => assertInputFrameDelay(clock.cpuMs, true, 90, clock.fps)).toThrow(
    'environment: window at 20 fps'
  )
  expect(() => assertInputFrameDelay(501, false, 90, 60)).toThrow('501')
})

it('accepts host scheduling delays in release runs while retaining the CPU stall gate', () => {
  expect(() => assertInputFrameDelay(20, false, 90, 12)).not.toThrow()
  expect(() => assertInputFrameDelay(501, false, 90, 12)).toThrow('Gesture frame gap')
  expect(() => assertInputFrameDelay(0, false, 90, 12, 0)).toThrow(
    'Missing input frame CPU samples'
  )
})
