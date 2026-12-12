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
