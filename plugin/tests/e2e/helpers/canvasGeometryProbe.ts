import { AsyncLocalStorage } from 'node:async_hooks'

/** Serialized into the renderer; one transport call owns the entire read-only wait. */
export async function waitForGeometry<T>(
  observe: () => T | Promise<T>,
  snapshot: () => unknown,
  label: string,
  timeout = 15_000,
  every = 50,
  pointOf?: (value: T) => number[]
): Promise<boolean | number[]> {
  let stopped = false
  let last: boolean | undefined
  let error: unknown
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      (async () => {
        while (!stopped) {
          try {
            const value = await observe()
            last = Boolean(value)
            if (last) {
              // Readiness can be a live editor or DOM node. Only a boolean crosses the
              // transport, unless a caller explicitly projects a plain coordinate snapshot.
              if (!pointOf) return true
              const point = pointOf(value)
              if (
                point.length !== 2 ||
                !point.every((n) => typeof n === 'number' && Number.isFinite(n))
              )
                throw Error('Geometry point must contain two finite numbers')
              return [point[0], point[1]]
            }
          } catch (cause) {
            error = String(cause)
          }
          if (!stopped) await new Promise((resolve) => setTimeout(resolve, every))
        }
        throw Error('Geometry observation stopped')
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                `Canvas geometry deadline: ${label}; observed ${JSON.stringify(snapshot())}; last ${JSON.stringify(last)}; error ${String(error ?? 'none')}`
              )
            ),
          timeout
        )
      }),
    ])
  } finally {
    stopped = true
    clearTimeout(timer)
  }
}

/** A timed-out lease must never acquire later and start sending the abandoned gesture. */
export function geometrySteps(snapshot: () => unknown, log = console.info) {
  type Scope = { label: string; expires: number; expired: boolean; parent?: Scope }
  const scopes = new AsyncLocalStorage<Scope>()
  let latest = 'not started'
  const assertActive = () => {
    for (let scope = scopes.getStore(); scope; scope = scope.parent)
      if (scope.expired || Date.now() >= scope.expires)
        throw Error(
          `Canvas geometry deadline: ${scope.label}; observed ${JSON.stringify(snapshot())}`
        )
  }
  return {
    assertActive,
    label: () => scopes.getStore()?.label ?? 'geometry query',
    budget: () =>
      Math.max(
        1,
        Math.min(18_000, (scopes.getStore()?.expires ?? Date.now() + 18_000) - Date.now())
      ),
    async within<T>(label: string, action: () => T | Promise<T>, timeout = 20_000): Promise<T> {
      assertActive()
      const parent = scopes.getStore()
      const scope = {
        label,
        parent,
        expired: false,
        expires: Math.min(Date.now() + timeout, parent?.expires ?? Infinity),
      }
      const start = Date.now()
      latest = label
      let timer: ReturnType<typeof setTimeout> | undefined
      log('Canvas geometry phase start', label)
      try {
        return await scopes.run(scope, () =>
          Promise.race([
            Promise.resolve().then(action),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => {
                  scope.expired = true
                  reject(
                    Error(
                      `Canvas geometry deadline: ${label}; active ${latest}; observed ${JSON.stringify(snapshot())}`
                    )
                  )
                },
                Math.max(1, scope.expires - Date.now())
              )
            }),
          ])
        )
      } finally {
        clearTimeout(timer)
        scope.expired = true
        latest = parent?.label ?? label
        log('Canvas geometry phase end', label, { ms: Date.now() - start, observed: snapshot() })
      }
    },
  }
}
