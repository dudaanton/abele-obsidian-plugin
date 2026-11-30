import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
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
    async acquire() {
      ref()
      try {
        child.stdin.write('acquire\n')
        await expectStatus('acquired')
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
      try {
        child.stdin.write('release\n')
        await expectStatus('released')
      } finally {
        if (!dead) unref()
      }
    },
  }
}

async function acquireLease() {
  let unlock
  const released = new Promise((resolve) => {
    unlock = resolve
  })
  const previous = turn
  turn = released
  await previous
  try {
    if (!session || session.dead) session = startSession()
    await session.acquire()
    const id = randomUUID()
    leases.set(id, { session, unlock })
    return id
  } catch (error) {
    unlock()
    throw error
  }
}

async function releaseLease(id) {
  const lease = leases.get(id)
  if (!lease) throw Error('unknown gesture lease')
  leases.delete(id)
  try {
    await lease.session.release()
  } finally {
    lease.unlock()
  }
}

const server = createServer(async (request, response) => {
  if (request.headers['x-abele-gesture-secret'] !== secret) {
    response.writeHead(403).end()
    return
  }
  try {
    if (request.url === '/acquire') {
      const id = await acquireLease()
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id }))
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
