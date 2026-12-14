/** Honour an explicit pane request, including in an empty mobile workspace. */
export function workspacePane<T, Parent>(
  workspace: {
    activeLeaf: unknown
    rootSplit: Parent
    getLeaf(mode: 'tab' | 'split' | 'window' | boolean, direction?: 'horizontal' | 'vertical'): T
    createLeafInParent(parent: Parent, index: number): T
    createLeafBySplit(leaf: T, direction?: 'horizontal' | 'vertical'): T
  },
  mode: 'tab' | 'split' | 'window' | boolean = false,
  direction?: 'horizontal' | 'vertical'
) {
  // Only a known absent active leaf needs the root path. Otherwise let the host
  // interpret the requested pane, including current-leaf and window requests.
  if (workspace.activeLeaf === null && mode && mode !== 'window') {
    if (mode === 'split') {
      const anchor = workspace.getLeaf(false)
      return workspace.createLeafBySplit(anchor, direction)
    }
    return workspace.createLeafInParent(workspace.rootSplit, 0)
  }
  return direction ? workspace.getLeaf(mode, direction) : workspace.getLeaf(mode)
}
