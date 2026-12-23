export function retryAfter(value?: string | null): number {
  if (!value) return 0
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.max(0, ms) : 0
}

export async function pause(ms: number, signal: AbortSignal): Promise<void> {
  const limit = 2_147_483_647
  while (ms > limit) {
    await pause(limit, signal)
    ms -= limit
  }
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    const abort = () => {
      window.clearTimeout(timer)
      reject(new Error('HTTP wait cancelled'))
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}
