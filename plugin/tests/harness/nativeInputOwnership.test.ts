import { createHmac, randomBytes } from 'node:crypto'
import { createServer as createTcpServer } from 'node:net'
import { Worker } from 'node:worker_threads'
import { request } from 'node:http'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { gestureLeaseRequest, inputQueueAdmission } from '../e2e/helpers/nativeInput'

const workers: Worker[] = []
const dirs: string[] = []

function acquireHeaders(
  crypto: Pick<typeof import('node:crypto'), 'createHmac' | 'randomBytes'>,
  port: number
) {
  const nonce = crypto.randomBytes(24).toString('hex')
  return {
    'x-abele-gesture-nonce': nonce,
    'x-abele-gesture-proof': crypto
      .createHmac('sha256', 'sample')
      .update(JSON.stringify(['request', nonce, port, '/acquire', true]))
      .digest('hex'),
    'x-abele-gesture-stream': '1',
  }
}

it('keeps gesture control connections out of the renderer shared socket pool', async () => {
  const sockets = new Set()
  const server = createServer((req, res) => {
    // A previous owner's late bytes must never enter a new control exchange.
    if (sockets.has(req.socket)) req.socket.write('sample stale reply\r\n')
    sockets.add(req.socket)
    res.setHeader(
      'x-abele-gesture-proof',
      createHmac('sha256', 'sample')
        .update(
          JSON.stringify([
            'response',
            req.headers['x-abele-gesture-nonce'],
            req.socket.localPort,
            req.url,
            false,
          ])
        )
        .digest('hex')
    )
    res.end('ok')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = (server.address() as { port: number }).port
    await gestureLeaseRequest(port, 'sample', '/release/first', request)
    await gestureLeaseRequest(port, 'sample', '/release/second', request)
    expect(sockets.size).toBe(2)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
it.each(['non-HTTP', 'forged HTTP'])(
  'rebinds before input when a stale port has a %s peer',
  async (kind) => {
    const lane = await broker()
    let strangerConnections = 0
    const stranger = createTcpServer((socket) => {
      strangerConnections++
      socket.resume()
      const body = '{"id":"sample-fake-grant"}\n'
      socket.end(
        kind === 'non-HTTP'
          ? 'sample non-HTTP peer\r\n'
          : 'HTTP/1.1 200 OK\r\nContent-Length: ' + body.length + '\r\n\r\n' + body
      )
    })
    await new Promise<void>((resolve) => stranger.listen(0, '127.0.0.1', resolve))
    try {
      const port = (stranger.address() as { port: number }).port
      const grant = await gestureLeaseRequest(
        port,
        'sample',
        '/acquire',
        request,
        undefined,
        lane.backup
      )
      const { id } = JSON.parse(grant)
      expect(readFileSync(lane.log, 'utf8')).toBe('acquire\n')
      await gestureLeaseRequest(lane.port, 'sample', '/watch/' + id, request)
      await gestureLeaseRequest(port, 'sample', '/release/' + id, request, undefined, lane.backup)
      expect(strangerConnections).toBe(1)
      expect(readFileSync(lane.log, 'utf8')).toBe('acquire\nrelease\n')
    } finally {
      await new Promise<void>((resolve) => stranger.close(() => resolve()))
    }
  }
)

afterEach(async () => {
  await Promise.all(workers.splice(0).map((worker) => worker.terminate()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function broker(ignoreFirstRelease = false) {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules/input-owner-'))
  dirs.push(dir)
  const helper = join(dir, 'helper.cjs')
  const log = join(dir, 'events')
  const owners = join(dir, 'owners')
  writeFileSync(
    helper,
    `
    const fs = require('node:fs')
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      fs.appendFileSync(${JSON.stringify(log)}, line+'\\n')
      if (line === 'acquire') fs.appendFileSync(${JSON.stringify(owners)}, process.pid+'\\n')
      if (${ignoreFirstRelease} && line === 'release' &&
        fs.readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter(line => line === 'release').length === 1) return
      process.stdout.write(JSON.stringify({status:line==='acquire'?'acquired':'released'})+'\\n')
    })
  `
  )
  const ready = new SharedArrayBuffer(12)
  const state = new Int32Array(ready)
  const worker = new Worker(join(process.cwd(), 'tests/e2e/helpers/gestureLeaseBroker.mjs'), {
    workerData: {
      ready,
      secret: 'sample',
      ownerPid: process.pid,
      config: { python: process.execPath, helper, batch: dir, file: 'sample', maxSeconds: '15' },
    },
  })
  workers.push(worker)
  await expect.poll(() => Atomics.load(state, 0)).toBe(1)
  const port = Atomics.load(state, 1)
  const acquire = () => {
    let close!: () => void
    const result = new Promise<string>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: '/acquire',
          method: 'POST',
          headers: acquireHeaders({ createHmac, randomBytes }, port),
        },
        (res) => {
          let body = ''
          res.on('data', (chunk) => {
            body += chunk
            let newline
            while ((newline = body.indexOf('\n')) >= 0) {
              const message = JSON.parse(body.slice(0, newline))
              body = body.slice(newline + 1)
              if (message.id) resolve(message.id)
            }
          })
          res.on('end', () => reject(Error('lease response ended without owned stream')))
          res.on('error', () => {})
        }
      )
      req.on('error', reject)
      close = () => req.destroy()
      req.end()
    })
    return { result, close: () => close() }
  }
  return { acquire, log, owners, port, backup: Atomics.load(state, 2) }
}

it('releases a crashed owner process before admitting the next owner', async () => {
  const lane = await broker()
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
    const req = require('node:http').request({host:'127.0.0.1', port:${lane.port}, path:'/acquire', method:'POST',
      headers:(${acquireHeaders.toString()})(require('node:crypto'), ${lane.port})}, res => {
      let body = ''
      res.on('data', data => {
        body += data
        let newline
        while ((newline = body.indexOf('\\n')) >= 0) {
          const message = JSON.parse(body.slice(0, newline))
          body = body.slice(newline + 1)
          // Queue diagnostics may contain nested lease ids; only the grant owns input.
          if (message.id) process.send('owned')
        }
      })
    }); req.end()
  `,
    ],
    { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }
  )
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('message', () => resolve())
      child.once('error', reject)
      child.once('exit', () => reject(Error('owner exited before admission')))
    })
    const second = lane.acquire()
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill('SIGKILL')
    await exited
    await expect(second.result).resolves.toBeTypeOf('string')
    second.close()
  } finally {
    child.kill('SIGKILL')
  }
  await expect.poll(() => readFileSync(lane.log, 'utf8')).toBe('acquire\nacquire\n')
})

it('releases on renderer unload before its replacement requests input', async () => {
  const lane = await broker()
  await gestureLeaseRequest(lane.port, 'sample', '/acquire', request)
  window.dispatchEvent(new Event('unload'))
  const next = lane.acquire()
  await expect(next.result).resolves.toBeTypeOf('string')
  next.close()
  await expect.poll(() => readFileSync(lane.log, 'utf8')).toBe('acquire\nacquire\n')
})

it('releases a host-owned lease when its renderer reloads while the host stays alive', async () => {
  const lane = await broker()
  const host = lane.acquire()
  const id = await host.result
  await gestureLeaseRequest(lane.port, 'sample', '/watch/' + id, request)
  window.dispatchEvent(new Event('unload'))
  const next = lane.acquire()
  await next.result
  next.close()
  host.close()
  await expect.poll(() => readFileSync(lane.log, 'utf8')).toBe('acquire\nacquire\n')
})

it('accepts renderer retirement while the helper is busy and reclaims on owner disconnect', async () => {
  const lane = await broker(true)
  const first = lane.acquire()
  const id = await first.result
  const firstHelper = Number(readFileSync(lane.owners, 'utf8').trim())
  await expect(gestureLeaseRequest(lane.port, 'sample', '/retire/' + id, request)).resolves.toBe(
    'accepted'
  )
  await expect(
    inputQueueAdmission(async (signal) => {
      await gestureLeaseRequest(lane.port, 'sample', '/acquire', request, signal)
      throw Error('retiring owner admitted another client')
    }, 300)
  ).rejects.toThrow(/input queue busy.*releasing/)
  const next = lane.acquire()
  first.close()
  await expect(next.result).resolves.toBeTypeOf('string')
  expect(() => process.kill(firstHelper, 0)).toThrow(/ESRCH/)
  next.close()
  expect(readFileSync(lane.log, 'utf8')).toBe('acquire\nrelease\nacquire\n')
})

it('bounds a lost release acknowledgment and serves the next owner with a new helper', async () => {
  const lane = await broker(true)
  const first = lane.acquire()
  const id = await first.result
  const releasing = expect(
    gestureLeaseRequest(lane.port, 'sample', '/release/' + id, request)
  ).rejects.toThrow(/release timed out/)
  const next = lane.acquire()
  await releasing
  await next.result
  next.close()
  first.close()
  await expect.poll(() => readFileSync(lane.log, 'utf8')).toBe('acquire\nrelease\nacquire\n')
}, 12000)

it('cancels a queued connection and reports its owner and queue age without late acquisition', async () => {
  const lane = await broker()
  const first = lane.acquire()
  await first.result
  await expect(
    inputQueueAdmission(async (signal) => {
      await gestureLeaseRequest(lane.port, 'sample', '/acquire', request, signal)
      throw Error('cancelled input was admitted')
    }, 300)
  ).rejects.toThrow(/current owner:.*pid.*queueAgeMs/)
  first.close()
  const next = lane.acquire()
  await next.result
  next.close()
  await expect.poll(() => readFileSync(lane.log, 'utf8')).toBe('acquire\nacquire\n')
})

it('keeps a legitimate live operation owned and admits waiting owners in order', async () => {
  const lane = await broker()
  const first = lane.acquire()
  await first.result
  const order: number[] = []
  const second = lane.acquire()
  void second.result.then(() => order.push(2))
  const third = lane.acquire()
  void third.result.then(() => order.push(3))
  // Longer than a command deadline: a live sequence must not be stolen by its waiters.
  await new Promise((resolve) => setTimeout(resolve, 5200))
  expect(order).toEqual([])
  expect(readFileSync(lane.log, 'utf8')).toBe('acquire\n')
  first.close()
  await second.result
  expect(order).toEqual([2])
  second.close()
  await third.result
  expect(order).toEqual([2, 3])
  third.close()
  await expect.poll(() => readFileSync(lane.log, 'utf8')).toBe('acquire\nacquire\nacquire\n')
}, 10000)
