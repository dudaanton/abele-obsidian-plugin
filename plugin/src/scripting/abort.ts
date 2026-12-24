/**
 * A run stopped because the plugin unloaded or scripts were switched off. Nothing went wrong and
 * nobody pressed Stop, so whoever started the run has nothing to report.
 */
export class ScriptsEndedError extends Error {
  constructor() {
    super('Script stopped')
    this.name = 'ScriptsEndedError'
  }
}

/** Stop waiting for input without letting a late answer resume the cancelled operation. */
export function waitForScript<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('Script stopped'))
  return new Promise<T>((resolve, reject) => {
    const abort = () =>
      reject(
        signal.reason instanceof Error && signal.reason.name !== 'AbortError'
          ? signal.reason
          : new Error('Script stopped')
      )
    signal.addEventListener('abort', abort, { once: true })
    const finish = () => signal.removeEventListener('abort', abort)
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted()
        return work()
      })
      .then(
        (value) => {
          finish()
          resolve(value)
        },
        (error: unknown) => {
          finish()
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      )
  })
}
