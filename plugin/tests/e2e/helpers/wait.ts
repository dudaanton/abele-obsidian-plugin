/** A deliberate observation/gesture duration, not a readiness check. */
export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Poll a state and include the last observation in any timeout. Safe to serialize into a page. */
export async function waitFor<T>(
  observe: () => T | Promise<T>,
  ready: (state: T) => boolean,
  label: string,
  ms = 15_000,
  every = 50
): Promise<T> {
  const deadline = Date.now() + ms
  let last: T | undefined
  let error: unknown
  do {
    try {
      last = await observe()
      if (ready(last)) return last
    } catch (cause) {
      error = cause
    }
    const remaining = deadline - Date.now()
    if (remaining > 0) await wait(Math.min(every, remaining))
  } while (Date.now() < deadline)
  throw new Error(
    `Timed out waiting for ${label}; observed ${JSON.stringify(last)}; error ${String(error ?? 'none')}`
  )
}

/**
 * The condition poller from githubLive's prelude, shared by host code and eval scripts.
 * Returns the first truthy value, or null when the allowance expires. Callers must still
 * assert the result (or throw with their own diagnostic); expiry is never success.
 */
export async function until<T>(
  fn: () => T | Promise<T>,
  ms = 15_000,
  every = 100
): Promise<T | null> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
    } catch {
      // Mounting and indexing can temporarily make a predicate's target unavailable.
    }
    const remaining = deadline - Date.now()
    if (remaining > 0)
      await new Promise((resolve) => setTimeout(resolve, Math.min(every, remaining)))
  }
  return null
}

/** Explicit, eval-local bindings: no product test API or persistent window globals needed. */
export const WAIT_PRELUDE = `const wait = ${wait.toString()}; const until = ${until.toString()}; const waitFor = ${waitFor.toString()};`
