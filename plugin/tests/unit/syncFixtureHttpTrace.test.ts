// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { createServer, request, Agent } from 'node:http'
import { createHash } from 'node:crypto'
import {
  installFixtureHttpTrace,
  installFixtureTransferGate,
} from '../e2e/helpers/syncFixtureHttpTrace.mjs'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

it.each(['upload', 'pull'])(
  'holds the next %s request before handling it, without blocking control requests',
  async (phase) => {
    const dir = mkdtempSync(join(tmpdir(), 'fixture-transfer-'))
    const gate = join(dir, 'gate'),
      held = join(dir, 'held')
    const restore = installFixtureTransferGate(gate, held)
    const handled: string[] = []
    const server = createServer((incoming, outgoing) => {
      handled.push(incoming.url!)
      incoming.resume()
      incoming.on('end', () => outgoing.end('ok'))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
    const path = phase === 'upload' ? '/v2/uploads/sample' : '/v2/files/sample/content'
    let work: Promise<Response> | undefined
    try {
      writeFileSync(gate, phase)
      work = globalThis.fetch(base + path, { method: phase === 'upload' ? 'PUT' : 'GET' })
      const until = Date.now() + 2000
      while (!existsSync(held) && Date.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 5))
      expect(existsSync(held)).toBe(true)
      expect(handled).toEqual([])
      expect(await (await globalThis.fetch(base + '/healthz')).text()).toBe('ok')
      expect(handled).toEqual(['/healthz'])
      rmSync(gate)
      expect(await (await work).text()).toBe('ok')
      expect(handled).toContain(path)
    } finally {
      rmSync(gate, { force: true })
      await work?.catch(() => {})
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      restore()
      rmSync(dir, { recursive: true, force: true })
    }
  }
)

it('attributes fixture upgrades without recording headers, tokens or query strings', async () => {
  const entries: Record<string, unknown>[] = []
  const restore = installFixtureHttpTrace(
    (entry: Record<string, unknown>) => entries.push(entry),
    true
  )
  const server = createServer()
  server.on('upgrade', (_incoming, socket) => {
    socket.end(
      'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as import('node:net').AddressInfo).port
  try {
    await new Promise<void>((resolve, reject) => {
      const req = request(`http://127.0.0.1:${port}/v2/events?token=private`, {
        headers: { Connection: 'Upgrade', Upgrade: 'websocket', Authorization: 'Bearer private' },
      })
      req.on('upgrade', (_response, socket) => {
        socket.destroy()
        resolve()
      })
      req.on('error', reject)
      req.end()
    })
    expect(entries).toContainEqual(
      expect.objectContaining({ event: 'upgrade', route: '/v2/events', port, listeners: 1 })
    )
    expect(JSON.stringify(entries)).not.toContain('private')
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    restore()
  }
})

it('records server arrivals and finishes without credentials and prevents phone socket reuse', async () => {
  const entries: Record<string, unknown>[] = []
  const restore = installFixtureHttpTrace(
    (entry: Record<string, unknown>) => entries.push(entry),
    true
  )
  const agent = new Agent({ keepAlive: true })
  const server = createServer((incoming, outgoing) => {
    incoming.resume()
    incoming.on('end', () => outgoing.end('ok'))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as import('node:net').AddressInfo).port
  const send = (audit = false) =>
    new Promise<string | undefined>((resolve, reject) => {
      const req = request(
        `http://127.0.0.1:${port}${audit ? '/v2/files/sample/content' : '/v2/commit'}?secret=private`,
        {
          agent,
          method: audit ? 'GET' : 'POST',
          headers: {
            Authorization: 'Bearer private',
            ...(audit ? { 'x-abele-fixture-audit': '1' } : {}),
          },
        },
        (response) => {
          response.resume()
          response.on('end', () => resolve(response.headers.connection))
        }
      )
      req.on('error', reject)
      req.end(audit ? undefined : 'private body')
    })
  try {
    expect(await send()).toBe('close')
    expect(await send()).toBe('close')
    const arrivals = entries.filter((one) => one.event === 'arrival')
    expect(arrivals).toHaveLength(2)
    expect(arrivals[0].connection).not.toBe(arrivals[1].connection)
    expect(entries.filter((one) => one.event === 'finish')).toHaveLength(2)
    expect(await send(true)).toBe('keep-alive')
    expect(await send(true)).toBe('keep-alive')
    const audit = entries.filter((one) => one.event === 'arrival').slice(2)
    expect(audit).toHaveLength(2)
    expect(audit[0].connection).toBe(audit[1].connection)
    expect(JSON.stringify(entries)).not.toContain('private')
    expect(entries[1]).toMatchObject({
      route: '/v2/commit',
      port,
      declaredBytes: 12,
      bodyComplete: true,
      bodyReceivedMs: expect.any(Number),
      status: 200,
      connectionClose: true,
    })
    expect(Number(entries[1].bodyReceivedMs)).toBeLessThanOrEqual(Number(entries[1].durationMs))
  } finally {
    agent.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    restore()
  }
})

it('separates receiving the request body from fixture processing without starting body flow', async () => {
  const entries: Record<string, unknown>[] = []
  let now = 1000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  const restore = installFixtureHttpTrace((entry: Record<string, unknown>) => entries.push(entry))
  let arrived!: () => void
  const arrival = new Promise<void>((resolve) => (arrived = resolve))
  const server = createServer((incoming, outgoing) => {
    expect(incoming.readableFlowing).toBeNull()
    incoming.resume()
    incoming.on('end', () => {
      now = 1100
      outgoing.end('ok')
    })
    arrived()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as import('node:net').AddressInfo).port
  const req = request(`http://127.0.0.1:${port}/v2/uploads/sample`, {
    method: 'PUT',
    headers: { 'Content-Length': '4' },
  })
  const finished = new Promise<void>((resolve, reject) => {
    req.on('error', reject)
    req.on('response', (response) => {
      response.resume()
      response.on('end', resolve)
    })
  })
  try {
    req.flushHeaders()
    await arrival
    expect(entries).toHaveLength(1)
    now = 1030
    req.end('data')
    await finished
    expect(entries[1]).toMatchObject({
      event: 'finish',
      declaredBytes: 4,
      bodyReceivedMs: 30,
      durationMs: 100,
    })
  } finally {
    req.destroy()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    restore()
    clock.mockRestore()
  }
})

it('identifies hydration and ranged content routes without recording file identities', async () => {
  const entries: Record<string, unknown>[] = []
  const restore = installFixtureHttpTrace(
    (entry: Record<string, unknown>) => entries.push(entry),
    true
  )
  const server = createServer((_incoming, outgoing) => outgoing.end('ok'))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as import('node:net').AddressInfo).port
  try {
    for (const route of [
      '/v2/files/private-id/external/verify',
      '/v2/files/private-id/content',
      '/v2/changes',
    ]) {
      const response = await globalThis.fetch(`http://127.0.0.1:${port}${route}`)
      await response.text()
      expect(response.headers.get('connection')).toBe('close')
    }
    expect(entries.filter((one) => one.event === 'arrival').map((one) => one.route)).toEqual([
      '/v2/files/:id/external/verify',
      '/v2/files/:id/content',
      '/v2/changes',
    ])
    expect(JSON.stringify(entries)).not.toContain('private-id')
    expect(
      entries.find((one) => one.event === 'arrival' && one.route === '/v2/files/:id/content')
    ).toMatchObject({
      contentKey: createHash('sha256').update('private-id').digest('hex'),
    })
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    restore()
  }
})
