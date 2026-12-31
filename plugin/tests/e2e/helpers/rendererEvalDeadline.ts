/** Injected into the page: no module dependencies or replay of the work. A deadline rejects
 * the probe; it cannot cancel an operation already running in the application.
 */
export async function rendererEvalDeadline<T>(
  work: (signal: AbortSignal) => T | Promise<T>,
  timeoutMs: number,
  stage: string
): Promise<T> {
  const host = window as Window & {
    __abeleEvalErrors?: string[]
    __abeleEvalCapture?: { users: number; stop(): void }
    __abeleRendererDirty?: string
    __abeleSyncWaiting?: string
  }
  if (host.__abeleRendererDirty)
    throw new Error(
      `Renderer dirty after ${host.__abeleRendererDirty}; reload the leased renderer before reuse`
    )
  const controller = new AbortController()
  const errors = (host.__abeleEvalErrors ??= [])
  if (!host.__abeleEvalCapture) {
    const record = (value: unknown) => {
      errors.push(String(value).slice(0, 500))
      if (errors.length > 5) errors.shift()
    }
    const original = console.error
    const capture: typeof console.error = (...args) => {
      record(args.map(String).join(' '))
      original.apply(console, args)
    }
    const onError = (event: ErrorEvent) => record(event.message)
    const onRejection = (event: PromiseRejectionEvent) => record(event.reason)
    console.error = capture
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    host.__abeleEvalCapture = {
      users: 0,
      stop: () => {
        if (console.error === capture) console.error = original
        window.removeEventListener('error', onError)
        window.removeEventListener('unhandledrejection', onRejection)
      },
    }
  }
  const capture = host.__abeleEvalCapture
  capture.users++
  let timer: ReturnType<typeof setTimeout> | undefined
  const startedAt = Date.now()
  let lastHeartbeat = startedAt
  let heartbeatTicks = 0
  let maxHeartbeatGapMs = 0
  const heartbeat = setInterval(() => {
    const now = Date.now()
    maxHeartbeatGapMs = Math.max(maxHeartbeatGapMs, now - lastHeartbeat)
    lastHeartbeat = now
    ++heartbeatTicks
  }, 1000)
  const evidence = () => ({
    window: document.title,
    readyState: document.readyState,
    visibility: document.visibilityState,
    elapsedMs: Date.now() - startedAt,
    heartbeatTicks,
    maxHeartbeatGapMs: Math.max(maxHeartbeatGapMs, Date.now() - lastHeartbeat),
    activeEvals: capture.users,
    waiting: host.__abeleSyncWaiting,
    modals: Array.from(document.querySelectorAll('.modal')).map((modal) => ({
      title: modal.querySelector('.modal-title')?.textContent?.slice(0, 100) ?? '',
      classes: modal.className,
    })),
    errors,
  })
  try {
    return await Promise.race([
      Promise.resolve().then(() => work(controller.signal)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          host.__abeleRendererDirty = `stage ${stage} timed out after ${timeoutMs} ms`
          controller.abort()
          reject(new Error(`Renderer stage ${stage} timed out after ${timeoutMs} ms`))
        }, timeoutMs)
      }),
    ])
  } catch (error) {
    if (/timed out/.test(String(error)))
      throw new Error(
        `Renderer stage ${stage} failed: ${String(error)}; ${JSON.stringify(evidence())}`,
        { cause: error }
      )
    throw error
  } finally {
    clearTimeout(timer)
    clearInterval(heartbeat)
    if (--capture.users === 0) {
      capture.stop()
      delete host.__abeleEvalCapture
    }
  }
}
