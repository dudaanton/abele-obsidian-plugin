import { EngineError } from '@abele/sync-sdk/core'
import type { PathCoordinator } from './pathCoordinator'

export const CHECKED_LEASE_MS = 2000
const CHECKED_LEASE_SLICE_MS = 250

export function leaseTimers() {
  // Lease clocks also run in headless hosts, independently of any UI window.
  const timers =
    typeof window !== 'undefined' && typeof window.setTimeout === 'function'
      ? {
          setTimeout: window.setTimeout.bind(window),
          clearTimeout: window.clearTimeout.bind(window),
        }
      : { setTimeout: setTimeout.bind(undefined), clearTimeout: clearTimeout.bind(undefined) }
  return timers
}

/** Hold the paths until released, or until the lease expires. Its clock, its expiry and the
 * progress its owner reports all live here; the gate is only asked for its locks. */
export async function acquireCheckedLease(
  gate: () => PathCoordinator,
  paths: string[],
  ready: () => void,
  timers: ReturnType<typeof leaseTimers>
) {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let entered!: () => void
  const entering = new Promise<void>((resolve) => {
    entered = resolve
  })
  const locks = gate()
  const hold = async () => {
    entered()
    await held
  }
  const abort = new AbortController()
  const expired = Object.assign(
    new EngineError('conflict', 'checked file lease expired; retry later'),
    { leaseExpired: true }
  )
  let rejectExpired!: (error: Error) => void
  const revoked = new Promise<never>((_, reject) => {
    rejectExpired = reject
  })
  void revoked.catch(() => {})
  // Two things end a lease: a save that has waited behind it for the whole limit, or
  // no step of its own answering for as long. A slow device that keeps working is
  // neither. Queued acquisition counts too: older checked requests cannot multiply a
  // save deadline. Short slices keep out time when the whole thread was stopped (a
  // suspended app, a starved machine): neither saves nor our steps could run then.
  let age = 0,
    waited = 0,
    idle = 0,
    length = CHECKED_LEASE_SLICE_MS,
    began = Date.now()
  const slice = () => {
    age += length
    waited = locks.holdsUp(hold) ? waited + length : 0
    idle += length
    const left = CHECKED_LEASE_MS - Math.max(idle, waited)
    if (left > 0) {
      // The last slice is only what remains, so that a limit ends exactly on time.
      length = Math.min(CHECKED_LEASE_SLICE_MS, left)
      began = Date.now()
      timer = timers.setTimeout(slice, length)
      return
    }
    abort.abort()
    rejectExpired(expired)
    console.error(
      '[abele-sync] BUG: checked file lease exceeded its time limit; releasing waiting saves',
      CHECKED_LEASE_MS
    )
    release()
  }
  let timer = timers.setTimeout(slice, CHECKED_LEASE_SLICE_MS)
  const operation = locks.run(paths, hold)
  try {
    await Promise.race([entering, revoked])
    if (abort.signal.aborted) throw expired
    ready()
  } catch (error) {
    timers.clearTimeout(timer)
    release()
    throw error
  }
  return Object.assign(
    () => {
      timers.clearTimeout(timer)
      release()
      void operation
    },
    {
      // Asked around every host step and chunk, so it also marks that work advances.
      check() {
        if (abort.signal.aborted) throw expired
        const past = Math.min(length, Math.max(0, Date.now() - began))
        // Progress within the first slice does not move the start: a stuck step ends the
        // lease on time even when another one beside it answered just after it began.
        if (age + past <= CHECKED_LEASE_SLICE_MS) return
        // The part of this slice that is over was before the progress and does not count.
        idle = -past
      },
      wait<T>(work: Promise<T>): Promise<T> {
        return Promise.race([work, revoked])
      },
    }
  )
}
