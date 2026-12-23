import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { BackgroundTasks, type TaskState } from '@/automations/BackgroundTasks'
import { runBackgroundHttp } from '@/automations/runBackgroundHttp'
import { HttpTransportError, openHttpStream } from '@/helpers/streamingHttp'

vi.mock('@/helpers/streamingHttp', async (original) => ({
  ...(await original<typeof import('@/helpers/streamingHttp')>()),
  openHttpStream: vi.fn(),
}))
vi.mock('@/helpers/http', async (original) => ({
  ...(await original<typeof import('@/helpers/http')>()),
  checkRequest: () => [],
}))
vi.mock('@/ai/tools/secretUtils', () => ({
  prepareSecretRequest: (request: { url: string }) => ({
    ...request,
    url: request.url.replaceAll('${abele_key:token}', 'sample-private-token'),
    secretValues: ['sample-private-token', 'line-one-secret\nline-two-secret'],
  }),
  validateSecretBindings: () => {},
  redactSecrets: (text: string, values: string[]) =>
    values.reduce((output, value) => output.replaceAll(value, '[saved key]'), text),
}))

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const request = { url: 'https://example.invalid/' }
const intent = { node: '', nodeIdentity: '', stream: '', path: 'Sample.abchat', http: {} }
const encoder = new TextEncoder()

function inbox() {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const reopen = () =>
    new BackgroundTasks({
      async update(change) {
        return change(state)
      },
    })
  return { reopen, state }
}

it('commits and redacts a line before EOF, then stops the reader', async () => {
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'output' }, intent)
  let push: ReadableStreamDefaultController<Uint8Array> | undefined
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = controller
    },
    cancel,
  })
  const controller = new AbortController()
  vi.mocked(openHttpStream).mockImplementation(async (_hop, signal) => {
    signal.addEventListener('abort', () => push?.error(signal.reason), { once: true })
    return { status: 200, headers: new Headers(), body }
  })
  const running = runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'lines', idleMs: 0, bindings: [] },
    'GET',
    controller.signal,
    () => true
  )
  push?.enqueue(encoder.encode('echo sample-priv'))
  push?.enqueue(encoder.encode('ate-token\nline-one-secret\nline-two-secret\n'))
  await vi.waitFor(() =>
    expect(state.inbox[0]?.record).toEqual({ kind: 'stdout', text: 'echo [saved key]' })
  )
  await vi.waitFor(() => expect(state.inbox).toHaveLength(3))
  expect(state.inbox.slice(1).map(({ record }) => record)).toEqual([
    { kind: 'stdout', text: '[saved key]' },
    { kind: 'stdout', text: '[saved key]' },
  ])
  await tasks.stopCommand('chat', 'stream')
  controller.abort('stopped')
  await running
  expect(state.inbox.at(-1)?.record).toEqual({ kind: 'exit', code: 0 })
  expect(JSON.stringify(state.inbox)).not.toContain('sample-private-token')
})

it.each([5, 37, 91])('reattaches resumable GETs through interrupted commits (%i)', async (seed) => {
  vi.stubGlobal('crypto', webcrypto)
  const { reopen, state } = inbox()
  const initial = reopen()
  await initial.registerHttp('stream', 'chat', { wake: 'output' }, intent)
  const options = { request, format: 'sse' as const, idleMs: 0, bindings: [], resume: {} }
  let random = seed
  for (let cursor = 0; cursor < 5; cursor++) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0
    const text = `id: ${cursor}\ndata: record ${cursor}\n\n`
    const replay = cursor ? `id: ${cursor - 1}\ndata: record ${cursor - 1}\n\n` : ''
    const bytes = encoder.encode(replay + text)
    const cut = random % bytes.length
    if (random % 2 === 0) {
      const interrupted = new AbortController()
      vi.mocked(openHttpStream).mockImplementationOnce(async (_hop, signal) => ({
        status: 200,
        headers: new Headers(),
        body: new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(bytes.slice(0, cut))
            queueMicrotask(() => interrupted.abort('unload'))
            signal.addEventListener('abort', () => stream.error(signal.reason), { once: true })
          },
        }),
      }))
      await runBackgroundHttp(reopen(), 'stream', options, 'GET', interrupted.signal, () => false)
      expect(state.tasks.get('stream')?.httpCursor).toBe(cursor ? String(cursor - 1) : undefined)
    }
    const controller = new AbortController()
    let connection: ReadableStreamDefaultController<Uint8Array> | undefined
    const body = new ReadableStream<Uint8Array>({
      start(value) {
        connection = value
      },
    })
    vi.mocked(openHttpStream).mockImplementationOnce(async (hop, signal) => {
      expect(hop.headers?.['Last-Event-ID']).toBe(cursor ? String(cursor - 1) : undefined)
      signal.addEventListener('abort', () => connection?.error(signal.reason), { once: true })
      return { status: 200, headers: new Headers(), body }
    })
    const running = runBackgroundHttp(
      reopen(),
      'stream',
      options,
      'GET',
      controller.signal,
      () => false
    )
    connection?.enqueue(bytes.slice(0, cut))
    connection?.enqueue(bytes.slice(cut))
    await vi.waitFor(() => expect(state.tasks.get('stream')?.httpCursor).toBe(String(cursor)))
    controller.abort('unload')
    await running
  }
  expect(state.inbox.map(({ record }) => record)).toEqual(
    Array.from({ length: 5 }, (_, i) => ({ kind: 'stdout', text: `record ${i}` }))
  )
})

