// @vitest-environment node
import { expect, it } from 'vitest'
import { TaskCpu } from '../helpers/taskCpu'

// Burn CPU without allocating a fresh usage sample on every iteration.
const scratch = new Uint8Array(64 * 1024)

function spend(milliseconds: number): void {
  const usage = (
    process as NodeJS.Process & {
      threadCpuUsage(): { user: number; system: number }
    }
  ).threadCpuUsage.bind(process)
  const start = usage()
  for (;;) {
    for (let i = 0; i < 32; i++) scratch.fill(i)
    const now = usage()
    if (now.user + now.system - start.user - start.system >= milliseconds * 1000) return
  }
}

it('excludes a parked thread but includes synchronous work and promise continuations', async () => {
  const parked = new TaskCpu()
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80)
  parked.stop()
  expect(parked.longestWallMs).toBeGreaterThanOrEqual(50)
  expect(parked.longestMs).toBeLessThan(50)
  expect(parked.totalMs).toBeLessThan(50)

  const blocked = new TaskCpu()
  try {
    for (let i = 0; i < 6; i++) {
      spend(10)
      await Promise.resolve()
    }
  } finally {
    blocked.stop()
  }
  expect(blocked.longestMs).toBeGreaterThanOrEqual(50)
  expect(blocked.totalMs).toBeGreaterThanOrEqual(50)
})

it('starts a fresh CPU allowance only after a real host task boundary', async () => {
  const monitor = new TaskCpu()
  try {
    for (let i = 0; i < 6; i++) {
      spend(10)
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  } finally {
    monitor.stop()
  }
  expect(monitor.totalMs).toBeGreaterThanOrEqual(60)
  expect(monitor.tasks).toBeGreaterThanOrEqual(6)
  expect(monitor.longestMs).toBeLessThan(50)
})

it('does not renew the CPU allowance for queueMicrotask continuations', async () => {
  const monitor = new TaskCpu()
  try {
    for (let i = 0; i < 6; i++) {
      spend(10)
      await new Promise<void>((resolve) => queueMicrotask(resolve))
    }
  } finally {
    monitor.stop()
  }
  expect(monitor.longestMs).toBeGreaterThanOrEqual(50)
})

it('measures each callback of a recurring native timer as a new task', async () => {
  const monitor = new TaskCpu()
  let calls = 0
  try {
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        spend(10)
        if (++calls === 6) {
          clearInterval(timer)
          resolve()
        }
      }, 1)
    })
  } finally {
    monitor.stop()
  }
  expect(monitor.tasks).toBeGreaterThanOrEqual(6)
  expect(monitor.totalMs).toBeGreaterThanOrEqual(60)
  expect(monitor.longestMs).toBeLessThan(50)
})

it('renews the allowance for message-port callbacks used by cooperative scan yields', async () => {
  const monitor = new TaskCpu()
  try {
    for (let i = 0; i < 6; i++) {
      spend(10)
      await new Promise<void>((resolve) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          channel.port1.close()
          channel.port2.close()
          resolve()
        }
        channel.port2.postMessage(null)
      })
    }
  } finally {
    monitor.stop()
  }
  expect(monitor.tasks).toBeGreaterThanOrEqual(6)
  expect(monitor.totalMs).toBeGreaterThanOrEqual(60)
  expect(monitor.longestMs).toBeLessThan(50)
})

it('bounds every task separately and never deducts suspended time from CPU', async () => {
  const monitor = new TaskCpu()
  const start = performance.now()
  spend(65)
  const end = performance.now()
  await new Promise<void>((resolve) => setImmediate(resolve))
  spend(55)
  monitor.stop()
  const collection = { startTime: start, duration: end - start }
  expect(monitor.longestOutsideGc([collection, collection])).toBeGreaterThanOrEqual(50)

  const stalled = new TaskCpu()
  const parked = performance.now()
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80)
  const pause = { startTime: parked, duration: performance.now() - parked }
  spend(55)
  stalled.stop()
  expect(stalled.longestOutsideGc([pause])).toBeGreaterThanOrEqual(50)
})

it('excludes only the union of collection pauses inside a task', () => {
  const monitor = new TaskCpu()
  const start = performance.now()
  spend(65)
  const end = performance.now()
  monitor.stop()
  expect(monitor.longestMs).toBeGreaterThanOrEqual(50)
  const collection = { startTime: start, duration: end - start }
  expect(monitor.longestOutsideGc([collection])).toBeLessThan(50)
  const short = { startTime: start, duration: 10 }
  expect(monitor.longestOutsideGc([short, short])).toBeGreaterThanOrEqual(50)
})
