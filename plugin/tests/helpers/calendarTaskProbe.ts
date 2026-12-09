/** Package-local driver: page work runs without the input lease; only a yielded gesture owns it. */
interface ProbeHost {
  launch(code: string): unknown
  evaluate(code: string, timeoutMs: number): Promise<string>
  gesture<T>(action: () => Promise<T>): Promise<T>
  cancel(): unknown
  progress(phase: string): void
}

export const CALENDAR_TASK_INPUT = `
  const input = async function* (label, action) {
    if (window.__e2eHost) return await action()
    window.__calendarTaskGesture = action
    try { yield { gesture: label } }
    finally { delete window.__calendarTaskGesture }
  }
`

export async function driveCalendarTaskProbe<T>(
  label: string,
  source: string,
  host: ProbeHost,
  stepMs: number,
  budgetMs = Infinity
): Promise<T> {
  let pending = false
  let primary: unknown
  let failed = false
  let result!: T
  let phase = 'starting'
  let spent = 0
  const evaluate = async (code: string, limit: number) => {
    const remaining = budgetMs - spent
    if (remaining <= 0) throw Error(`${label}: probe work budget exhausted in ${phase}`)
    const start = Date.now()
    try {
      return await host.evaluate(code, Math.min(limit, remaining))
    } finally {
      spent += Date.now() - start
    }
  }
  host.launch(
    `(() => { window.__calendarTaskCancelled = false; window.__calendarTaskProbe = (${source}); return 'started' })()`
  )
  try {
    for (;;) {
      host.progress(`${label}: ${phase}`)
      pending = true
      const step = JSON.parse(await evaluate('window.__calendarTaskProbe.next()', stepMs)) as {
        done: boolean
        value: string | { gesture: string }
      }
      pending = false
      if (step.done) {
        result = JSON.parse(step.value as string) as T
        break
      }
      if (typeof step.value === 'object') {
        phase = step.value.gesture
        host.progress(`${label}: input admission for ${phase}`)
        // The existing input helper bounds admission. Start the renderer clock only after it.
        await host.gesture(() =>
          evaluate(
            'window.__calendarTaskGesture((api, method, params) => nativeInputCommand(api, method, params))',
            10000
          )
        )
      } else phase = step.value
    }
  } catch (error) {
    primary = error
    failed = true
    host.progress(`${label}: failed in ${phase}: ${String(error)}`)
  }
  try {
    if (pending) host.cancel()
    // return() queues behind next(). Awaiting it after a timeout masks the original error
    // and adds another minute of polling while no cleanup can begin.
    else
      await host.evaluate(
        `(async () => { await window.__calendarTaskProbe?.return(); delete window.__calendarTaskProbe; return 'closed' })()`,
        60000
      )
  } catch (error) {
    if (!failed) {
      failed = true
      primary = error
    } else host.progress(`${label}: secondary cleanup failure: ${String(error)}`)
  }
  if (failed) throw primary
  return result
}

/** Fail a case with the original error so reporters cannot reduce failed beforeAll to skips. */
export function calendarTaskSetup(report: (error: unknown) => void = console.error) {
  let ready = false
  let failed = false
  let error: unknown
  return {
    async run(action: () => Promise<void>) {
      try {
        await action()
        ready = true
      } catch (cause) {
        // The live runner owns this explicit coverage exclusion and records its skip reason.
        if (cause instanceof Error && cause.name === 'EmulationCoveredError') throw cause
        failed = true
        error = cause
        report(cause)
      }
    },
    assertReady() {
      if (failed) throw error
      if (!ready) throw Error('Calendar/task probe setup did not complete')
    },
  }
}
