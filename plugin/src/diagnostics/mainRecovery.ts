type EventEmitter = import('node:events').EventEmitter

export type IncidentReason =
  | 'crashed'
  | 'oom'
  | 'abnormal-exit'
  | 'memory-eviction'
  | 'killed'
  | 'gpu'
export type IncidentRecord =
  | { kind: 'incident'; at: number; reason: IncidentReason }
  | { kind: 'recovered'; at: number }

interface Contents extends EventEmitter {
  id: number
  isDestroyed(): boolean
  isCrashed(): boolean
  isLoading(): boolean
  reload(): void
}

interface Preventable {
  defaultPrevented?: boolean
}

interface Registry {
  version: number
  register(contents: Contents, win: EventEmitter): () => void
}

interface MainClock {
  setTimeout: typeof setTimeout
  clearTimeout: typeof clearTimeout
  now(): number
}

// Serialized into the main process. Keep runtime dependencies within this function.
export function installMainRecovery(
  app: EventEmitter,
  contents: Contents,
  win: EventEmitter,
  record: (entry: IncidentRecord) => void,
  clock: MainClock
): (() => void) | undefined {
  if (
    !app?.on ||
    !app.removeListener ||
    !win?.on ||
    !win.removeListener ||
    !contents?.on ||
    !contents.removeListener ||
    !contents.isDestroyed ||
    !contents.isCrashed ||
    !contents.isLoading ||
    !contents.reload ||
    contents.isDestroyed()
  )
    return

  const key = Symbol.for('abele.desktop-recovery')
  const host = app as EventEmitter & { [key]?: Registry }
  if (!host[key]) {
    const windows = new Map<Contents, { renew(): () => void }>()
    const budgets = new WeakMap<Contents, number[]>()
    const reasons = new Set<string>([
      'crashed',
      'oom',
      'abnormal-exit',
      'memory-eviction',
      'killed',
    ])
    let quitting: Preventable | undefined
    let lastIncident = 0

    function write(entry: IncidentRecord) {
      try {
        record(entry)
      } catch {
        // Device diagnostics must never prevent recovery.
      }
    }

    function incident(reason: IncidentReason) {
      lastIncident = Math.max(Date.now(), lastIncident + 1)
      write({ kind: 'incident', at: lastIncident, reason })
      return lastIncident
    }

    function onQuit(event: Preventable) {
      quitting = event
    }

    function onChildGone(_event: unknown, details: { type: string; reason: string }) {
      if (details.type === 'GPU' && details.reason !== 'clean-exit') incident('gpu')
    }

    host[key] = {
      version: 1,
      register(wc, window) {
        const existing = windows.get(wc)
        if (existing) return existing.renew()

        if (windows.size === 0) {
          quitting = undefined
          app.on('before-quit', onQuit)
          app.on('will-quit', onQuit)
          app.on('child-process-gone', onChildGone)
        }

        let lease = 0
        let closing: Preventable | undefined
        let pending: ReturnType<typeof setTimeout> | undefined
        let died = false
        let attempt: number | undefined
        const stagger = (windows.size % 8) * 70

        function stopPending() {
          clock.clearTimeout(pending)
          pending = undefined
        }

        function unregister() {
          stopPending()
          windows.delete(wc)
          wc.removeListener('render-process-gone', onGone)
          wc.removeListener('did-start-loading', onLoading)
          wc.removeListener('will-prevent-unload', onUnloadVeto)
          wc.removeListener('destroyed', unregister)
          window.removeListener('close', onClose)
          if (windows.size === 0) {
            app.removeListener('before-quit', onQuit)
            app.removeListener('will-quit', onQuit)
            app.removeListener('child-process-gone', onChildGone)
          }
        }

        function onClose(event: Preventable) {
          closing = event
          clock.setTimeout(() => {
            if (closing === event && event.defaultPrevented) {
              closing = undefined
              quitting = undefined
            }
          }, 0)
        }

        function onUnloadVeto(event: Preventable) {
          const close = closing
          clock.setTimeout(() => {
            // Electron's preventDefault on this event overrides the page's unload veto.
            if (close && closing === close && !event.defaultPrevented) {
              closing = undefined
              quitting = undefined
            }
          }, 0)
        }

        function onLoading() {
          // A manual reload retires any pending automatic reload for that death.
          stopPending()
          died = false
        }

        function onGone(_event: unknown, details: { reason: string }) {
          if (died || !reasons.has(details.reason)) return
          died = true
          attempt = undefined
          const at = incident(details.reason as IncidentReason)

          pending = clock.setTimeout(() => {
            pending = undefined
            if (
              (closing && !closing.defaultPrevented) ||
              (quitting && !quitting.defaultPrevented) ||
              wc.isDestroyed() ||
              wc.isLoading() ||
              !wc.isCrashed()
            )
              return

            const now = clock.now()
            const recent = (budgets.get(wc) ?? []).filter((time) => now - time < 600_000)
            if (recent.length >= 3) return
            recent.push(now)
            budgets.set(wc, recent)
            attempt = at
            try {
              wc.reload()
            } catch {
              attempt = undefined
            }
          }, 500 + stagger)
        }

        function renew() {
          if (!wc.isCrashed()) {
            onLoading()
            if (attempt !== undefined) write({ kind: 'recovered', at: attempt })
            attempt = undefined
          }
          const current = ++lease
          return () => {
            if (lease === current && windows.get(wc)?.renew === renew) unregister()
          }
        }

        windows.set(wc, { renew })
        wc.on('render-process-gone', onGone)
        wc.on('did-start-loading', onLoading)
        wc.on('will-prevent-unload', onUnloadVeto)
        wc.on('destroyed', unregister)
        window.on('close', onClose)
        return renew()
      },
    }
  }

  if (host[key].version === 1) return host[key].register(contents, win)
}
