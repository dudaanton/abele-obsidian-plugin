/** Serialized into probes: no imports or module state may be used here. */
export async function remountFixtureView(
  workspace: {
    getLeavesOfType(type: string): Array<{
      getViewState(): { type: string }
      setViewState(state: { type: string }): Promise<unknown>
    }>
  },
  type: string
): Promise<void> {
  for (const leaf of workspace.getLeavesOfType(type)) {
    const state = leaf.getViewState()
    await leaf.setViewState({ type: 'empty' })
    await leaf.setViewState(state)
  }
}

export function createFixtureTab(workspace: {
  activeLeaf: unknown
  rootSplit: unknown
  getLeaf(mode: 'tab'): unknown
  createLeafInParent(parent: unknown, index: number): unknown
}): unknown {
  // An empty mobile workspace has no active leaf whose parent can host a new tab.
  return workspace.activeLeaf
    ? workspace.getLeaf('tab')
    : workspace.createLeafInParent(workspace.rootSplit, 0)
}
