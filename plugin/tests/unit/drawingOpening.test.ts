import { expect, it, vi } from 'vitest'
import { openDrawing } from '@/drawing/files'

it.each(['tab', 'split'] as const)(
  'honours an explicit drawing %s even if the drawing is open',
  async (where) => {
    const file = { path: 'Sample.svg' }
    const existing = { view: { file }, setViewState: vi.fn() }
    const created = { setViewState: vi.fn() }
    const rootSplit = {}
    const workspace = {
      activeLeaf: null,
      rootSplit,
      getLeavesOfType: () => [existing],
      getLeaf: vi.fn(() => existing),
      createLeafInParent: vi.fn(() => created),
      createLeafBySplit: vi.fn(() => created),
      revealLeaf: vi.fn(),
    }
    await openDrawing({ workspace } as never, file as never, {}, where)
    expect(existing.setViewState).not.toHaveBeenCalled()
    expect(created.setViewState).toHaveBeenCalledWith({
      type: 'abele-drawing',
      state: { file: file.path },
      active: true,
    })
    expect(workspace.revealLeaf).toHaveBeenCalledWith(created)
    if (where === 'tab') {
      expect(workspace.createLeafInParent).toHaveBeenCalledExactlyOnceWith(rootSplit, 0)
    } else {
      expect(workspace.createLeafBySplit).toHaveBeenCalledExactlyOnceWith(existing, undefined)
    }
  }
)

it('reuses an open drawing when no pane was requested', async () => {
  const file = { path: 'Sample.svg' }
  const existing = { view: { file }, setViewState: vi.fn() }
  const workspace = {
    getLeavesOfType: () => [existing],
    getLeaf: vi.fn(),
    revealLeaf: vi.fn(),
  }
  await openDrawing({ workspace } as never, file as never)
  expect(workspace.getLeaf).not.toHaveBeenCalled()
  expect(workspace.revealLeaf).toHaveBeenCalledWith(existing)
})
