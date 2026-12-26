import { afterEach, expect, it, vi } from 'vitest'
import * as imagePrep from '@/ai/imagePrep'
import { AgentLoop } from '@/ai/client/AgentLoop'
import { OpenAIClient } from '@/ai/client/OpenAIClient'
import { ResponsesStreamAdapter } from '@/ai/client/responses'
import { isTransient } from '@/ai/retry'
import type { ModelConfig, Message, StreamEvent } from '@/ai/client/types'
const model = {
  id: 'sample',
  baseUrl: 'https://sample.invalid/v1',
  apiMode: 'responses',
  apiKey: '',
  maxTokens: 1000,
  supportsReasoning: true,
} as ModelConfig
const user: Message = { role: 'user', content: 'Hello', timestamp: 1 }
const event = (type: string, fields = {}) => ({ type, ...fields })
function fake(events: unknown[]) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')))
}
async function run(messages: Message[] = [user], signal?: AbortSignal) {
  const events: StreamEvent[] = []
  for await (const e of new OpenAIClient().stream(
    model,
    'Be helpful',
    messages,
    [{ name: 'inspect', description: 'Inspect', parameters: { type: 'object' } }],
    { reasoningEffort: 'high', signal }
  ))
    events.push(e)
  return events
}
afterEach(() => vi.restoreAllMocks())
it('streams text, reasoning and usage through stateless Responses', async () => {
  const fetch = fake([
    event('response.reasoning_summary_text.delta', { delta: 'Consider' }),
    event('response.output_text.delta', { delta: 'Hello' }),
    event('response.completed', {
      response: {
        usage: {
          input_tokens: 20,
          output_tokens: 10,
          input_tokens_details: { cached_tokens: 5 },
          output_tokens_details: { reasoning_tokens: 4 },
        },
      },
    }),
  ])
  const events = await run()
  expect(fetch.mock.calls[0][0]).toBe('https://sample.invalid/v1/responses')
  expect(JSON.parse(fetch.mock.calls[0][1]!.body as string)).toMatchObject({
    store: false,
    instructions: 'Be helpful',
    reasoning: { effort: 'high' },
    tools: [{ type: 'function', name: 'inspect' }],
  })
  expect(events).toContainEqual({ type: 'thinking_delta', delta: 'Consider' })
  expect(events.at(-1)).toMatchObject({
    type: 'done',
    message: { usage: { input: 15, output: 10, cacheRead: 5, totalTokens: 30 } },
  })
})
it('assembles parallel calls and maps results and images on the next turn', async () => {
  const fetch = fake([
    ...['a', 'b'].map((id, output_index) =>
      event('response.output_item.added', {
        output_index,
        item: {
          type: 'function_call',
          id: `item_${id}`,
          call_id: `call_${id}`,
          name: 'inspect',
          arguments: '',
        },
      })
    ),
    event('response.function_call_arguments.delta', { item_id: 'item_a', delta: '{"x":' }),
    event('response.function_call_arguments.delta', { item_id: 'item_b', delta: '{"x":2}' }),
    event('response.function_call_arguments.delta', { item_id: 'item_a', delta: '1}' }),
    event('response.completed', { response: {} }),
  ])
  const last = (await run()).at(-1)!
  expect(last).toMatchObject({
    type: 'done',
    message: {
      stopReason: 'toolUse',
      content: [
        { id: 'call_a', arguments: { x: 1 } },
        { id: 'call_b', arguments: { x: 2 } },
      ],
    },
  })
  if (last.type !== 'done') throw Error('Missing completion')
  fetch.mockRestore()
  const next = fake([
    event('response.output_text.delta', { delta: 'Done' }),
    event('response.completed', { response: {} }),
  ])
  await run([
    user,
    last.message,
    {
      role: 'toolResult',
      toolCallId: 'call_a',
      toolName: 'inspect',
      content: [{ type: 'text', text: 'Found' }],
      isError: false,
      timestamp: 2,
    },
    {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }],
      timestamp: 3,
    },
  ])
  expect(JSON.parse(next.mock.calls[0][1]!.body as string).input).toEqual(
    expect.arrayContaining([
      { type: 'function_call_output', call_id: 'call_a', output: 'Found' },
      { type: 'function_call_output', call_id: 'call_b', output: 'Tool result unavailable' },
      { role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] },
    ])
  )
})
it.each(['response.failed', 'error'])('preserves and logs %s diagnostics', async (type) => {
  const diagnostic = { code: 'server_error', message: '  Upstream busy  ', type: 'internal_error' }
  const failure = event(
    type,
    type === 'error'
      ? { code: diagnostic.code, message: diagnostic.message }
      : { response: { error: diagnostic } }
  )
  const debug = vi.spyOn(console, 'debug')
  fake([event('response.output_text.delta', { delta: 'Partial' }), failure])
  const events = await run()
  expect(events.at(-1)).toMatchObject({
    type: 'error',
    error: 'Responses request failed: [server_error] Upstream busy',
  })
  expect(debug).toHaveBeenCalledWith('[Abele model] Responses failure', failure)
  const last = events.at(-1)
  expect(last?.type === 'error' && isTransient(last.error)).toBe(true)
})
it('keeps HTTP status and provider diagnostics', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response('Unsupported parameter', { status: 400 })
  )
  expect((await run()).at(-1)).toMatchObject({
    type: 'error',
    error: 'HTTP 400: Responses request failed: Unsupported parameter',
  })
})
it('handles unknown events and SSE split across individual bytes', async () => {
  const wire = [
    event('response.future_event'),
    event('response.output_text.delta', { delta: 'Hello' }),
    event('response.incomplete', {
      response: { incomplete_details: { reason: 'max_output_tokens' } },
    }),
  ]
    .map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`)
    .join('')
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(wire)) controller.enqueue(new Uint8Array([byte]))
      controller.close()
    },
  })
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body))
  expect((await run()).at(-1)).toMatchObject({ type: 'done', message: { stopReason: 'length' } })
})
it('rejects EOF and maps output limits', async () => {
  const fetch = fake([event('response.output_text.delta', { delta: 'Partial' })])
  expect((await run()).at(-1)).toMatchObject({ type: 'error' })
  fetch.mockRestore()
  fake([
    event('response.output_text.delta', { delta: 'Partial' }),
    event('response.incomplete', {
      response: { incomplete_details: { reason: 'max_output_tokens' } },
    }),
  ])
  expect((await run()).at(-1)).toMatchObject({ type: 'done', message: { stopReason: 'length' } })
})
it('honors cancellation before transport', async () => {
  const fetch = fake([])
  const controller = new AbortController()
  controller.abort()
  expect((await run([user], controller.signal)).at(-1)).toMatchObject({
    type: 'done',
    message: { stopReason: 'aborted' },
  })
  expect(fetch).not.toHaveBeenCalled()
})

it('streams function arguments before completion and preserves exact call IDs', async () => {
  let finish: (() => void) | undefined
  const callId = 'call_' + 'sample'.repeat(10)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (value: unknown) =>
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`))
      send(
        event('response.output_item.added', {
          item: {
            type: 'function_call',
            id: 'item_sample',
            call_id: callId,
            name: 'inspect',
            arguments: '',
          },
        })
      )
      send(
        event('response.function_call_arguments.delta', {
          item_id: 'item_sample',
          delta: '{"x":1}',
        })
      )
      finish = () => {
        send(event('response.completed', { response: {} }))
        controller.close()
      }
    },
  })
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(stream))
  const iterator = new OpenAIClient().stream(model, '', [user], [])
  expect((await iterator.next()).value).toMatchObject({
    type: 'tool_call_start',
    toolCallId: callId,
  })
  expect((await iterator.next()).value).toMatchObject({ type: 'tool_call_delta', delta: '{"x":1}' })
  finish!()
  const rest: StreamEvent[] = []
  for await (const value of iterator) rest.push(value)
  expect(rest.at(-1)).toMatchObject({
    type: 'done',
    message: { content: [{ id: callId, arguments: { x: 1 } }] },
  })
})

