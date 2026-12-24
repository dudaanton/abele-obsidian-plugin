import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Worker } from 'node:worker_threads'
import { request } from 'node:http'
import { pathToFileURL } from 'node:url'
import { schedulerAdmission } from '../e2e/helpers/inputAdmissionBudget.mjs'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))
function fixture() {
  const root = mkdtempSync(join(process.cwd(), 'node_modules/admission-'))
  roots.push(root)
  for (const name of ['native', 'machine'])
    mkdirSync(join(root, 'queue', name), { recursive: true })
  const ticket = (number: number, pid: number, scope = 'gesture', name = 'native') => {
    writeFileSync(
      join(root, 'queue', name, String(number).padStart(20, '0') + '.json'),
      JSON.stringify({ owner: { pid, files: ['sample.test.ts'], scope }, mode: 2 })
    )
  }
  return { root, ticket }
}

it('budgets FIFO work ahead and the current owner, excluding later arrivals', () => {
  const { root, ticket } = fixture()
  writeFileSync(join(root, 'native.json'), JSON.stringify({ pid: 10, scope: 'gesture' }))
  for (let n = 1; n <= 7; n++) ticket(n, 100 + n)
  ticket(8, 200)
  const budget = schedulerAdmission(root, 200, 15_000)
  expect(budget.budgetMs).toBe(150_000)
  expect(budget.queue).toHaveLength(7)
  ticket(9, 300, 'whole-file')
  expect(schedulerAdmission(root, 200, 15_000).budgetMs).toBe(budget.budgetMs)
})

it('reserves a bounded legacy turn when a whole-file holder has no declared gesture bound', () => {
  const { root, ticket } = fixture()
  writeFileSync(join(root, 'native.json'), JSON.stringify({ pid: 10 }))
  ticket(1, 200)
  expect(schedulerAdmission(root, 200, 15_000).budgetMs).toBe(630_000)
})

it('includes exclusive machine waiters and caps the total instead of extending indefinitely', () => {
  const { root, ticket } = fixture()
  for (let n = 1; n <= 10; n++) ticket(n, n, 'whole-file', 'machine')
  ticket(11, 200, 'gesture', 'machine')
  expect(schedulerAdmission(root, 200, 15_000).budgetMs).toBe(1_800_000)
})

it('waits for the helper to join the scheduler before fixing its budget', () => {
  const { root } = fixture()
  expect(schedulerAdmission(root, 200, 15_000).budgetMs).toBeUndefined()
})

it('expires the broker prediction on its monotonic clock and names the owner and FIFO', async () => {
  const { root } = fixture()
  const helper = join(root, 'helper.cjs')
  writeFileSync(
    helper,
    `
    const fs = require('node:fs')
    const root = ${JSON.stringify(root)}
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      if (line !== 'acquire') return
      fs.writeFileSync(root + '/native.json', JSON.stringify({pid:999, scope:'gesture', files:['sample-owner.test.ts'], max_seconds:1}))
      fs.writeFileSync(root + '/queue/native/00000000000000000001.json', JSON.stringify({owner:{pid:process.pid, scope:'gesture'},mode:2}))
    })
  `
  )
  const ready = new SharedArrayBuffer(12)
  const clock = new SharedArrayBuffer(4)
  const state = new Int32Array(ready)
  const worker = new Worker(
    `
    const {workerData} = require('node:worker_threads')
    Object.defineProperty(performance, 'now', {value:() => Atomics.load(new Int32Array(workerData.clock), 0)})
      import(${JSON.stringify(pathToFileURL(join(process.cwd(), 'tests/e2e/helpers/gestureLeaseBroker.mjs')).href)})
  `,
    {
      eval: true,
      env: { ...process.env, ABELE_GESTURE_LEASE_ROOT: root },
      workerData: {
        ready,
        clock,
        secret: 'sample',
        ownerPid: process.pid,
        config: {
          python: process.execPath,
          helper,
          batch: root,
          file: 'sample.test.ts',
          maxSeconds: '15',
        },
      },
    }
  )
  let connection: ReturnType<typeof request> | undefined
  try {
    await expect.poll(() => Atomics.load(state, 0), { timeout: 5000 }).toBe(1)
    const port = Atomics.load(state, 1)
    const nonce = randomBytes(24).toString('hex')
    const proof = createHmac('sha256', 'sample')
      .update(JSON.stringify(['request', nonce, port, '/acquire', true]))
      .digest('hex')
    let budget: number | undefined
    const outcome = new Promise<string>((resolve, reject) => {
      connection = request(
        {
          host: '127.0.0.1',
          port,
          path: '/acquire',
          method: 'POST',
          headers: {
            'x-abele-gesture-nonce': nonce,
            'x-abele-gesture-proof': proof,
            'x-abele-gesture-stream': '1',
          },
        },
        (response) => {
          let body = ''
          response.on('data', (chunk) => {
            body += chunk
            let newline
            while ((newline = body.indexOf('\n')) >= 0) {
              const message = JSON.parse(body.slice(0, newline))
              body = body.slice(newline + 1)
              if (message.queued) budget = message.queued.budgetMs
              if (message.error) resolve(message.error)
            }
          })
          response.on('error', reject)
        }
      )
      connection.on('error', reject)
      connection.end()
    })
    await expect.poll(() => budget, { timeout: 5000 }).toBe(31_000)
    Atomics.store(new Int32Array(clock), 0, 31_001)
    const error = await outcome
    expect(error).toContain('input queue busy after 31001 ms')
    expect(error).toContain('sample-owner.test.ts')
    expect(error).toContain('"queue":[')
    expect(error).toContain('native action not sent')
  } finally {
    connection?.destroy()
    await worker.terminate()
  }
}, 15_000)
