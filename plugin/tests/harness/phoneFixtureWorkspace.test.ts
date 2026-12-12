import { expect, it, vi } from 'vitest'
import { createFixtureTab, remountFixtureView } from '../e2e/helpers/phoneFixtureWorkspace'

it('reconstructs an already mounted calendar under the probe clock before revealing it', async () => {
  const state = { type: 'sample-calendar', state: { selected: 'sample' } }
  const setViewState = vi.fn().mockResolvedValue(undefined)
  await remountFixtureView(
    { getLeavesOfType: () => [{ getViewState: () => state, setViewState }] },
    state.type
  )
  expect(setViewState.mock.calls).toEqual([[{ type: 'empty' }], [state]])
})

it('opens a fixture with no active phone leaf without asking for a sibling of null', () => {
  const leaf = {}
  const workspace = {
    activeLeaf: null,
    rootSplit: {},
    getLeaf: vi.fn(() => {
      throw Error('null parent')
    }),
    createLeafInParent: vi.fn(() => leaf),
  }
  expect(createFixtureTab(workspace)).toBe(leaf)
  expect(workspace.createLeafInParent).toHaveBeenCalledWith(workspace.rootSplit, 0)
  expect(workspace.getLeaf).not.toHaveBeenCalled()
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
