import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WAIT_PRELUDE } from '../e2e/helpers/wait'
import { BookPlaces } from '@/reader/positions'
import { PlaceFollow } from '@/reader/placeFollow'

// Execute the actual eval-local setup without loading an e2e suite or driving Obsidian.
const source = readFileSync(resolve(__dirname, '../e2e/bookPlaces.e2e.test.ts'), 'utf8')
const template = source.match(/const PRELUDE = `([\s\S]*?)`\n/)![1]
const prelude = new Function('createFixtureTab', 'WAIT_PRELUDE', `return \`${template}\``)(
  createFixtureTab,
  WAIT_PRELUDE
)
const ready = new Function('window', `${prelude}; return ready`)({
  __abeleTest: { AbeleConfig: { getInstance: () => ({ reader: {} }) } },
}) as (leaf: ReturnType<typeof fixture>) => Promise<unknown>

function fixture() {
  return {
    loadIfDeferred: vi.fn().mockResolvedValue(undefined),
    view: {
      model: { status: 'ready', chapter: 'Sample chapter' },
      engine: {
        lastLocation: { cfi: 'sample-place' },
        renderer: { getContents: () => [{ doc: { readyState: 'complete' } }] },
      },
    },
  }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('book places setup readiness', () => {
  it('delivers the next remote place even when the external file watcher has not fired', async () => {
    vi.useFakeTimers()
    const key = 'id:sample'
    let disk = JSON.stringify({
      [key]: { cfi: 'first', at: 1, fraction: 0, path: 'sample.epub' },
    })
    const store = new BookPlaces({
      read: async (copy) => (copy === 'main' ? disk : null),
      write: async () => {},
    })
    await store.get(key)
    let current = 'first'
    const follow = new PlaceFollow(
      store,
      key,
      () => current,
      async (cfi) => {
        current = cfi
        follow.turned(cfi)
      }
    )
    const file = { path: 'places.json' }
    const app = {
      vault: {
        getAbstractFileByPath: () => file,
        modify: async (_file: unknown, data: string) => {
          disk = data
          // The vault emits modify; an external write waits for the host watcher instead.
          void store.refresh()
        },
      },
    }
    const body = source.match(/const arrive = async \(cfi\) => \{([\s\S]*?)\n {6}\}/)![1]
    const arrive = new Function(
      'saved',
      'key',
      'full',
      'require',
      'app',
      'placesFile',
      'book',
      `return async (cfi) => {${body}}`
    )(
      async () => JSON.parse(disk),
      key,
      'places.json',
      () => ({
        writeFileSync: (_path: string, data: string) => {
          disk = data
        },
      }),
      app,
      'places.json',
      { follow: { store } }
    ) as (cfi: string) => Promise<void>
    try {
      await arrive('second')
      await vi.advanceTimersByTimeAsync(0)
      expect(JSON.parse(disk)[key].cfi).toBe('second')
      expect((await store.get(key))?.cfi).toBe('second')
      expect(current).toBe('second')
    } finally {
      follow.stop()
    }
  })

  it('returns an already located reader without a fixed settling sleep', async () => {
    vi.useFakeTimers()
    const leaf = fixture()
    const done = vi.fn()
    void ready(leaf).then(done)
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toHaveBeenCalledWith(leaf.view)
    expect(leaf.loadIfDeferred).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not return before a delayed initial location exists', async () => {
    vi.useFakeTimers()
    const leaf = fixture()
    leaf.view.engine.lastLocation.cfi = ''
    const done = vi.fn()
    void ready(leaf).then(done)
    await vi.advanceTimersByTimeAsync(900)
    expect(done).not.toHaveBeenCalled()
    leaf.view.engine.lastLocation.cfi = 'sample-place'
    await vi.advanceTimersByTimeAsync(100)
    expect(done).toHaveBeenCalledWith(leaf.view)
  })

  it('rejects a reader which never becomes ready instead of using it after expiry', async () => {
    vi.useFakeTimers()
    const leaf = fixture()
    leaf.view.model.status = 'loading'
    const result = ready(leaf).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(16000)
    expect(await result).toBeInstanceOf(Error)
    expect(((await result) as Error).message).toMatch(/reader.*ready/i)
  })
})
