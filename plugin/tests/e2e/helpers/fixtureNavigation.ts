/** Serialized into the page alongside the action that opens a tab. */
export async function settleFixtureNavigation(
  prototype: { setViewState(...args: unknown[]): Promise<unknown> },
  action: () => void | Promise<void>
): Promise<void> {
  const original = prototype.setViewState
  const pending: Promise<void>[] = []
  const failures: unknown[] = []
  const tracked: typeof original = function (...args) {
    const navigation = original.apply(this, args)
    pending.push(
      navigation.then(
        () => {},
        (error: unknown) => {
          failures.push(error)
        }
      )
    )
    return navigation
  }
  prototype.setViewState = tracked
  try {
    try {
      await action()
    } catch (error) {
      failures.push(error)
    }
    // A view mounts its DOM before asynchronous setState has finished. Drain the
    // actual navigation, including nested transitions, before the next UI action.
    while (pending.length) await Promise.all(pending.splice(0))
    if (failures.length) throw failures[0]
  } finally {
    if (prototype.setViewState === tracked) prototype.setViewState = original
  }
}
