import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

const source = (name: string) => readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')

function toolbar(app: unknown, service: unknown) {
  const template = source('scriptToolbar').match(/const PRELUDE = `([\s\S]*?)`\n/)![1]
  const prelude = new Function('NOTE', 'SCRIPTS', `return \`${template}\``)('sample.md', 'Scripts')
  const config = { ai: {}, saveSettings: async () => {} }
  return new Function('app', 'window', `${prelude}; return { rewrite, pin }`)(app, {
    __abeleTest: {
      AbeleConfig: { getInstance: () => config },
      ScriptService: { getInstance: () => service },
    },
  }) as { rewrite: (path: string, text: string) => Promise<void> }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('drains queued script discovery before the next toolbar mutation', async () => {
  vi.useFakeTimers()
  let indexed = 'old'
  const discover = vi.fn(async () => {
    // Joining an in-flight pass does not await the requested follow-up pass.
    setTimeout(() => {
      indexed = 'renamed'
    }, 1200)
  })
  const service = {
    discover,
    refreshForReview: async () => {
      await discover()
      while (indexed !== 'renamed') await new Promise((resolve) => setTimeout(resolve, 50))
    },
  }
  const app = { vault: { getAbstractFileByPath: () => ({}), modify: async () => {} } }
  const done = vi.fn()
  void toolbar(app, service).rewrite('Scripts/sample.js', 'renamed').then(done)
  await vi.advanceTimersByTimeAsync(500)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(800)
  expect(done).toHaveBeenCalledOnce()
  expect(indexed).toBe('renamed')
})

function replacement(read: () => Promise<string>): Promise<string> {
  const raw = source('interceptorAnswer')
  const template = raw.match(/const replaced = `([\s\S]*?)`\n/)![1]
  const untilDefinition = raw.slice(raw.indexOf('  const until ='), raw.indexOf('  const T ='))
  const prelude = `const wait = ms => new Promise(resolve => setTimeout(resolve, ms)); ${untilDefinition}`
  const script = new Function('prelude', 'onPhone', 'CHAT', `return \`${template}\``)(
    prelude,
    () => true,
    'sample.abchat'
  )
  const first = { id: 'first', content: 'The lamp is on the shelf', revisions: [] }
  const session = { answerCheck: { value: false }, isStreaming: { value: false } }
  const el = { scrollIntoView: () => {}, querySelector: () => ({ getAttribute: () => '' }) }
  const app = { vault: { getAbstractFileByPath: () => ({}), read } }
  const P = { requests: [[], []], first: Promise.resolve() }
  const run = new Function(
    'app',
    'session',
    'answers',
    'P',
    'document',
    'getComputedStyle',
    'qa',
    `return ${script}`
  )
  return run(
    app,
    () => session,
    () => [first, { content: 'Second answer.' }],
    P,
    { querySelector: () => el },
    () => ({ opacity: '1' }),
    () => []
  )
}

it('observes deferred interceptor persistence without forcing a save', async () => {
  vi.useFakeTimers()
  let disk = ''
  setTimeout(() => {
    disk = 'The lamp is on the shelf "by":"interceptor"'
  }, 1400)
  const done = vi.fn()
  void replacement(async () => disk).then(done)
  await vi.advanceTimersByTimeAsync(600)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  expect(JSON.parse(done.mock.calls[0][0]).onDisk).toBe(true)
})

it('still fails when the replaced answer never reaches disk', async () => {
  vi.useFakeTimers()
  const result = replacement(async () => '').catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(16000)
  expect(await result).toBeInstanceOf(Error)
  expect(((await result) as Error).message).toContain(
    'the replaced answer and its revision on disk'
  )
})
