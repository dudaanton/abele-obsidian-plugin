import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { Server } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { createHash } from 'node:crypto'

/**
 * Test-only freeze: while `file` exists, the server blocks before handling any request. A test
 * stops the process as well, but the bench's CPU throttle stops and continues every process it
 * owns, which also woke a server a test had stopped; the blocked loop stays down until the file
 * is removed.
 */
export function installFixtureFreeze(file) {
  const emit = Server.prototype.emit
  const cell = new Int32Array(new SharedArrayBuffer(4))
  Server.prototype.emit = function (event, ...args) {
    if (event === 'request') while (existsSync(file)) Atomics.wait(cell, 0, 0, 20)
    return emit.call(this, event, ...args)
  }
  syncBuiltinESMExports()
}

/** Arm before starting a transfer. The server acknowledges a matching arrival
 * before routing it, eliminating the observe-then-freeze race in the controller. */
export function installFixtureTransferGate(file, held) {
  const emit = Server.prototype.emit
  const timers = new Set()
  Server.prototype.emit = function (event, ...args) {
    if (event !== 'request' || !existsSync(file)) return emit.call(this, event, ...args)
    const phase = readFileSync(file, 'utf8')
    const [request, response] = args
    const path = (request.url ?? '').split('?')[0]
    const matches =
      phase === 'upload'
        ? request.method === 'PUT' && path.startsWith('/v2/uploads/')
        : phase === 'pull' && request.method === 'GET' && /^\/v2\/files\/[^/]+\/content$/.test(path)
    if (!matches) return emit.call(this, event, ...args)
    writeFileSync(held, phase)
    const release = () => {
      clearInterval(timer)
      timers.delete(timer)
    }
    const timer = setInterval(() => {
      if (existsSync(file) && readFileSync(file, 'utf8') === phase) return
      release()
      if (!request.destroyed && !response.destroyed) emit.call(this, event, ...args)
    }, 10)
    timers.add(timer)
    response.once('close', release)
    timer.unref()
    return true
  }
  syncBuiltinESMExports()
  return () => {
    for (const timer of timers) clearInterval(timer)
    Server.prototype.emit = emit
    syncBuiltinESMExports()
  }
}

/** Test-only observation at the actual fixture HTTP server, before Fastify routing. */
export function installFixtureHttpTrace(write, closeConnections = false) {
  const emit = Server.prototype.emit
  const sockets = new WeakMap()
  let next = 0
  Server.prototype.emit = function (event, ...args) {
    if (event === 'upgrade') {
      const [request, socket] = args
      let connection = sockets.get(socket)
      if (!connection) {
        connection = ++next
        sockets.set(socket, connection)
      }
      const base = {
        connection,
        port: socket.localPort,
        startedAt: Date.now(),
        route: (request.url ?? '').split('?')[0] === '/v2/events' ? '/v2/events' : '/other',
      }
      // Upgrade is not an HTTP request event. Absence from the old HTTP trace
      // could not distinguish a broken reverse from a server-side close.
      write({ ...base, event: 'upgrade', listeners: this.listenerCount('upgrade') })
      socket.once('close', (hadError) =>
        write({
          ...base,
          event: 'upgrade-close',
          hadError,
          bytesRead: socket.bytesRead,
          bytesWritten: socket.bytesWritten,
          durationMs: Date.now() - base.startedAt,
        })
      )
    }
    if (event === 'request') {
      const [request, response] = args
      let connection = sockets.get(request.socket)
      if (!connection) {
        connection = ++next
        sockets.set(request.socket, connection)
      }
      const startedAt = Date.now()
      // Never record authorization, query strings, body bytes, or user-selected paths.
      const path = (request.url ?? '').split('?')[0]
      const route = [
        '/v2/connection',
        '/v2/commit',
        '/v2/changes',
        '/v2/manifest',
        '/healthz',
      ].includes(path)
        ? path
        : path.startsWith('/v2/uploads/')
          ? '/v2/uploads/:id'
          : /^\/v2\/files\/[^/]+\/external\/verify$/.test(path)
            ? '/v2/files/:id/external/verify'
            : /^\/v2\/files\/[^/]+\/content$/.test(path)
              ? '/v2/files/:id/content'
              : '/other'
      const base = {
        connection,
        port: request.socket.localPort,
        method: request.method,
        route,
        startedAt,
        ...(route === '/v2/files/:id/content'
          ? { contentKey: createHash('sha256').update(path.split('/')[3]).digest('hex') }
          : {}),
        ...(route === '/v2/uploads/:id' && request.method === 'PUT'
          ? { uploadPartKey: createHash('sha256').update(path).digest('hex') }
          : {}),
      }
      // Do not start body flow before Fastify installs its parser.
      const declaredBytes = Number(request.headers['content-length']) || 0
      // Observe end without reading/resuming the stream. Arrival-to-finish alone
      // conflates receiving an upload body with processing it in the fixture.
      let bodyReceivedMs = null
      request.once('end', () => {
        bodyReceivedMs = Date.now() - startedAt
      })
      write({ ...base, event: 'arrival' })
      response.once('finish', () =>
        write({
          ...base,
          event: 'finish',
          status: response.statusCode,
          connectionClose: String(response.getHeader('Connection')).toLowerCase() === 'close',
          declaredBytes,
          bodyComplete: request.complete,
          bodyReceivedMs,
          durationMs: Date.now() - startedAt,
        })
      )
      response.once('close', () => {
        if (!response.writableFinished)
          write({
            ...base,
            event: 'interrupted',
            declaredBytes,
            bodyComplete: request.complete,
            bodyReceivedMs,
            durationMs: Date.now() - startedAt,
          })
      })
      const audit =
        request.method === 'GET' &&
        route === '/v2/files/:id/content' &&
        request.socket.remoteAddress === '127.0.0.1' &&
        request.headers['x-abele-fixture-audit'] === '1'
      if (closeConnections && !audit) {
        response.shouldKeepAlive = false
        response.setHeader('Connection', 'close')
      }
    }
    return emit.call(this, event, ...args)
  }
  syncBuiltinESMExports()
  return () => {
    Server.prototype.emit = emit
    syncBuiltinESMExports()
  }
}

if (process.env.ABELE_FIXTURE_FREEZE_FILE)
  installFixtureFreeze(process.env.ABELE_FIXTURE_FREEZE_FILE)
if (process.env.ABELE_FIXTURE_TRANSFER_GATE)
  installFixtureTransferGate(
    process.env.ABELE_FIXTURE_TRANSFER_GATE,
    process.env.ABELE_FIXTURE_TRANSFER_HELD
  )
if (process.env.ABELE_FIXTURE_HTTP_TRACE === '1') {
  installFixtureHttpTrace(
    (entry) => console.log('[sync-fixture-http] ' + JSON.stringify(entry)),
    process.env.E2E_TARGET === 'phone'
  )
}
