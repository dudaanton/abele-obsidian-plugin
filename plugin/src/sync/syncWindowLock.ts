interface WindowLocks<Options> {
  request<T>(
    name: string,
    options: Options,
    callback: (lock: object | null) => Promise<T>
  ): Promise<T>
}

export async function acquireSyncWindow(
  locks: WindowLocks<{ ifAvailable: true }>,
  vault: string
): Promise<(() => Promise<void>) | null> {
  return holdSyncWindow((callback) =>
    locks.request('abele-sync-window:' + vault, { ifAvailable: true }, callback)
  )
}

export async function waitForSyncWindow(
  locks: WindowLocks<{ signal: AbortSignal }>,
  vault: string,
  signal: AbortSignal
): Promise<(() => Promise<void>) | null> {
  return holdSyncWindow((callback) =>
    locks.request('abele-sync-window:' + vault, { signal }, callback)
  )
}

function holdSyncWindow(
  acquire: (callback: (lock: object | null) => Promise<void>) => Promise<void>
): Promise<(() => Promise<void>) | null> {
  let release!: () => void
  const untilReleased = new Promise<void>((resolve) => {
    release = resolve
  })
  return new Promise((resolve, reject) => {
    const request = acquire(async (lock) => {
      if (!lock) {
        resolve(null)
        return
      }
      resolve(async () => {
        release()
        await request
      })
      await untilReleased
    })
    void request.catch(reject)
  })
}
