/** Serialized into probes: no imports or module state may be used here. */
export async function removeStaleLogTimerFixture<File>(vault: {
  getAbstractFileByPath(path: string): File | null
  delete(file: File, force: boolean): Promise<unknown>
}): Promise<void> {
  const stale = vault.getAbstractFileByPath('Sample log timer probe')
  // This exact folder belongs only to the probe; a crashed run may leave it behind.
  if (stale) await vault.delete(stale, true)
}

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

export function createFixtureTab(
  workspace: {
    activeLeaf: unknown
    rootSplit: unknown
    getLeaf(
      mode: 'tab' | 'split' | 'window' | boolean,
      direction?: 'horizontal' | 'vertical'
    ): unknown
    createLeafInParent(parent: unknown, index: number): unknown
  },
  mode: 'tab' | 'split' | 'window' | boolean = 'tab',
  direction?: 'horizontal' | 'vertical'
): unknown {
  // An empty mobile workspace has no active leaf whose parent can host a new tab.
  return mode === 'window' || workspace.activeLeaf
    ? direction
      ? workspace.getLeaf(mode, direction)
      : workspace.getLeaf(mode)
    : workspace.createLeafInParent(workspace.rootSplit, 0)
}

export function hasFixtureLeaf<Leaf extends { parent: unknown }>(
  workspace: { iterateAllLeaves(visit: (leaf: Leaf) => void): void },
  leaf: Leaf | null | undefined
): leaf is Leaf {
  if (!leaf?.parent) return false
  let attached = false
  workspace.iterateAllLeaves((current) => {
    if (current === leaf) attached = true
  })
  return attached
}
