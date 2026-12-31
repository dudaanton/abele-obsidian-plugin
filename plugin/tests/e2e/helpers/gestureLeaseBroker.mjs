import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { appendFile, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { workerData } from 'node:worker_threads'
import { MAX_ADMISSION_MS, schedulerAdmission } from './inputAdmissionBudget.mjs'

const { ready, secret, ownerPid, config } = workerData
const state = new Int32Array(ready)
const leases = new Map()
const pendingAdmissions = new Map()
let session
let turn = Promise.resolve()

function record(event, id) {
  try {
    appendFile(
      join(config.batch, 'gesture-events.jsonl'),
      JSON.stringify({ at: Date.now(), source: 'broker', event, id, ownerPid, file: config.file }) +
        '\n',
      () => {}
    )
  } catch {
    // The lease protocol owns its verdict independently of diagnostic writes.
  }
}

function startSession() {
  const child = spawn(
    config.python,
    [config.helper, 'gesture-lease-session', config.batch, config.file, config.maxSeconds],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const lines = createInterface({ input: child.stdout })
  const exited = new Promise((resolve) => child.once('close', resolve))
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
    pid: child.pid,
    exited,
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

async function acquireLease(signal, response, waiting) {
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
    waiting(current.pid)
    const cancel = () => current.cancel(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await current.acquire()
      signal.throwIfAborted()
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    const id = randomUUID()
    leases.set(id, { session, unlock, response, watches: new Set(), acquiredAt: Date.now() })
    record('admitted', id)
    return id
  } catch (error) {
    if (session?.dead) await session.exited
    unlock()
    throw error
  }
}

async function releaseLease(id, ownerGone = false) {
  const lease = leases.get(id)
  if (!lease) return
  if (ownerGone) {
    lease.ownerGone = true
    if (!lease.session.dead) lease.session.cancel()
  }
  if (!lease.releasing)
    lease.releasing = (async () => {
      try {
        if (!lease.session.dead) await lease.session.release()
      } catch (error) {
        if (!lease.ownerGone) throw error
      } finally {
        // A cancelled helper may still hold the kernel lock until it exits.
        if (lease.session.dead) await lease.session.exited
        record('released', id)
        leases.delete(id)
        lease.response?.end()
        for (const watch of lease.watches) watch.end()
        lease.unlock()
      }
    })()
  await lease.releasing
}

async function handle(request, response) {
  const nonce = request.headers['x-abele-gesture-nonce']
  const presented = request.headers['x-abele-gesture-proof']
  const streamed = request.headers['x-abele-gesture-stream'] === '1'
  const proof = (role) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([role, nonce, request.socket.localPort, request.url, streamed]))
      .digest('hex')
  if (
    typeof nonce !== 'string' ||
    !/^[a-f0-9]{48}$/.test(nonce) ||
    typeof presented !== 'string' ||
    !/^[a-f0-9]{64}$/.test(presented) ||
    !timingSafeEqual(Buffer.from(presented), Buffer.from(proof('request')))
  ) {
    response.writeHead(403).end()
    return
  }
  response.setHeader('x-abele-gesture-proof', proof('response'))
  try {
    if (request.url === '/acquire') {
      const controller = new AbortController()
      const queuedAt = performance.now()
      let helperPid
      let budgetMs
      let position
      let budgetStarted = queuedAt
      let id
      const admissionId = randomUUID()
      pendingAdmissions.set(admissionId, { file: config.file, pid: ownerPid })
      const status = () => {
        let owner = [...leases.entries()].map(([id, lease]) => ({
          id,
          pid: ownerPid,
          file: config.file,
          heldMs: Date.now() - lease.acquiredAt,
          phase: lease.releasing ? 'releasing' : 'held',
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
        const schedule = schedulerAdmission(
          process.env.ABELE_GESTURE_LEASE_ROOT,
          helperPid,
          Number(config.maxSeconds) * 1000
        )
        if (schedule.position !== undefined && schedule.position !== position) {
          // Freeze the prediction at our FIFO position. Later arrivals cannot extend it.
          // Acquiring machine then native is at most two separately bounded stages.
          position = schedule.position
          budgetMs = schedule.budgetMs
          budgetStarted = performance.now()
        }
        return {
          owner: schedule.owner ?? owner ?? 'none',
          localOwner: [...leases.values()].some((lease) => lease.releasing)
            ? 'releasing'
            : undefined,
          queue: schedule.queue,
          localQueue: [...pendingAdmissions.entries()].map(([id, owner]) => ({ id, ...owner })),
          queueAgeMs: Math.max(0, performance.now() - queuedAt),
          budgetMs: budgetMs ?? MAX_ADMISSION_MS,
        }
      }
      let timer
      const report = () => {
        const current = status()
        const now = performance.now()
        const elapsed = now - queuedAt
        if (
          elapsed >= MAX_ADMISSION_MS ||
          (budgetMs !== undefined && now - budgetStarted >= budgetMs)
        ) {
          controller.abort(
            Error(
              `input queue busy after ${Math.round(elapsed)} ms; native action not sent (infrastructure admission); current owner: ${JSON.stringify(current)}`
            )
          )
          return
        }
        if (streamed) response.write(JSON.stringify({ queued: current }) + '\n')
      }
      if (streamed) {
        response.writeHead(200, { 'content-type': 'application/x-ndjson' })
        response.once('close', () => {
          clearInterval(timer)
          controller.abort(Error('native input owner connection closed'))
          if (id)
            void releaseLease(id, true).catch((error) =>
              console.error('native input release:', error)
            )
        })
      }
      report()
      timer = setInterval(report, 250)
      try {
        id = await acquireLease(controller.signal, streamed ? response : undefined, (pid) => {
          helperPid = pid
          // Fake/standalone helpers have no shared scheduler to inspect.
          if (!process.env.ABELE_GESTURE_LEASE_ROOT) {
            budgetMs = 30_000
            budgetStarted = performance.now()
          }
        })
        if (controller.signal.aborted) await releaseLease(id, true)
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
        pendingAdmissions.delete(admissionId)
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
        void releaseLease(id, true).catch((error) =>
          console.error('native input renderer release:', error)
        )
      })
    } else if (request.url?.startsWith('/retire/')) {
      // The renderer only needs receipt. Keep the FIFO fenced while release
      // finishes in this worker, even if the input target closes meanwhile.
      const releasing = releaseLease(request.url.slice('/retire/'.length))
      response.writeHead(200).end('accepted')
      await releasing.catch((error) => console.error('native input release:', error))
    } else if (request.url?.startsWith('/release/')) {
      await releaseLease(request.url.slice('/release/'.length))
      response.writeHead(200).end('ok')
    } else response.writeHead(404).end()
  } catch (error) {
    response.writeHead(500).end(String(error?.message ?? error))
  }
}

function listen() {
  const server = createServer(handle)
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

// Both listeners share one admission queue and one lease table. Keep both bound
// for the worker lifetime, including while a scheduler child is being replaced.
try {
  const [port, backup] = await Promise.all([listen(), listen()])
  Atomics.store(state, 1, port)
  Atomics.store(state, 2, backup)
  Atomics.store(state, 0, 1)
} catch {
  Atomics.store(state, 0, -1)
}
Atomics.notify(state, 0)
