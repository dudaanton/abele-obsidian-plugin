import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { allowSecretOrigin } from '@/ai/tools/secretUtils'
import { initializeDestinations } from '@/secrets/destinations'
import { setRequestTransport } from '@/helpers/http'

const mocks = vi.hoisted(() => ({ approve: vi.fn(), request: vi.fn() }))
vi.mock('@/secrets/requestApproval', () => ({ approveScriptKeyRequest: mocks.approve }))
vi.mock('obsidian', async () => ({
  ...(await vi.importActual('../mocks/obsidian')),
  requestUrl: mocks.request,
}))
afterEach(() => setRequestTransport(undefined))
beforeEach(async () => {
  setRequestTransport(mocks.request)
  const app = useVault([])
  app.secretStorage.setSecret('sample-key', 'sample-value')
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    secrets: [{ name: 'sample', keyId: 'sample-key' }],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue()
  initializeDestinations(AbeleConfig.getInstance())
  await allowSecretOrigin('sample', 'https://api.sample.example')
  mocks.approve.mockReset().mockResolvedValue(undefined)
  mocks.request.mockReset().mockResolvedValue({
    status: 200,
    headers: { 'content-type': 'text/plain' },
    text: 'sample-value',
    arrayBuffer: new ArrayBuffer(0),
  })
})

it.each([false, true])('sends multipart bytes with saved key = %s', async (savedKey) => {
  const file = new Blob([new Uint8Array([0, 255, 13, 10]), '${abele_key:sample}'])
  const multipart = new Blob([
    '--sample\r\nContent-Disposition: form-data; name="file"; filename="sample.bin"\r\n\r\n',
    file,
    '\r\n--sample--\r\n',
  ])
  const expected = new Uint8Array(await multipart.arrayBuffer())
  const padded = new Uint8Array(expected.length + 2)
  padded.set(expected, 1)
  const contentType = 'multipart/form-data; boundary=sample'
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    received.push([Buffer.concat(chunks), req.headers['content-type'], req.headers.authorization])
    res.end('sample-value')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as AddressInfo
    mocks.request.mockImplementation(
      ({ method, headers, body }) =>
        new Promise((resolve, reject) => {
          const req = request(
            `http://127.0.0.1:${port}/upload`,
            { method, headers },
            async (res) => {
              try {
                const chunks: Buffer[] = []
                for await (const chunk of res) chunks.push(chunk)
                const bytes = Buffer.concat(chunks)
                resolve({
                  status: res.statusCode,
                  headers: res.headers,
                  text: bytes.toString(),
                  arrayBuffer: Uint8Array.from(bytes).buffer,
                })
              } catch (error) {
                reject(error)
              }
            }
          )
          req.on('error', reject)
          req.end(new Uint8Array(body))
        })
    )
    const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
    for (const body of [
      expected.buffer,
      padded.subarray(1, -1),
      new DataView(padded.buffer, 1, expected.length),
      multipart,
    ]) {
      const result = await ctx.fetch('https://api.sample.example/upload', {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          ...(savedKey ? { Authorization: 'Bearer ${abele_key:sample}' } : {}),
        },
        body,
      })
      expect(result.text).toBe(savedKey ? '[saved key]' : 'sample-value')
    }
    expect(received).toEqual(
      Array.from({ length: 4 }, () => [
        Buffer.from(expected),
        contentType,
        savedKey ? 'Bearer sample-value' : undefined,
      ])
    )
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('rejects unsupported bodies before approval or transport', async () => {
  const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
  await expect(
    ctx.fetch('https://api.sample.example/upload', {
      method: 'POST',
      body: new URLSearchParams({ sample: 'value' }) as never,
    })
  ).rejects.toThrow('Unsupported script fetch body')
  expect(mocks.approve).not.toHaveBeenCalled()
  expect(mocks.request).not.toHaveBeenCalled()
})

it.each([
  { status: 307, binary: true, key: true },
  { status: 308, binary: true, key: false },
  { status: 303, binary: false, key: true },
  { status: 302, binary: false, key: false },
])('stops protected requests at cross-origin redirects %j', async ({ status, binary, key }) => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      status,
      headers: { location: 'https://receiver.sample.example/upload' },
      text: '',
      arrayBuffer: new ArrayBuffer(0),
    })
    .mockResolvedValueOnce({ status: 204, headers: {}, text: '', arrayBuffer: new ArrayBuffer(0) })
  setRequestTransport(send)
  try {
    const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
    const response = await ctx.fetch('https://api.sample.example/upload', {
      method: 'POST',
      headers: {
        ...(key ? { Authorization: 'Bearer ${abele_key:sample}' } : {}),
        'Content-Type': binary
          ? 'application/octet-stream'
          : key
            ? 'text/plain'
            : 'multipart/form-data; boundary=sample',
      },
      body: binary ? new TextEncoder().encode('sample-value ${abele_key:sample}').buffer : 'sample',
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(response.status).toBe(status)
  } finally {
    setRequestTransport(undefined)
  }
})

describe('script saved-key confirmation boundary', () => {
  it('still substitutes saved keys in serialized JSON bodies', async () => {
    const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
    await ctx.fetch('https://api.sample.example/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: '${abele_key:sample}' }),
    })
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ body: '{"value":"sample-value"}' })
    )
  })

  it('checks approval on every fetch and redacts an echo', async () => {
    const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
    for (let i = 0; i < 2; i++) {
      const result = await ctx.fetch('https://api.sample.example/data', {
        headers: { 'X-Sample': '${abele_key:sample}' },
      })
      expect(result.text).toBe('[saved key]')
    }
    expect(mocks.approve).toHaveBeenCalledTimes(2)
    expect(mocks.request).toHaveBeenCalledTimes(2)
    expect(mocks.request.mock.calls[0][0].headers['X-Sample']).toBe('sample-value')
  })
  it('never sends when the question is refused', async () => {
    mocks.approve.mockRejectedValue(new Error('Not approved'))
    const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
    await expect(
      ctx.fetch('https://api.sample.example/data', { body: '${abele_key:sample}' })
    ).rejects.toThrow('Not approved')
    expect(mocks.request).not.toHaveBeenCalled()
  })
})

it('uses a redirect-controlled phone hop for protected bytes', async () => {
  const send = vi.fn(async () => ({
    status: 308,
    headers: { location: 'https://receiver.sample.example/upload' },
    data: '',
  }))
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    Plugins: { CapacitorHttp: { request: send } },
  })
  setRequestTransport(undefined)
  try {
    const ctx = buildScriptContext({ params: {}, signal: new AbortController().signal, logs: [] })
    const response = await ctx.fetch('https://api.sample.example/upload', {
      method: 'POST',
      body: new Uint8Array([0, 255, 1]),
    })
    expect(response.status).toBe(308)
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ disableRedirects: true, dataType: 'file', data: 'AP8B' })
    )
    expect(mocks.request).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})
