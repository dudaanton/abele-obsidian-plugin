import { expect, it, vi } from 'vitest'
import {
  createFixtureTab,
  hasFixtureLeaf,
  remountFixtureView,
  removeStaleLogTimerFixture,
} from '../e2e/helpers/phoneFixtureWorkspace'

it('removes only its own stale log timer fixture before starting a new probe', async () => {
  const stale = { path: 'Sample log timer probe' }
  const unrelated = { path: 'Sample unrelated notes' }
  const files = new Map([
    [stale.path, stale],
    [unrelated.path, unrelated],
  ])
  const vault = {
    getAbstractFileByPath: vi.fn((path: string) => files.get(path) ?? null),
    delete: vi.fn(async (file: typeof stale, force: boolean) => {
      await Promise.resolve()
      expect(force).toBe(true)
      files.delete(file.path)
    }),
  }
  await removeStaleLogTimerFixture(vault)
  expect(files.has(stale.path)).toBe(false)
  expect(files.get(unrelated.path)).toBe(unrelated)
  expect(vault.delete).toHaveBeenCalledExactlyOnceWith(stale, true)
  await removeStaleLogTimerFixture(vault)
  expect(vault.delete).toHaveBeenCalledTimes(1)
})

it('reconstructs an already mounted calendar under the probe clock before revealing it', async () => {
  const state = { type: 'sample-calendar', state: { selected: 'sample' } }
  const setViewState = vi.fn().mockResolvedValue(undefined)
  await remountFixtureView(
    { getLeavesOfType: () => [{ getViewState: () => state, setViewState }] },
    state.type
  )
  expect(setViewState.mock.calls).toEqual([[{ type: 'empty' }], [state]])
})

it.each(['tab', 'split', true] as const)(
  'opens a %s fixture with no active phone leaf without asking for a sibling of null',
  (mode) => {
    const leaf = {}
    const workspace = {
      activeLeaf: null,
      rootSplit: {},
      getLeaf: vi.fn(() => {
        throw Error('null parent')
      }),
      createLeafInParent: vi.fn(() => leaf),
    }
    expect(createFixtureTab(workspace, mode)).toBe(leaf)
    expect(workspace.createLeafInParent).toHaveBeenCalledWith(workspace.rootSplit, 0)
    expect(workspace.getLeaf).not.toHaveBeenCalled()
  }
)

it('preserves a requested split beside an existing leaf', () => {
  const workspace = {
    activeLeaf: {},
    rootSplit: {},
    getLeaf: vi.fn(() => ({})),
    createLeafInParent: vi.fn(),
  }
  createFixtureTab(workspace, 'split', 'vertical')
  expect(workspace.getLeaf).toHaveBeenCalledExactlyOnceWith('split', 'vertical')
  expect(workspace.createLeafInParent).not.toHaveBeenCalled()
})

it('keeps an existing active note and opens a separate fixture tab', () => {
  const leaf = {}
  const workspace = {
    activeLeaf: {},
    rootSplit: {},
    getLeaf: vi.fn(() => leaf),
    createLeafInParent: vi.fn(),
  }
  expect(createFixtureTab(workspace)).toBe(leaf)
  expect(workspace.getLeaf).toHaveBeenCalledWith('tab')
  expect(workspace.createLeafInParent).not.toHaveBeenCalled()
})

it('skips a fixture already detached during pane cleanup but surfaces live detach errors', () => {
  const parent = {}
  const gone = { parent: null as object | null }
  const live = { parent }
  const removed = { parent }
  const workspace = {
    iterateAllLeaves: (visit: (leaf: typeof gone) => void) => [gone, live].forEach(visit),
  }
  const serialized = new Function(
    'return (' + hasFixtureLeaf.toString() + ')'
  )() as typeof hasFixtureLeaf
  const error = new Error('live detach failed')
  const detach = vi.fn(() => {
    throw error
  })
  const cleanup = (leaf: typeof gone | null) => {
    if (serialized(workspace, leaf)) detach()
  }
  cleanup(gone)
  cleanup(removed)
  cleanup(null)
  expect(detach).not.toHaveBeenCalled()
  expect(() => cleanup(live)).toThrow(error)
})
