import { expect, it, vi } from 'vitest'
import { workspaceTab } from '../../src/helpers/workspaceTab'

it.each([null, {}])('opens a tab with active leaf %j', (activeLeaf) => {
  const leaf = {}
  const getLeaf = vi.fn((mode: 'tab' | false) => {
    if (!activeLeaf && mode === 'tab') throw Error('null parent')
    return leaf
  })
  expect(workspaceTab({ activeLeaf, getLeaf })).toBe(leaf)
  expect(getLeaf).toHaveBeenCalledExactlyOnceWith(activeLeaf ? 'tab' : false)
})

it.each(['tab', 'split', true] as const)('creates %s safely in an empty workspace', (mode) => {
  const getLeaf = vi.fn(() => ({}))
  workspaceTab({ activeLeaf: null, getLeaf }, mode)
  expect(getLeaf).toHaveBeenCalledExactlyOnceWith(false)
})

it('preserves the split direction when an active leaf exists', () => {
  const getLeaf = vi.fn(() => ({}))
  workspaceTab({ activeLeaf: {}, getLeaf }, 'split', 'vertical')
  expect(getLeaf).toHaveBeenCalledExactlyOnceWith('split', 'vertical')
})

it('preserves a window request without an active leaf', () => {
  const getLeaf = vi.fn(() => ({}))
  workspaceTab({ activeLeaf: null, getLeaf }, 'window')
  expect(getLeaf).toHaveBeenCalledExactlyOnceWith('window')
})

it('preserves an explicit current-leaf request', () => {
  const getLeaf = vi.fn(() => ({}))
  workspaceTab({ activeLeaf: {}, getLeaf }, false)
  expect(getLeaf).toHaveBeenCalledExactlyOnceWith(false)
})

it('delegates automatic tab placement when the active-leaf state is unspecified', () => {
  const getLeaf = vi.fn(() => ({}))
  workspaceTab({ activeLeaf: undefined, getLeaf })
  expect(getLeaf).toHaveBeenCalledExactlyOnceWith('tab')
})