it('pages ordered poll records and exposes an expired checkpoint without replay', async () => {
  vi.stubGlobal('crypto', webcrypto)
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'output' }, intent)
  const page = new Response('[{"id":1,"message":"first"},{"id":2,"message":"second"}]')
  vi.mocked(openHttpStream)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(new Response(null, { status: 410 }))
  const options = {
    request,
    bindings: [],
    idleMs: 0,
    format: 'poll' as const,
    resume: { idField: 'id', cursorParam: 'after' },
  }
  await runBackgroundHttp(tasks, 'stream', options, 'GET', new AbortController().signal, () => true)
  expect(vi.mocked(openHttpStream).mock.calls.map(([hop]) => hop.url)).toEqual([
    'https://example.invalid/',
    'https://example.invalid/?after=2',
  ])
  expect(state.inbox.map(({ record }) => record)).toEqual([
    { kind: 'stdout', text: '{"id":1,"message":"first"}' },
    { kind: 'stdout', text: '{"id":2,"message":"second"}' },
    { kind: 'gap', text: 'HTTP failed with status 410. Some output may be missing.' },
  ])
  expect(state.tasks.get('stream')?.observedState).toBe('http_paused')
})

it('does not retry a mutation after an uncertain connection failure', async () => {
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  vi.mocked(openHttpStream).mockRejectedValue(
    new HttpTransportError('Connection interrupted.', true)
  )
  await runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'lines', idleMs: 0, bindings: [] },
    'POST',
    new AbortController().signal,
    () => true
  )
  expect(openHttpStream).toHaveBeenCalledTimes(1)
  expect(state.inbox.map(({ record }) => record.kind)).toEqual(['gap', 'exit'])
})

it('honors Retry-After on a replayable GET and carries a completion only after response', async () => {
  vi.useFakeTimers()
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  vi.mocked(openHttpStream)
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '300' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const run = runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'sse', resume: {}, idleMs: 0, bindings: [] },
    'GET',
    new AbortController().signal,
    () => true
  )
  await vi.advanceTimersByTimeAsync(299999)
  expect(openHttpStream).toHaveBeenCalledTimes(1)
  expect(state.inbox).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  await run
  expect(openHttpStream).toHaveBeenCalledTimes(2)
  expect(state.inbox.map(({ record }) => record)).toEqual([{ kind: 'exit', code: 0 }])
})

it('refuses to open a polling request using one-use key approval', async () => {
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  await runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'poll', idleMs: 0, bindings: [] },
    'GET',
    new AbortController().signal,
    () => true,
    { origin: 'https://example.invalid', bindings: [] }
  )
  expect(openHttpStream).not.toHaveBeenCalled()
  expect(state.inbox[0].record).toEqual({
    kind: 'gap',
    text: 'Polling and reconnecting require persistent key consent. Some output may be missing.',
  })
})

