import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { workerData } from 'node:worker_threads'

const { ready, secret, ownerPid, config } = workerData
const state = new Int32Array(ready)
const leases = new Map()

function startLease() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      config.python,
      [config.helper, 'gesture-lease', config.batch, config.file, config.maxSeconds],
      { stdio: ['pipe', 'pipe', 'inherit'] }
    )
    child.stdin.on('error', () => {})
    const lines = createInterface({ input: child.stdout })
    let acquired = false
    let releasing = false
    let settled = false
    const stopAfterLeaseLoss = () => {
      if (acquired && !releasing) process.kill(ownerPid, 'SIGKILL')
    }
    const done = new Promise((finish) => {
      child.once('exit', (code, signal) => {
        stopAfterLeaseLoss()
        finish({ code, signal })
      })
    })
    child.once('error', (error) => {
      stopAfterLeaseLoss()
      if (!settled) {
        settled = true
        reject(error)
      }
    })
    lines.once('line', (line) => {
      if (settled) return
      try {
        const message = JSON.parse(line)
        if (message.status !== 'acquired') throw Error('gesture lease was not acquired')
        acquired = true
        if (child.exitCode !== null || child.signalCode !== null) stopAfterLeaseLoss()
        settled = true
        resolve(async () => {
          releasing = true
          child.stdin.end('release\n')
          const result = await done
          lines.close()
          if (result.code !== 0)
            throw Error(`gesture lease helper failed: ${result.signal ?? result.code}`)
        })
      } catch (error) {
        settled = true
        child.kill('SIGTERM')
        reject(error)
      }
    })
    done.then(() => {
      if (!settled) {
        settled = true
        reject(Error('gesture lease helper exited before admission'))
      }
    })
  })
}

const server = createServer(async (request, response) => {
  if (request.headers['x-abele-gesture-secret'] !== secret) {
    response.writeHead(403).end()
    return
  }
  try {
    if (request.url === '/acquire') {
      const release = await startLease()
      const id = randomUUID()
      leases.set(id, release)
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id }))
    } else if (request.url?.startsWith('/release/')) {
      const id = request.url.slice('/release/'.length)
      const release = leases.get(id)
      if (!release) throw Error('unknown gesture lease')
      leases.delete(id)
      await release()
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