it('cancels a stalled stream immediately when Stop is pressed', async () => {
  let started!: () => void
  const reading = new Promise<void>((resolve) => {
    started = resolve
  })
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>(
    {
      pull() {
        started()
      },
      cancel,
    },
    { highWaterMark: 0 }
  )
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body))
  const controller = new AbortController()
  const pending = run([user], controller.signal)
  await reading
  controller.abort()
  expect((await pending).at(-1)).toMatchObject({ type: 'done', message: { stopReason: 'aborted' } })
  expect(cancel).toHaveBeenCalled()
})

it('finishes at the terminal Responses event even when the connection stays open', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const value of [
        event('response.output_text.delta', { delta: 'Done' }),
        event('response.completed', { response: {} }),
      ]) {
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`))
      }
    },
    cancel,
  })
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body))
  expect((await run()).at(-1)).toMatchObject({ type: 'done' })
  expect(cancel).toHaveBeenCalled()
})

it.each(['item_id', 'output_index', 'call_id'])(
  'routes interleaved function arguments by %s across text and parallel calls',
  async (identity) => {
    const item = (id: string, args: string) => ({
      type: 'function_call',
      id: `item_${id}`,
      call_id: `call_${id}`,
      name: 'inspect',
      arguments: args,
    })
    const key = (id: string) => ({
      [identity]:
        identity === 'output_index'
          ? id === 'a'
            ? 0
            : 1
          : `${identity === 'item_id' ? 'item' : 'call'}_${id}`,
    })
    fake([
      event('response.output_item.added', { output_index: 0, item: item('a', '') }),
      event('response.function_call_arguments.delta', { ...key('a'), delta: '{"path":' }),
      event('response.output_text.delta', { delta: 'Inspecting samples.' }),
      event('response.output_item.added', { output_index: 1, item: item('b', '') }),
      event('response.function_call_arguments.delta', {
        ...key('b'),
        delta: '{"path":"second.md"}',
      }),
      event('response.function_call_arguments.delta', { ...key('a'), delta: '"first.md"}' }),
      event('response.output_item.done', {
        output_index: 0,
        item: item('a', '{"path":"first.md"}'),
      }),
      event('response.output_item.done', {
        output_index: 1,
        item: item('b', '{"path":"second.md"}'),
      }),
      event('response.completed', { response: {} }),
    ])
    const events = await run()
    const last = events.at(-1)!
    expect(last.type).toBe('done')
    if (last.type !== 'done') throw Error('Missing completion')
    expect(last.message.content.filter((block) => block.type === 'toolCall')).toEqual([
      { type: 'toolCall', id: 'call_a', name: 'inspect', arguments: { path: 'first.md' } },
      { type: 'toolCall', id: 'call_b', name: 'inspect', arguments: { path: 'second.md' } },
    ])
    expect(last.message.content).toContainEqual({ type: 'text', text: 'Inspecting samples.' })
    expect(events.filter((e) => e.type === 'tool_call_end')).toHaveLength(2)
  }
)

it.each([true, false])('presents refusal text without duplication (deltas: %s)', async (deltas) => {
  fake([
    ...(deltas
      ? [
          event('response.refusal.delta', {
            item_id: 'message_sample',
            content_index: 0,
            delta: 'I cannot ',
          }),
          event('response.refusal.delta', {
            item_id: 'message_sample',
            content_index: 0,
            delta: 'help with that.',
          }),
        ]
      : []),
    event('response.refusal.done', {
      item_id: 'message_sample',
      content_index: 0,
      refusal: 'I cannot help with that.',
    }),
    event('response.completed', { response: {} }),
  ])
  expect((await run()).at(-1)).toMatchObject({
    type: 'done',
    message: { stopReason: 'stop', content: [{ type: 'text', text: 'I cannot help with that.' }] },
  })
})

it('retains each call’s streamed arguments when an interleaved turn is stopped', async () => {
  const loop = new AgentLoop()
  vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(async function* () {
    yield { type: 'tool_call_start', toolCallId: 'call_a', toolName: 'inspect' }
    yield { type: 'tool_call_delta', toolCallId: 'call_a', delta: '{"path":' }
    yield { type: 'text_delta', delta: 'Inspecting samples.' }
    yield { type: 'tool_call_start', toolCallId: 'call_b', toolName: 'inspect' }
    yield { type: 'tool_call_delta', toolCallId: 'call_b', delta: '{"path":"second.md"}' }
    yield { type: 'tool_call_delta', toolCallId: 'call_a', delta: '"first.md"}' }
    loop.abort()
    throw new Error('Stopped stream')
  })
  const result = await loop.run({ model, systemPrompt: '', messages: [user], tools: [] })
  const reply = result.messages.find((message) => message.role === 'assistant')!
  expect(reply).toMatchObject({ stopReason: 'aborted' })
  if (reply.role !== 'assistant') throw Error('Missing reply')
  expect(reply.content.filter((block) => block.type === 'toolCall')).toEqual([
    { type: 'toolCall', id: 'call_a', name: 'inspect', arguments: { path: 'first.md' } },
    { type: 'toolCall', id: 'call_b', name: 'inspect', arguments: { path: 'second.md' } },
  ])
})

it('takes a function call announced without arguments', async () => {
  const item = { type: 'function_call', id: 'item_a', call_id: 'call_a', name: 'inspect' }
  fake([
    event('response.output_item.added', { output_index: 0, item }),
    event('response.output_item.done', { output_index: 0, item: { ...item, arguments: '{}' } }),
    event('response.completed', { response: {} }),
  ])
  expect((await run()).at(-1)).toMatchObject({
    type: 'done',
    message: { content: [{ type: 'toolCall', name: 'inspect', arguments: {} }] },
  })
})
it('fails on an event it cannot read instead of dropping it from the answer', async () => {
  vi.spyOn(ResponsesStreamAdapter.prototype, 'accept').mockImplementation(() => {
    throw new Error('Unreadable event')
  })
  fake([event('response.output_text.delta', { delta: 'Hello' }), event('response.completed')])
  expect((await run()).at(-1)).toMatchObject({ type: 'error', error: 'Unreadable event' })
})

it('limits image preparations across clients and preserves each request’s image order', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(''))
  const releases = new Map<string, () => void>()
  const started: string[] = []
  vi.spyOn(imagePrep, 'prepareImageForApi').mockImplementation(async (path) => {
    started.push(path)
    await new Promise<void>((resolve) => releases.set(path, resolve))
    return path === 'sample-1.png' ? null : `data:image/png;base64,${path}`
  })
  const paths = ['sample-0.png', 'sample-1.png', 'sample-2.png', 'sample-3.png']
  const messages = (names: string[]): Message[] => [
    {
      ...user,
      content: names.map((path) => ({ type: 'image_url', image_url: { url: `vault:${path}` } })),
    },
  ]
  const pending = [
    run(messages(paths.slice(0, 2))),
    run(messages(paths.slice(2, 3))),
    run(messages(paths.slice(3))),
  ]
  expect(started).toEqual(paths.slice(0, 2))
  releases.get(paths[1])!()
  await vi.waitFor(() => expect(started).toEqual(paths.slice(0, 3)))
  releases.get(paths[2])!()
  await vi.waitFor(() => expect(started).toEqual(paths))
  releases.get(paths[0])!()
  releases.get(paths[3])!()
  await Promise.all(pending)
  const bodies = fetch.mock.calls.map(([, init]) => init!.body)
  fetch.mockClear()
  const expected: unknown[] = []
  for (const names of [paths.slice(0, 2), paths.slice(2, 3), paths.slice(3)]) {
    await run([
      {
        ...user,
        content: names.map((path) =>
          path === paths[1]
            ? { type: 'text', text: `[Image unavailable: ${path}]` }
            : { type: 'image_url', image_url: { url: `data:image/png;base64,${path}` } }
        ),
      },
    ])
    expected.push(fetch.mock.calls.at(-1)![1]!.body)
  }
  expect(bodies.sort()).toEqual(expected.sort())
})

it('removes aborted image preparations from the queue and releases slots on errors', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(''))
  const releases: (() => void)[] = []
  const prepare = vi.spyOn(imagePrep, 'prepareImageForApi').mockImplementation(async (path) => {
    await new Promise<void>((resolve) => releases.push(resolve))
    if (path === 'sample-0.png') throw new Error('Sample preparation failure')
    return null
  })
  const messages: Message[] = [
    {
      ...user,
      content: [0, 1, 2].map((i) => ({
        type: 'image_url',
        image_url: { url: `vault:sample-${i}.png` },
      })),
    },
  ]
  const stop = new AbortController()
  const pending = run(messages, stop.signal)
  stop.abort()
  await pending
  expect(fetch).not.toHaveBeenCalled()
  releases.forEach((release) => release())
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
  prepare.mockResolvedValue(null)
  await run(messages)
  expect(prepare).toHaveBeenCalledTimes(5)
  expect(fetch).toHaveBeenCalledTimes(1)
})

const vaultPicture = (name: string): Message[] => [
  { ...user, content: [{ type: 'image_url', image_url: { url: `vault:${name}.png` } }] },
]

it('hands back a stopped preparation without waiting for either stalled chat', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(''))
  const releases: (() => void)[] = []
  const prepare = vi.spyOn(imagePrep, 'prepareImageForApi')
  const hold = () => new Promise<null>((resolve) => releases.push(() => resolve(null)))
  prepare.mockImplementationOnce(hold).mockImplementationOnce(hold).mockResolvedValue(null)
  const stop = new AbortController()
  const first = run(vaultPicture('sample-first'), stop.signal)
  const second = run(vaultPicture('sample-second'))
  const third = run(vaultPicture('sample-third'))
  try {
    stop.abort()
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(3))
    await Promise.all([first, third])
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    releases.forEach((release) => release())
    await Promise.all([first, second, third])
  }
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('hands back a slot after 15 seconds and ignores the eventual settlement for capacity', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(''))
  const releases = new Map<string, () => void>()
  const data = 'data:image/png;base64,AAAA'
  const prepare = vi
    .spyOn(imagePrep, 'prepareImageForApi')
    .mockImplementation((path) => new Promise((resolve) => releases.set(path, () => resolve(data))))
  const pending = [run(vaultPicture('sample-first'))]
  try {
    await vi.advanceTimersByTimeAsync(1)
    pending.push(run(vaultPicture('sample-second')), run(vaultPicture('sample-third')))
    await vi.advanceTimersByTimeAsync(14998)
    expect(prepare).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(prepare).toHaveBeenCalledTimes(3)
    expect(fetch).not.toHaveBeenCalled()
    pending.push(run(vaultPicture('sample-fourth')))
    releases.get('sample-first.png')!()
    await vi.advanceTimersByTimeAsync(0)
    expect(prepare).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls[0]?.[1]?.body).toContain(data)
    releases.get('sample-third.png')!()
    await vi.advanceTimersByTimeAsync(0)
    expect(prepare).toHaveBeenCalledTimes(4)
  } finally {
    prepare.mockResolvedValue(null)
    releases.forEach((release) => release())
    vi.useRealTimers()
    await Promise.all(pending)
  }
})

it.each(['responses', 'chat/completions'] as const)(
  'sends %s bytes without an intermediate joined history array',
  async (mode) => {
    const client = new OpenAIClient()
    const config = mode === 'responses' ? model : { ...model, apiMode: undefined }
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(''))
    const tools = [{ name: 'inspect', description: 'Inspect', parameters: { type: 'object' } }]
    const histories: Message[][] = [
      [],
      [
        {
          ...user,
          content: [
            { type: 'text', text: 'sample λ' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
          ],
        },
      ],
    ]
    for (const history of histories) {
      const expected = client['buildRequestBody'](config, '', history, tools, {})
      const rows = expected[mode === 'responses' ? 'input' : 'messages'] as unknown[]
      const first = JSON.stringify(rows[0])
      const original = Array.prototype.join
      let historyJoins = 0
      const join = vi.spyOn(Array.prototype, 'join').mockImplementation(function (
        this: unknown[],
        separator?: string
      ) {
        if (separator === ',' && first !== undefined && this[0] === first) historyJoins++
        return original.call(this, separator)
      })
      try {
        for await (const event of client.stream(config, '', history, tools)) {
          if (event.type === 'done') break
        }
      } finally {
        join.mockRestore()
      }
      expect(fetch.mock.calls.at(-1)![1]!.body).toBe(JSON.stringify(expected))
      expect(historyJoins).toBe(0)
    }
  }
)

it('checks Stop when yielding during request serialization', async () => {
  const fetch = fake([])
  const stop = new AbortController()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 9))
  const original = window.setTimeout
  vi.spyOn(window, 'setTimeout').mockImplementation((handler, delay, ...args) =>
    original.call(
      window,
      () => {
        if (delay === 0) stop.abort()
        if (typeof handler === 'function') handler(...args)
      },
      delay
    )
  )
  expect((await run([user], stop.signal)).at(-1)).toMatchObject({
    type: 'done',
    message: { stopReason: 'aborted' },
  })
  expect(stop.signal.aborted).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})
