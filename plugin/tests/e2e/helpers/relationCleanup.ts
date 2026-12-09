export interface RelationCleanupState {
  activeLeaf?: string
  expectedActive?: string
  panesRestored: boolean
  tabsRestored: boolean
  drawersRestored: boolean
  keyboardRestored: boolean
  fixtureRemoved: boolean
}

/** Observe native workspace completion without repeating cleanup actions. */
export async function waitForRelationCleanup(
  snapshot: () => RelationCleanupState,
  timeout = 15_000
): Promise<RelationCleanupState> {
  const deadline = Date.now() + timeout
  let consecutive = 0
  let state: RelationCleanupState
  do {
    state = snapshot()
    const { activeLeaf, expectedActive, ...flags } = state
    consecutive =
      activeLeaf === expectedActive && Object.values(flags).every(Boolean) ? consecutive + 1 : 0
    if (consecutive === 2) return state
    await new Promise((resolve) => setTimeout(resolve, 50))
  } while (Date.now() < deadline)
  throw Error('relation fixture cleanup did not settle: ' + JSON.stringify(state))
}
