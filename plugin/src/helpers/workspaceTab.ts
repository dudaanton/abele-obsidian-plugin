/**
 * Automatic placement may use the current leaf when no active tab can host a sibling.
 * For an explicit tab/split request, use workspacePane so the requested pane is created.
 */
export function workspaceTab<T>(
  workspace: {
    activeLeaf: unknown
    getLeaf(mode: 'tab' | 'split' | 'window' | boolean, direction?: 'horizontal' | 'vertical'): T
  },
  mode: 'tab' | 'split' | 'window' | boolean = 'tab',
  direction?: 'horizontal' | 'vertical'
): T {
  const target = mode === 'window' || workspace.activeLeaf !== null ? mode : false
  return direction ? workspace.getLeaf(target, direction) : workspace.getLeaf(target)
}
