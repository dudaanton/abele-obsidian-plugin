import { expect, it, vi } from 'vitest'
import { workspacePane } from '../../src/helpers/workspacePane'

function fixture(activeLeaf: object | null | undefined = null) {
  const current = {}
  const created = {}
  const rootSplit = {}
  return {
    current,
    created,
    workspace: {
      activeLeaf,
      rootSplit,
      getLeaf: vi.fn(() => current),
      createLeafInParent: vi.fn(() => created),
      createLeafBySplit: vi.fn(() => created),
    },
  }
}

it.each(['tab', true] as const)(
  'creates a requested %s in the root without reusing a leaf',
  (mode) => {
    const { workspace, created } = fixture()
    expect(workspacePane(workspace, mode)).toBe(created)
    expect(workspace.createLeafInParent).toHaveBeenCalledExactlyOnceWith(workspace.rootSplit, 0)
    expect(workspace.getLeaf).not.toHaveBeenCalled()
  }
)

it('creates an explicit split around a safely obtained anchor without an active leaf', () => {
  const { workspace, current, created } = fixture()
  expect(workspacePane(workspace, 'split', 'vertical')).toBe(created)
  expect(workspace.getLeaf).toHaveBeenCalledExactlyOnceWith(false)
  expect(workspace.createLeafBySplit).toHaveBeenCalledExactlyOnceWith(current, 'vertical')
})

it.each(['tab', 'split', 'window', true, false] as const)(
  'preserves %s with an active leaf',
  (mode) => {
    const { workspace, current } = fixture({})
    expect(workspacePane(workspace, mode)).toBe(current)
    expect(workspace.getLeaf).toHaveBeenCalledExactlyOnceWith(mode)
  }
)

it.each([false, 'window'] as const)('delegates %s even with no active leaf', (mode) => {
  const { workspace } = fixture()
  workspacePane(workspace, mode)
  expect(workspace.getLeaf).toHaveBeenCalledExactlyOnceWith(mode)
})
