import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { workerData } from 'node:worker_threads'

const { ready, secret, ownerPid, config } = workerData
const state = new Int32Array(ready)
const leases = new Map()
let session
let turn = Promise.resolve()

function startSession() {
  const child = spawn(
    config.python,
    [config.helper, 'gesture-lease-session', config.batch, config.file, config.maxSeconds],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const lines = createInterface({ input: child.stdout })
  const messages = []
  let pending
  let dead = false
  let active = false
  let cancelled = false
  const lost = (reason) => {
    if (dead) return
    dead = true
    if (active) process.kill(ownerPid, 'SIGKILL')
    if (pending) {
      pending.reject(reason)
      pending = undefined
    }
    lines.close()
  }
  child.stdin.on('error', lost)
  child.once('error', lost)
  child.once('exit', (code, signal) =>
    lost(Error(`gesture lease helper exited: ${signal ?? code}`))
  )
  lines.on('line', (line) => {
    try {
      const message = JSON.parse(line)
      if (pending) {
        pending.resolve(message)
        pending = undefined
      } else messages.push(message)
    } catch (error) {
      lost(error)
      child.kill('SIGKILL')
    }
  })
  const ref = () => {
    child.ref()
    child.stdin.ref()
    child.stdout.ref()
  }
  const unref = () => {
    child.unref()
    child.stdin.unref()
    child.stdout.unref()
  }
  unref()
  process.once('exit', () => {
    if (!dead) child.kill('SIGKILL')
  })
  const expectStatus = async (status) => {
    if (dead) throw Error('gesture lease helper is unavailable')
    const message = messages.length
      ? messages.shift()
      : await new Promise((resolve, reject) => {
          pending = { resolve, reject }
        })
    if (message.status !== status) {
      const error = Error(`expected gesture lease ${status}`)
      lost(error)
      child.kill('SIGKILL')
      throw error
    }
    return message
  }
  return {
    get dead() {
      return dead
    },
    cancel(reason = Error('native input owner disconnected')) {
      cancelled = true
      active = false
      lost(reason)
      child.kill('SIGKILL')
    },
    async acquire() {
      ref()
      try {
        child.stdin.write('acquire\n')
        await expectStatus('acquired')
        if (cancelled) throw Error('native input owner disconnected')
        active = true
        if (dead || child.exitCode !== null || child.signalCode !== null)
          process.kill(ownerPid, 'SIGKILL')
      } catch (error) {
        if (!dead) unref()
        throw error
      }
    },
    async release() {
      active = false
      const timer = setTimeout(() => {
        this.cancel(Error('native input helper release timed out after 5000 ms'))
      }, 5000)
      try {
        child.stdin.write('release\n')
        await expectStatus('released')
      } finally {
        clearTimeout(timer)
        if (!dead) unref()
      }
    },
  }
}

async function acquireLease(signal, response) {
  let unlock
  const released = new Promise((resolve) => {
    unlock = resolve
  })
  const previous = turn
  turn = released
  await previous
  try {
    signal.throwIfAborted()
    if (!session || session.dead) session = startSession()
    const current = session
    const cancel = () => current.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await current.acquire()
      signal.throwIfAborted()
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    const id = randomUUID()
    leases.set(id, { session, unlock, response, watches: new Set(), acquiredAt: Date.now() })
    return id
  } catch (error) {
    unlock()
    throw error
  }
}

async function releaseLease(id) {
  const lease = leases.get(id)
  if (!lease) return
  if (!lease.releasing)
    lease.releasing = (async () => {
      try {
        await lease.session.release()
      } finally {
        leases.delete(id)
        lease.response?.end()
        for (const watch of lease.watches) watch.end()
        lease.unlock()
      }
    })()
  await lease.releasing
}

const server = createServer(async (request, response) => {
  if (request.headers['x-abele-gesture-secret'] !== secret) {
    response.writeHead(403).end()
    return
  }
  try {
    if (request.url === '/acquire') {
      const streamed = request.headers['x-abele-gesture-stream'] === '1'
      const controller = new AbortController()
      const queuedAt = Date.now()
      let id
      const status = () => {
        let owner = [...leases.entries()].map(([id, lease]) => ({
          id,
          pid: ownerPid,
          file: config.file,
          heldMs: Date.now() - lease.acquiredAt,
        }))[0]
        // The helper owns the machine-wide kernel lock, including other test workers.
        try {
          if (process.env.ABELE_GESTURE_LEASE_ROOT)
            owner = JSON.parse(
              readFileSync(join(process.env.ABELE_GESTURE_LEASE_ROOT, 'native.json'), 'utf8')
            )
        } catch {
          /* The previous owner may already have released. */
        }
        return { owner: owner ?? 'none', queueAgeMs: Date.now() - queuedAt }
      }
      let timer
      if (streamed) {
        response.writeHead(200, { 'content-type': 'application/x-ndjson' })
        const report = () => response.write(JSON.stringify({ queued: status() }) + '\n')
        report()
        timer = setInterval(report, 250)
        response.once('close', () => {
          clearInterval(timer)
          controller.abort(Error('native input owner connection closed'))
          if (id)
            void releaseLease(id).catch((error) => console.error('native input release:', error))
        })
      }
      try {
        id = await acquireLease(controller.signal, streamed ? response : undefined)
        if (controller.signal.aborted) await releaseLease(id)
        else if (streamed) response.write(JSON.stringify({ id }) + '\n')
        else
          response
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ id }))
      } catch (error) {
        if (streamed)
          response.end(
            JSON.stringify({ error: String(error?.message ?? error), ...status() }) + '\n'
          )
        else throw error
      } finally {
        clearInterval(timer)
      }
    } else if (request.url?.startsWith('/watch/')) {
      const id = request.url.slice('/watch/'.length)
      const lease = leases.get(id)
      if (!lease) throw Error('native input inherited owner is no longer active')
      lease.watches.add(response)
      response.writeHead(200, { 'content-type': 'application/x-ndjson' })
      response.write(JSON.stringify({ id }) + '\n')
      response.once('close', () => {
        lease.watches.delete(response)
        void releaseLease(id).catch((error) =>
          console.error('native input renderer release:', error)
        )
      })
    } else if (request.url?.startsWith('/release/')) {
      await releaseLease(request.url.slice('/release/'.length))
      response.writeHead(200).end('ok')
    } else response.writeHead(404).end()
  } catch (error) {
    response.writeHead(500).end(String(error?.message ?? error))
  }
})
server.listen(0, '127.0.0.1', () => {
  Atomics.store(state, 1, server.address().port)
  Atomics.store(state, 0, 1)
  Atomics.notify(state, 0)
})
server.on('error', () => {
  Atomics.store(state, 0, -1)
  Atomics.notify(state, 0)
})
