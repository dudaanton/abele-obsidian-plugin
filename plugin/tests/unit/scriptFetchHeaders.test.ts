import { expect, it, vi } from 'vitest'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { request } from '@/helpers/http'
import { openHttpStream } from '@/helpers/streamingHttp'
import { useVault } from '../helpers/testEnv'

vi.mock('@/helpers/http', () => ({ request: vi.fn(), checkRequest: () => [] }))
vi.mock('@/helpers/streamingHttp', () => ({ openHttpStream: vi.fn() }))

it('delivers background script fetch lines before EOF without a buffered request', async () => {
  useVault([])
  const controller = new AbortController()
  let writer: ReadableStreamDefaultController<Uint8Array> | undefined
  const body = new ReadableStream<Uint8Array>({
    start(value) { writer = value },
  })
  vi.mocked(openHttpStream).mockImplementationOnce(async (_hop, signal) => {
    signal.addEventListener('abort', () => writer?.error(new Error('Stopped')), { once: true })
    return { status: 200, headers: new Headers(), body }
  })
  const script = buildScriptContext({
    background: true,
    params: {},
    signal: controller.signal,
    logs: [],
  })
  const line = vi.fn()
  const request = script.fetch('https://sample.invalid/data', { onChunk: line })
  const stopped = expect(request).rejects.toThrow('Stopped')
  writer?.enqueue(new TextEncoder().encode('sample ready\n'))
  await vi.waitFor(() => expect(line).toHaveBeenCalledExactlyOnceWith('sample ready'))
  controller.abort()
  await stopped
})

it.each(['content-type', 'Content-Type', 'CONTENT-TYPE'])(
  'decodes JSON from the %s response header',
  async (name) => {
    useVault([])
    vi.mocked(request).mockResolvedValue({
      status: 200,
      headers: { [name]: 'application/json; charset=utf-8' },
      text: '{"sample":true}',
    } as never)
    const script = buildScriptContext({
      params: {},
      signal: new AbortController().signal,
      logs: [],
      formHandler: async () => null,
    })
    const response = await script.fetch('https://sample.invalid/data')
    expect(response.data).toEqual({ sample: true })
  }
)

const context = () =>
  buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
it.each(['fetch', 'downloadFile', 'downloadImage'] as const)(
  '%s passes body limit and deadline to transport',
  async (method) => {
    useVault([])
    vi.mocked(request).mockRejectedValueOnce(new Error('transport sentinel'))
    await expect(
      context()[method]('https://sample.invalid/data', { maxBytes: 104857600, timeout: 1800000 })
    ).rejects.toThrow('transport sentinel')
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        maxBytes: 104857600,
        timeoutMs: 1800000,
        signal: expect.any(AbortSignal),
      })
    )
  }
)
it.each([0, -1, 1.5, NaN, Infinity, 209715201])('rejects invalid maxBytes %s', async (maxBytes) => {
  useVault([])
  await expect(context().fetch('https://sample.invalid/data', { maxBytes })).rejects.toThrow(
    /maxBytes.*209715200/
  )
})
it('rejects timeout above thirty minutes', async () => {
  useVault([])
  await expect(
    context().fetch('https://sample.invalid/data', { timeout: 1800001 })
  ).rejects.toThrow(/timeout.*1800000/)
})
it('explains how to raise the response limit', async () => {
  useVault([])
  vi.mocked(request).mockRejectedValueOnce(new Error('Response too large (limit 20971520 bytes)'))
  await expect(context().fetch('https://sample.invalid/data')).rejects.toThrow(/20971520.*maxBytes/)
})

it.each(['fetch', 'downloadFile', 'downloadImage'] as const)(
  '%s keeps the default limits',
  async (method) => {
    useVault([])
    vi.mocked(request).mockRejectedValueOnce(new Error('transport sentinel'))
    await expect(context()[method]('https://sample.invalid/data')).rejects.toThrow(
      'transport sentinel'
    )
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxBytes: 20971520, timeoutMs: 300000 })
    )
  }
)
it('accepts the exact size ceiling', async () => {
  useVault([])
  vi.mocked(request).mockRejectedValueOnce(new Error('transport sentinel'))
  await expect(
    context().fetch('https://sample.invalid/data', { maxBytes: 209715200 })
  ).rejects.toThrow('transport sentinel')
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ maxBytes: 209715200 }))
})
it.each(['fetch', 'downloadFile', 'downloadImage'] as const)(
  '%s preserves legacy timeout defaults and fractional waits',
  async (method) => {
    useVault([])
    for (const timeout of [undefined, 0, -1, -Infinity, NaN, 1.5]) {
      vi.mocked(request).mockRejectedValueOnce(new Error('transport sentinel'))
      await expect(context()[method]('https://sample.invalid/data', { timeout })).rejects.toThrow(
        'transport sentinel'
      )
      expect(request).toHaveBeenLastCalledWith(
        expect.objectContaining({
          timeoutMs: timeout && timeout > 0 ? timeout : 300000,
        })
      )
    }
  }
)
