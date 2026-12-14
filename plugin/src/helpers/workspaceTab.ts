/** An empty workspace has no active tab whose sibling can host a new tab. */
export function workspaceTab<T>(
  workspace: {
    activeLeaf: unknown
    getLeaf(mode: 'tab' | 'split' | 'window' | boolean, direction?: 'horizontal' | 'vertical'): T
  },
  mode: 'tab' | 'split' | 'window' | boolean = 'tab',
  direction?: 'horizontal' | 'vertical'
): T {
  const target = mode === 'window' || workspace.activeLeaf ? mode : false
  return direction ? workspace.getLeaf(target, direction) : workspace.getLeaf(target)
}
