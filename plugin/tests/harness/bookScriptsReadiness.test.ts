import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WAIT_PRELUDE } from '../e2e/helpers/wait'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'

const source = readFileSync(resolve(__dirname, '../e2e/bookScripts.e2e.test.ts'), 'utf8')
const template = source.match(/const PRELUDE = `([\s\S]*?)`\n/)![1]
const prelude = new Function('WAIT_PRELUDE', 'createFixtureTab', `return \`${template}\``)(
  WAIT_PRELUDE,
  createFixtureTab
)

it('waits for pin publication instead of the eagerly mutated settings', async () => {
  vi.useFakeTimers()
  let published = false
  const pin = { getAttribute: () => (published ? 'setting' : '') }
  const pinSaved = new Function(`${prelude}; return pinSaved`)() as (pin: unknown) => Promise<void>
  const done = vi.fn()
  void pinSaved(pin).then(done)
  await vi.advanceTimersByTimeAsync(500)
  expect(done).not.toHaveBeenCalled()
  published = true
  await vi.advanceTimersByTimeAsync(200)
  expect(done).toHaveBeenCalledOnce()
})

it('reads the new script menu while a previous menu finishes closing', async () => {
  const oldMenu = {},
    newMenu = {}
  const oldRow = { closest: () => oldMenu }
  const newRow = { closest: () => newMenu }
  const document = {
    querySelectorAll: (selector: string) => (selector === '.menu' ? [oldMenu] : [oldRow, newRow]),
  }
  const moreItems = new Function('document', `${prelude}; return moreItems`)(document) as (
    bar: unknown
  ) => Promise<unknown>
  const rows = await moreItems({ querySelector: () => ({ click: vi.fn() }) })
  expect(rows).toEqual([newRow])
})

function opening() {
  const bounds = { width: 0, height: 0 }
  const doc = {
    body: { getBoundingClientRect: () => bounds },
    defaultView: { frameElement: { getBoundingClientRect: () => bounds } },
  }
  const leaf = {
    view: {
      model: { status: 'ready' },
      reading: {},
      engine: { renderer: { getContents: () => [{ doc }] } },
    },
    setViewState: async () => {},
  }
  const app = {
    workspace: {
      activeLeaf: {},
      getLeavesOfType: () => [],
      iterateRootLeaves: () => {},
      getLeaf: () => leaf,
    },
  }
  const open = new Function('app', `${prelude}; return open`)(app) as (
    path: string
  ) => Promise<unknown>
  return { bounds, open }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('waits for the script page to draw beyond the old opening sleep', async () => {
  vi.useFakeTimers()
  const { bounds, open } = opening()
  setTimeout(() => Object.assign(bounds, { width: 600, height: 800 }), 1400)
  const done = vi.fn()
  void open('sample.epub').then(done)
  await vi.advanceTimersByTimeAsync(1000)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(500)
  expect(done).toHaveBeenCalledOnce()
})

it('rejects a script page which never draws', async () => {
  vi.useFakeTimers()
  const result = opening()
    .open('sample.epub')
    .catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(20000)
  expect(await result).toBeInstanceOf(Error)
  expect(((await result) as Error).message).toMatch(/script.*page/i)
})

it('waits for the PDF selection controls after the model has accepted the selection', async () => {
  vi.useFakeTimers()
  let bar: unknown = null
  const view = {
    model: { selection: { text: 'Sample' }, selecting: false },
    contentEl: { querySelector: () => bar },
  }
  const selectedBar = new Function(`${prelude}; return selectedBar`)() as (
    view: unknown
  ) => Promise<unknown>
  const done = vi.fn()
  void selectedBar(view).then(done)
  await vi.advanceTimersByTimeAsync(200)
  expect(done).not.toHaveBeenCalled()
  bar = { getBoundingClientRect: () => ({ height: 32 }) }
  await vi.advanceTimersByTimeAsync(200)
  expect(done).toHaveBeenCalledWith(bar)
})
