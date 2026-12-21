import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenAIClient } from '@/ai/client/OpenAIClient'

// Exercise the parser directly so malformed frames never reach the chat assembler.
const parse = (stream: ReadableStream<Uint8Array>) =>
  (
    new OpenAIClient() as unknown as {
      parseSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown>
    }
  ).parseSSE(stream)

afterEach(() => vi.useRealTimers())
describe('chat stream bounds', () => {
  it('abandons a silent reader', async () => {
    vi.useFakeTimers()
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ cancel })
    const check = expect(parse(stream).next()).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(60_001)
    await check
    expect(cancel).toHaveBeenCalled()
  })
  it('refuses an endless SSE line', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: ' + 'x'.repeat(2 * 1024 * 1024 + 1)))
      },
      cancel,
    })
    await expect(parse(stream).next()).rejects.toThrow(/too large/i)
    expect(cancel).toHaveBeenCalled()
  })
})

it('yields during serialization of a screenshot-heavy provider request', async () => {
  const messages = Array.from({ length: 120 }, (_, index) => ({
    role: 'user' as const,
    timestamp: index,
    content: [
      {
        type: 'image_url' as const,
        image_url: { url: 'data:image/png;base64,' + 'YWJj'.repeat(90_000) + index },
      },
    ],
  }))
  const original = JSON.stringify
  let longest = 0
  let total = 0
  const stringify = vi.spyOn(JSON, 'stringify').mockImplementation((value: unknown) => {
    const start = performance.now()
    const result = original(value)
    const duration = performance.now() - start
    if (result?.length > 100_000) {
      longest = Math.max(longest, duration)
      total += duration
    }
    return result
  })
  let timerRan = false
  let responsive = false
  let body: string | undefined
  const timer = setTimeout(() => {
    timerRan = true
  }, 0)
  const fetch = vi.spyOn(window, 'fetch').mockImplementation(async (_url, init) => {
    responsive = timerRan
    body = init?.body as string
    return new Response(
      'data: {"choices":[{"delta":{"content":"Sample"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    )
  })
  try {
    const model = {
      id: 'sample',
      name: 'Sample',
      baseUrl: 'https://sample.invalid/v1',
      apiKey: 'sample',
      contextWindow: 1_000_000,
      maxTokens: 100,
    }
    for await (const event of new OpenAIClient().stream(model, 'Sample', messages, []))
      expect(event.type).not.toBe('error')
    console.info('PROVIDER_REQUEST_JSON', { longest, total, bytes: body?.length })
    expect(JSON.parse(body!).messages.slice(1)).toEqual(
      messages.map(({ role, content }) => ({ role, content }))
    )
    expect(responsive).toBe(true)
  } finally {
    clearTimeout(timer)
    fetch.mockRestore()
    stringify.mockRestore()
  }
})
