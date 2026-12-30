type LockCallback<T> = (lock: Lock | null) => T | Promise<T>

/** The exclusive Web Locks operations used by the desktop plugin. */
export function productionWindowLocks() {
  const queues = new Map<string, (() => void)[]>()

  function request<T>(name: string, callback: LockCallback<T>): Promise<T>
  function request<T>(name: string, options: LockOptions, callback: LockCallback<T>): Promise<T>
  async function request<T>(
    name: string,
    optionsOrCallback: LockOptions | LockCallback<T>,
    explicitCallback?: LockCallback<T>
  ): Promise<T> {
    const options = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : explicitCallback!
    if (options.mode === 'shared' || options.steal)
      throw new Error('Unsupported sample lock options')
    const { ifAvailable, signal } = options
    signal?.throwIfAborted()
    const pending = queues.get(name)
    if (pending && ifAvailable) {
      await Promise.resolve()
      return callback(null)
    }

    const queue = pending ?? []
    queues.set(name, queue)
    if (pending) {
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          const index = queue.indexOf(grant)
          if (index >= 0) queue.splice(index, 1)
          reject(signal?.reason)
        }
        const grant = () => {
          signal?.removeEventListener('abort', abort)
          resolve()
        }
        queue.push(grant)
        signal?.addEventListener('abort', abort, { once: true })
      })
    }
    try {
      await Promise.resolve()
      signal?.throwIfAborted()
      return await callback({ name, mode: 'exclusive' })
    } finally {
      const grant = queue.shift()
      if (grant) grant()
      else queues.delete(name)
    }
  }
  return { request }
}
