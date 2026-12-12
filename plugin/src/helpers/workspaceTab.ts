/** An empty workspace has no active tab whose sibling can host a new tab. */
export function workspaceTab<T>(workspace: {
  activeLeaf: unknown
  getLeaf(mode: 'tab' | false): T
}): T {
  return workspace.getLeaf(workspace.activeLeaf ? 'tab' : false)
}
