/** Injected into the page: no module dependencies or replay of the work. A deadline rejects
 * the probe; it cannot cancel an operation already running in the application.
 */
export async function rendererEvalDeadline<T>(
  work: () => T | Promise<T>,
  timeoutMs: number,
  stage: string
): Promise<T> {
  const host = window as Window & {
    __abeleEvalErrors?: string[]
    __abeleEvalCapture?: { users: number; stop(): void }
  }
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
  const evidence = () => ({
    window: document.title,
    readyState: document.readyState,
    visibility: document.visibilityState,
    modals: [...document.querySelectorAll('.modal')].map((modal) => ({
      title: modal.querySelector('.modal-title')?.textContent?.slice(0, 100) ?? '',
      classes: modal.className,
    })),
    errors,
  })
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Renderer stage ${stage} timed out after ${timeoutMs} ms`))
        }, timeoutMs)
      }),
    ])
  } catch (error) {
    if (/timed out/.test(String(error)))
      throw new Error(
        `Renderer stage ${stage} failed: ${String(error)}; ${JSON.stringify(evidence())}`
      )
    throw error
  } finally {
    clearTimeout(timer)
    if (--capture.users === 0) {
      capture.stop()
      delete host.__abeleEvalCapture
    }
  }
}
