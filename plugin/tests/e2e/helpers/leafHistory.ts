interface HistoryLeaf {
  working?: boolean
  history: {
    backHistory: unknown[]
    forwardHistory: unknown[]
    back(): unknown
    forward(): unknown
  }
}

/**
 * Take one native history step once the leaf can. Obsidian ignores `back()` and `forward()`
 * without a word while the leaf is still working, although the view already shows its new
 * state, and the step it would return to is recorded only when that work ends.
 * Serializable: injected into eval scripts through `LEAF_HISTORY`.
 */
export async function stepLeafHistory(
  leaf: HistoryLeaf,
  direction: 'back' | 'forward',
  ms = 15_000
): Promise<void> {
  const steps = () =>
    direction === 'back' ? leaf.history.backHistory : leaf.history.forwardHistory
  const deadline = Date.now() + ms
  while (leaf.working || !steps().length) {
    if (Date.now() >= deadline)
      throw new Error(
        `The leaf could not go ${direction}: working=${!!leaf.working}, steps=${steps().length}`
      )
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  await leaf.history[direction]()
}

export const LEAF_HISTORY = `const stepLeafHistory = ${stepLeafHistory.toString()};`
