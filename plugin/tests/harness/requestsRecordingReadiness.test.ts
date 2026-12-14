import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

const source = readFileSync('tests/e2e/requestsRecording.e2e.test.ts', 'utf8')

afterEach(() => vi.useRealTimers())

it('finishes the health handshake before a record point starts capturing requests', async () => {
  const body = source.match(/async function startServiceRecording\(\) \{([\s\S]*?)\n\}/)?.[1]
  const events: string[] = []
  const inApp = async (script: string) => {
    events.push(script.includes('recordPoint(') ? 'record' : 'run')
    return { ok: true }
  }
  const serviceListening = async () => {
    events.push('health')
  }
  const run = new Function(
    'inApp',
    'serviceListening',
    'prelude',
    'RUN',
    'expect',
    `return async()=>{${body ?? "await inApp('recordPoint('); await serviceListening()"}}`
  )(inApp, serviceListening, '', () => '', expect)
  await run()
  expect(events).toEqual(['run', 'health', 'record'])
})

it('requires a verified breakpoint in the active recording, not just a painted margin', () => {
  const helper = source.match(/const recordPointReady=([^;]+);/)?.[1]
  const point = { id: 'sample-point', requestedLine: 9, state: 'pending' }
  const trace = { points: [{ breakpoint_id: point.id }], status: { recording: {} } }
  const api = {
    DebuggerService: {
      instance: {
        active: {
          value: {
            controller: { knownBreakpoints: () => [point] },
            trace,
          },
        },
      },
    },
  }
  const ready = new Function('api', `return ${helper ?? '() => true'}`)(api) as (
    line: number
  ) => unknown
  expect(ready(9)).toBeFalsy()
  point.state = 'set'
  expect(ready(9)).toBeTruthy()
  expect(ready(8)).toBeFalsy()
  trace.points = []
  expect(ready(9)).toBeFalsy()
})

function fixture(exit = '') {
  let accepting = false
  const fetch = vi.fn(async () => ({ ok: accepting, text: async () => 'ok' }))
  const template = source.match(/async function serviceReadyPort\(\) \{([\s\S]*?)\n\}/)?.[1]
  const run = new Function(
    'join',
    'repo',
    'existsSync',
    'readFileSync',
    'globalThis',
    'wait',
    'daemonExit',
    'daemonErrors',
    `return async () => {${template ?? 'throw Error("Missing service readiness handshake")'}}`
  )(
    () => 'port.txt',
    '',
    () => true,
    () => '12345',
    { fetch },
    (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    exit,
    'sample diagnostic'
  ) as () => Promise<string>
  return {
    run,
    accept: () => {
      accepting = true
    },
    fetch,
  }
}

it('does not trust a port file until the request service answers its health handshake', async () => {
  vi.useFakeTimers()
  const f = fixture()
  const done = vi.fn()
  const result = f.run().then(done)
  await vi.advanceTimersByTimeAsync(500)
  expect(done).not.toHaveBeenCalled()
  f.accept()
  await vi.advanceTimersByTimeAsync(100)
  await result
  expect(done).toHaveBeenCalledWith('12345')
  expect(f.fetch).toHaveBeenCalledWith('http://127.0.0.1:12345/health', expect.anything())
})

it('fails early with daemon exit evidence instead of waiting for a service deadline', async () => {
  await expect(fixture('daemon exited 1').run()).rejects.toThrow(
    /daemon exited 1.*sample diagnostic/s
  )
})

it('rejects a service that publishes a port but never accepts requests', async () => {
  vi.useFakeTimers()
  const result = fixture()
    .run()
    .catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(21000)
  expect(await result).toBeInstanceOf(Error)
  expect(((await result) as Error).message).toContain('did not accept requests')
})

it('retires old debugger source controls before starting the next launch', async () => {
  const template = source.match(/const RUN = .*?=> `([\s\S]*?)`\n/)![1]
  const program = new Function('program', 'shots', 'via', `return \`${template}\``)(
    'src/server.js',
    '',
    'Run a program'
  )
  const detach = vi.fn()
  const launch = vi.fn(() => {
    expect(detach).toHaveBeenCalledOnce()
    throw Error('launch observed')
  })
  const run = new Function('api', 'app', 'document', `return (async()=>{${program}})()`)
  await expect(
    run(
      { DebuggerService: { instance: { active: { value: { sessionId: 'old' } } } } },
      { workspace: { getLeavesOfType: () => [{ detach }] } },
      { querySelectorAll: () => [], querySelector: () => ({ click: launch }) }
    )
  ).rejects.toThrow('launch observed')
  expect(launch).toHaveBeenCalledOnce()
})
