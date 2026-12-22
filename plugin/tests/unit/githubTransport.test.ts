import { describe, it, expect, vi } from 'vitest'
import { nativeRequest, singleHopRequest } from '@/github/transport'
import { createServer } from 'node:http'
import * as nodeHttp from 'node:http'
import { gzipSync } from 'node:zlib'

describe('single-hop GitHub native transport', () => {
  it('uses the desktop host loader without invoking the mobile-emulated plugin loader', async () => {
    const server = createServer((_req, res) => res.end('ok'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const host = window as typeof window & { require?: (name: string) => unknown }
    const original = host.require
    const loader = vi.fn(() => nodeHttp)
    host.require = loader
    try {
      const port = (server.address() as { port: number }).port
      await singleHopRequest({ url: `http://127.0.0.1:${port}/` })
      expect(loader).toHaveBeenCalledWith('http')
    } finally {
      host.require = original
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('names itself on desktop, where Node sends no User-Agent and GitHub refuses a request without one', async () => {
    const agents: Array<string | undefined> = []
    const server = createServer((req, res) => {
      agents.push(req.headers['user-agent'])
      res.end('ok')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const port = (server.address() as { port: number }).port
      await singleHopRequest({ url: `http://127.0.0.1:${port}/a` })
      await singleHopRequest({
        url: `http://127.0.0.1:${port}/b`,
        headers: { 'user-agent': 'sample-agent/1.0' },
      })
      expect(agents[0]).toMatch(/\S/)
      expect(agents[1]).toBe('sample-agent/1.0')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('decodes HTTP gzip on desktop without confusing it with a gzip archive file', async () => {
    const body = Buffer.from('{"login":"sample-account"}')
    const server = createServer((req, res) => {
      res.writeHead(
        200,
        req.url === '/file'
          ? { 'Content-Type': 'application/gzip' }
          : { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }
      )
      res.end(gzipSync(body))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address() as { port: number }
      const r = await singleHopRequest({ url: `http://127.0.0.1:${address.port}/api/v3/user` })
      expect(r.json).toEqual({ login: 'sample-account' })
      expect(new Uint8Array(r.arrayBuffer)).toEqual(new Uint8Array(body))
      const file = await singleHopRequest({ url: `http://127.0.0.1:${address.port}/file` })
      expect(new Uint8Array(file.arrayBuffer)).toEqual(new Uint8Array(gzipSync(body)))
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  })

  it('accepts native JSON decoding when Content-Type overrides the requested arraybuffer response', async () => {
    const request = vi.fn(async () => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      data: { login: 'sample-account' },
    }))
    const r = await nativeRequest({ url: 'https://git.example.test/api/v3/user' }, { request })
    expect(r.json).toEqual({ login: 'sample-account' })
    expect(r.text).toBe('{"login":"sample-account"}')
  })

  it('disables automatic redirects and asks for base64 bytes on the native bridge', async () => {
    const request = vi.fn(async () => ({
      status: 302,
      headers: { Location: 'https://other.example.test/file' },
      data: 'eA==',
    }))
    const r = await nativeRequest(
      { url: 'https://git.example.test/api/v3/user', headers: { Authorization: 'Bearer fake' } },
      { request }
    )
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ disableRedirects: true, responseType: 'arraybuffer' })
    )
    expect(r.status).toBe(302)
    expect(new Uint8Array(r.arrayBuffer)).toEqual(new Uint8Array([120]))
  })

  it('rejects native oversize data before decoding and drops a cancelled reply', async () => {
    const url = 'https://downloads.sample.example/file'
    const request = vi.fn(async () => ({ status: 200, headers: {}, data: '!!!!!!!!' }))
    await expect(
      nativeRequest({ url }, { request }, { maxBytes: 2, timeoutMs: 200 })
    ).rejects.toThrow('Response too large')
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ connectTimeout: 200, readTimeout: 200 })
    )
    const controller = new AbortController()
    request.mockImplementationOnce(async () => {
      controller.abort()
      return { status: 200, headers: {}, data: 'eA==' }
    })
    await expect(
      nativeRequest({ url }, { request }, { signal: controller.signal })
    ).rejects.toHaveProperty('name', 'AbortError')
  })
})