it('waits at least one second between empty poll responses', async () => {
  vi.useFakeTimers()
  const { reopen } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  vi.mocked(openHttpStream)
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 410 }))
  const run = runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'poll', idleMs: 0, bindings: [] },
    'GET',
    new AbortController().signal,
    () => true
  )
  await vi.advanceTimersByTimeAsync(999)
  expect(openHttpStream).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await run
  expect(openHttpStream).toHaveBeenCalledTimes(2)
})

it('preserves the exact JSON number in a poll record', async () => {
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  vi.mocked(openHttpStream)
    .mockResolvedValueOnce(new Response('[{"value":9007199254740993}]'))
    .mockResolvedValueOnce(new Response(null, { status: 410 }))
  await runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'poll', idleMs: 0, bindings: [] },
    'GET',
    new AbortController().signal,
    () => true
  )
  expect(state.inbox[0]?.record).toEqual({ kind: 'stdout', text: '{"value":9007199254740993}' })
})

it('retries a resumable poll after the body connection fails', async () => {
  vi.useFakeTimers()
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  const truncated = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('[{"id":'))
      controller.error(new TypeError('Connection lost'))
    },
  })
  vi.mocked(openHttpStream)
    .mockResolvedValueOnce(new Response(truncated))
    .mockResolvedValueOnce(new Response(null, { status: 410 }))
  const running = runBackgroundHttp(
    tasks,
    'stream',
    {
      request,
      format: 'poll',
      idleMs: 0,
      bindings: [],
      resume: { idField: 'id', cursorParam: 'after' },
    },
    'GET',
    new AbortController().signal,
    () => true
  )
  await vi.advanceTimersByTimeAsync(2000)
  await running
  expect(openHttpStream).toHaveBeenCalledTimes(2)
  expect(state.tasks.get('stream')?.observedState).toBe('http_paused')
})

it.each([404, 503])('retains one-shot HTTP %i without recording an output gap', async (status) => {
  const { reopen, state } = inbox()
  const tasks = reopen()
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, intent)
  vi.mocked(openHttpStream).mockResolvedValueOnce(new Response(null, { status }))
  await runBackgroundHttp(
    tasks,
    'stream',
    { request, format: 'lines', idleMs: 0, bindings: [] },
    'GET',
    new AbortController().signal,
    () => true
  )
  expect(state.tasks.get('stream')).toMatchObject({
    observedState: `http_status_${status}`,
    terminal: { code: 1 },
  })
  expect(state.inbox.map(({ record }) => record)).toEqual([{ kind: 'exit', code: 1 }])
})

it.each([
  ['https://example.invalid/v1/events', '/v1/events?cursor=saved'],
  [
    'https://example.invalid/bot/${abele_key:token}/events',
    '/bot/sample-private-token/events?cursor=saved',
  ],
  [
    'https://example.invalid/events?token=${abele_key:token}',
    '/events?token=sample-private-token&cursor=saved',
  ],
  [
    'https://example.invalid/events?cursor=initial&topic=sample',
    '/events?cursor=saved&topic=sample',
  ],
])('uses the saved cursor on restart and reconnect for %s', async (url, target) => {
  vi.useFakeTimers()
  const { reopen } = inbox()
  const options = {
    request: { url },
    bindings: [],
    format: 'ndjson' as const,
    idleMs: 0,
    resume: { idField: 'id', cursorParam: 'cursor' },
  }
  const initial = reopen()
  await initial.registerHttp(
    'stream',
    'chat',
    { wake: 'completion' },
    {
      ...intent,
      http: { resumable: options },
    }
  )
  await initial.ingest('stream', 0, 1, [{ kind: 'stdout', text: '{"id":"saved"}' }], undefined, {
    id: 'saved',
    fingerprint: 'sample',
  })
  vi.mocked(openHttpStream)
    .mockRejectedValueOnce(new HttpTransportError('Connection interrupted.', true))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const saved = (await reopen().commands('chat'))[0]?.command?.http?.resumable
  expect(saved?.request.url).toBe(url)
  const running = runBackgroundHttp(
    reopen(),
    'stream',
    saved!,
    'GET',
    new AbortController().signal,
    () => true
  )
  await vi.advanceTimersByTimeAsync(2000)
  await running
  expect(vi.mocked(openHttpStream).mock.calls.map(([hop]) => hop.url)).toEqual([
    'https://example.invalid' + target,
    'https://example.invalid' + target,
  ])
})
