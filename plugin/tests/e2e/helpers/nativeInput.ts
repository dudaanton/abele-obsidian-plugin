import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Worker } from 'node:worker_threads'
import * as crypto from 'node:crypto'
import { request } from 'node:http'

const INPUT_LOCK = join(tmpdir(), 'abele-e2e-native-input.lock')
const inputContext = new AsyncLocalStorage<Set<() => void | Promise<void>>>()
type GestureEndpoint = { port: number; backup: number; secret: string }
type GestureOwner = GestureEndpoint & { id: string }
const inheritedGesture = new AsyncLocalStorage<GestureOwner | undefined>()

const inputDeadline = new AsyncLocalStorage<{ deadline?: number; signal?: AbortSignal }>()

export function withNativeInputDeadline<T>(
  deadline: number | undefined,
  action: () => T,
  signal?: AbortSignal
): T {
  return inputDeadline.run({ deadline, signal }, action)
}

let gestureBroker: (GestureEndpoint & { worker: Worker }) | undefined

const GESTURE_KEYS = [
  'ABELE_GESTURE_LEASE_PYTHON',
  'ABELE_GESTURE_LEASE_HELPER',
  'ABELE_GESTURE_LEASE_BATCH',
  'ABELE_GESTURE_LEASE_FILE',
  'ABELE_GESTURE_LEASE_MAX_SECONDS',
] as const

export function nativeInputLeaseMode(): 'gesture' | 'whole-file' {
  const count = GESTURE_KEYS.filter((key) => Boolean(process.env[key])).length
  if (count === 0) return 'whole-file'
  if (count === GESTURE_KEYS.length) return 'gesture'
  throw new Error('native gesture lease environment is incomplete')
}

function scopedGestureConfig() {
  if (nativeInputLeaseMode() === 'whole-file') return undefined
  const {
    ABELE_GESTURE_LEASE_PYTHON: python,
    ABELE_GESTURE_LEASE_HELPER: helper,
    ABELE_GESTURE_LEASE_BATCH: batch,
    ABELE_GESTURE_LEASE_FILE: file,
    ABELE_GESTURE_LEASE_MAX_SECONDS: maxSeconds,
  } = process.env
  return { python: python!, helper: helper!, batch: batch!, file: file!, maxSeconds: maxSeconds! }
}

function broker() {
  const config = scopedGestureConfig()
  if (!config) return undefined
  if (gestureBroker) return gestureBroker
  const ready = new SharedArrayBuffer(12)
  const state = new Int32Array(ready)
  const secret = crypto.randomBytes(24).toString('hex')
  const worker = new Worker(join(process.cwd(), 'tests/e2e/helpers/gestureLeaseBroker.mjs'), {
    workerData: { ready, secret, ownerPid: process.pid, config },
  })
  worker.unref()
  if (Atomics.wait(state, 0, 0, 10_000) !== 'ok' || Atomics.load(state, 0) !== 1) {
    void worker.terminate()
    throw new Error('native gesture lease broker did not start')
  }
  const endpoint = { port: Atomics.load(state, 1), backup: Atomics.load(state, 2), secret, worker }
  gestureBroker = endpoint
  worker.once('exit', () => {
    if (gestureBroker === endpoint) gestureBroker = undefined
  })
  return endpoint
}

const reboundPorts = new Map<number, number>()

export function gestureLeaseRequest(
  port: number,
  secret: string,
  path: string,
  send: typeof request,
  signal?: AbortSignal,
  backup?: number
): Promise<string> {
  return gestureLeaseExchange(crypto, reboundPorts, port, secret, path, send, signal, backup)
}

const rendererLeaseRequest = () =>
  `const gestureLeaseRequest = (${gestureLeaseExchange.toString()}).bind(null, require('node:crypto'), new Map())`

/** An acquisition keeps its HTTP connection until release. Renderer unload destroys it;
 * a process crash closes it in the kernel, even when the test worker remains alive. */
function gestureLeaseExchange(
  crypto: Pick<typeof import('node:crypto'), 'createHmac' | 'randomBytes'>,
  reboundPorts: Map<number, number>,
  primary: number,
  secret: string,
  path: string,
  send: typeof request,
  signal?: AbortSignal,
  backup?: number
): Promise<string> {
  const streamed = path === '/acquire' || path.startsWith('/watch/')
  const identityDeadline = performance.now() + 5000
  const exchange = (port: number) =>
    new Promise<string>((resolve, reject) => {
      const nonce = crypto.randomBytes(24).toString('hex')
      const proof = (role: string) =>
        crypto
          .createHmac('sha256', secret)
          .update(JSON.stringify([role, nonce, port, path, streamed]))
          .digest('hex')
      let authenticated = false
      const peerError = (reason: Error) =>
        Object.assign(
          new Error(`Native input broker unavailable on port ${port}: ${reason.message}`, {
            cause: reason,
          }),
          { code: 'NATIVE_INPUT_PEER' }
        )
      let queued = ''
      let granted = false
      let unloaded = false
      const unload = () => {
        unloaded = true
        req.destroy(new Error('native input renderer unloaded'))
      }
      const abort = () => {
        const error = signal?.reason
        if (error instanceof Error && queued) error.message += '; current owner: ' + queued
        req.destroy(error)
      }
      const req = send(
        {
          host: '127.0.0.1',
          port,
          path,
          method: 'POST',
          // Each stream belongs to one renderer lifetime. Never let a popout's
          // control request inherit a pooled socket from a completed owner.
          agent: false,
          headers: {
            'x-abele-gesture-nonce': nonce,
            'x-abele-gesture-proof': proof('request'),
            ...(streamed ? { 'x-abele-gesture-stream': '1' } : {}),
          },
        },
        (response: {
          statusCode?: number
          headers: Record<string, string | string[] | undefined>
          on: (event: string, handler: (value?: string) => void) => void
        }) => {
          if (response.headers['x-abele-gesture-proof'] !== proof('response')) {
            req.destroy(new Error('peer did not prove its identity'))
            return
          }
          authenticated = true
          // Release must use the proved address even if the displaced peer goes silent.
          if (port === primary) reboundPorts.delete(primary)
          else reboundPorts.set(primary, port)
          if (streamed) clearTimeout(timer)
          let body = ''
          response.on('data', (part) => {
            body += part
            if (streamed) {
              let newline
              while ((newline = body.indexOf('\n')) >= 0) {
                const line = body.slice(0, newline)
                body = body.slice(newline + 1)
                try {
                  const message = JSON.parse(line)
                  if (message.queued) queued = JSON.stringify(message.queued)
                  else if (message.error) reject(new Error(message.error))
                  else if (message.id) {
                    granted = true
                    // Admission cancellation must not revoke a delivered lease.
                    signal?.removeEventListener('abort', abort)
                    resolve(line)
                  }
                } catch (error) {
                  reject(error)
                }
              }
            }
          })
          response.on('error', (error) => reject(error))
          response.on('end', () => {
            if (streamed) {
              if (!granted)
                reject(new Error(body || 'native input owner connection ended before admission'))
              return
            }
            response.statusCode === 200
              ? resolve(body)
              : reject(new Error(body || 'gesture lease request failed'))
          })
          response.on('close', () => {
            signal?.removeEventListener('abort', abort)
            if (typeof window !== 'undefined') window.removeEventListener?.('unload', unload)
          })
        }
      )
      req.on('error', (error) =>
        reject(authenticated || unloaded || signal?.aborted ? error : peerError(error))
      )
      const timer = setTimeout(
        () => {
          req.destroy(
            new Error(
              streamed
                ? 'native input broker identity timed out after 5000 ms'
                : 'native input lease release timed out after 5000 ms'
            )
          )
        },
        streamed ? 5000 : Math.max(0, identityDeadline - performance.now())
      )
      req.on('close', () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        if (typeof window !== 'undefined') window.removeEventListener?.('unload', unload)
      })
      if (streamed && typeof window !== 'undefined')
        window.addEventListener?.('unload', unload, { once: true })
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      req.end()
    })
  const first = backup !== undefined && reboundPorts.get(primary) === backup ? backup : primary
  const alternate = first === primary ? backup : primary
  return exchange(first).catch((error) => {
    if (error.code !== 'NATIVE_INPUT_PEER' || signal?.aborted || alternate === undefined)
      throw error
    if (!streamed && performance.now() >= identityDeadline) throw error
    console.debug(`Native input broker rebind ${first} -> ${alternate}: ${error.message}`)
    return exchange(alternate)
  })
}

/** The broker runs in a worker thread so renderer requests work during synchronous CLI calls.
 * Admission has its own clock; the broker bounds FIFO work ahead, independently of body work. */
export async function withNativeGesture<T>(
  action: (owner?: GestureOwner) => T | Promise<T>,
  timeoutMs = 1_800_000
): Promise<T> {
  const owner = broker()
  if (!owner) return await action()
  let leaseId: string | undefined
  const release = await inputQueueAdmission(
    async (signal) => {
      const { id } = JSON.parse(
        await gestureLeaseRequest(
          owner.port,
          owner.secret,
          '/acquire',
          request,
          signal,
          owner.backup
        )
      ) as { id: string }
      leaseId = id
      return () =>
        gestureLeaseRequest(
          owner.port,
          owner.secret,
          '/release/' + id,
          request,
          undefined,
          owner.backup
        ).then(() => {})
    },
    timeoutMs,
    inputDeadline.getStore()?.signal
  )
  try {
    return await action({
      port: owner.port,
      backup: owner.backup,
      secret: owner.secret,
      id: leaseId!,
    })
  } finally {
    await release()
  }
}

export function registerNativeInputCleanup(cleanup: () => void | Promise<void>) {
  inputContext.getStore()?.add(cleanup)
}

/**
 * Native CDP input shares Electron's keyboard/mouse state across pool windows. Hold the lock
 * from down through up, never just for a single event. Wait asynchronously so the test worker
 * stays reachable. A slow but live owner must not lose its lock, and a failed event is not replayed.
 */
export async function withNativeInput<T>(
  sequence: () => T | Promise<T>,
  lock = INPUT_LOCK,
  timeoutMs = 1_800_000
): Promise<T> {
  if (scopedGestureConfig())
    return withNativeGesture(async (owner) => {
      const cleanups = new Set<() => void | Promise<void>>()
      try {
        return await inputContext.run(cleanups, () => inheritedGesture.run(owner, sequence))
      } finally {
        for (const cleanup of cleanups) await cleanup()
      }
    }, timeoutMs)
  const release =
    inputDeadline.getStore() === undefined
      ? await acquireNativeInput(lock, timeoutMs, fs, process)
      : await inputQueueAdmission(
          (signal) => acquireNativeInput(lock, timeoutMs, fs, process, signal),
          timeoutMs,
          inputDeadline.getStore()?.signal
        )
  const cleanups = new Set<() => void | Promise<void>>()
  try {
    return await inputContext.run(cleanups, sequence)
  } finally {
    try {
      for (const cleanup of cleanups) await cleanup()
    } finally {
      release()
    }
  }
}

// Self-contained so the same lock protocol can run inside a renderer probe.
async function acquireNativeInput(
  lock: string,
  timeoutMs: number,
  fileSystem: typeof fs,
  owner: Pick<NodeJS.Process, 'pid' | 'kill'>,
  signal?: AbortSignal
): Promise<() => void> {
  let deadline = Date.now() + timeoutMs
  const queuedAt = Date.now()
  let front: string | undefined
  const ownerFile = lock + '/' + owner.pid
  const lockTimeout = () => {
    let holders: string[] = []
    try {
      holders = fileSystem.readdirSync(lock)
    } catch {
      /* Released while reporting. */
    }
    return new Error(
      `native input lock was not released in time; holder: ${holders.join(', ') || 'none'}; queue age: ${Date.now() - queuedAt} ms; lock: ${lock}`
    )
  }
  const aborted = () => {
    if (signal?.reason instanceof Error) signal.reason.message += '; ' + lockTimeout().message
  }
  signal?.addEventListener('abort', aborted, { once: true })
  // A fresh wheel event must not repeatedly jump ahead of a waiting window between
  // its 50 ms polls. Queue whole gestures while retaining the live-owner lock rule.
  const queue = lock + '.queue'
  fileSystem.mkdirSync(queue, { recursive: true })
  const ticket =
    (performance.timeOrigin + performance.now()).toFixed(3).padStart(20, '0') +
    '-' +
    owner.pid +
    '-' +
    Math.random().toString(36).slice(2)
  const ticketFile = queue + '/' + ticket
  fileSystem.writeFileSync(ticketFile, '')
  try {
    for (;;) {
      signal?.throwIfAborted()
      const waiting = fileSystem.readdirSync(queue).sort()
      for (const candidate of waiting) {
        try {
          owner.kill(Number(candidate.split('-')[1]), 0)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
            try {
              fileSystem.unlinkSync(queue + '/' + candidate)
            } catch {
              /* Another waiter reaped it. */
            }
          }
        }
      }
      const currentFront = fileSystem.readdirSync(queue).sort()[0]
      if (currentFront !== front) {
        // Each earlier gesture gets its own bounded turn. Time spent behind gestures that
        // already finished must not exhaust the next holder's diagnostic deadline.
        front = currentFront
        deadline = Date.now() + timeoutMs
      }
      if (currentFront !== ticket) {
        if (Date.now() >= deadline) throw lockTimeout()
        await new Promise((resolve) => setTimeout(resolve, 50))
        continue
      }
      try {
        fileSystem.mkdirSync(lock)
        fileSystem.writeFileSync(ownerFile, '')
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        try {
          const owners = fileSystem.readdirSync(lock)
          if (owners.length === 1 && /^\d+$/.test(owners[0])) {
            try {
              owner.kill(Number(owners[0]), 0)
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
                // Only the worker that removed this owner's file reaps the directory. A second
                // waiter must not unlink a new owner's lock after the first has taken it away.
                fileSystem.unlinkSync(lock + '/' + owners[0])
                fileSystem.rmdirSync(lock)
              }
            }
          }
        } catch {
          /* Released between attempts. */
        }
        if (Date.now() >= deadline) throw lockTimeout()
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  } finally {
    signal?.removeEventListener('abort', aborted)
    fileSystem.unlinkSync(ticketFile)
  }
  return () => {
    fileSystem.unlinkSync(ownerFile)
    fileSystem.rmdirSync(lock)
  }
}

type SendInput = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** Admission starts a fresh budget, independently of body work and command delivery.
 * An acquire which cannot abort must return its late lease without running input. */
export function inputQueueAdmission(
  acquire: (signal: AbortSignal) => Promise<() => void | Promise<void>>,
  timeoutMs: number,
  parent?: AbortSignal
): Promise<() => void | Promise<void>> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController()
    const deadline = performance.now() + Math.max(0, timeoutMs)
    let expired = false
    const stop = () => {
      clearTimeout(timer)
      expired = true
      controller.abort(parent?.reason)
      reject(parent?.reason ?? new Error('native input admission cancelled'))
    }
    const expire = () => {
      expired = true
      const error = new Error(
        `input queue busy after ${timeoutMs} ms; native action not sent (infrastructure admission)`
      )
      controller.abort(error)
      reject(error)
    }
    const timer = Number.isFinite(timeoutMs)
      ? setTimeout(expire, Math.max(0, timeoutMs))
      : undefined
    if (timeoutMs <= 0) expire()
    parent?.addEventListener('abort', stop, { once: true })
    if (parent?.aborted) stop()
    Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted()
        return acquire(controller.signal)
      })
      .then(
        async (release) => {
          clearTimeout(timer)
          parent?.removeEventListener('abort', stop)
          // A busy event loop can grant a lease before its overdue timer runs.
          if (!expired && performance.now() >= deadline) expire()
          if (expired) await release()
          else resolve(release)
        },
        (error) => {
          clearTimeout(timer)
          parent?.removeEventListener('abort', stop)
          reject(error)
        }
      )
      .catch((error) => console.error('Late input queue lease cleanup failed:', error))
  })
}

/** Self-contained deadline for an explicitly locked renderer session. */
export function inputCommandDeadline(
  send: SendInput,
  method: string,
  params: Record<string, unknown>,
  timeoutMs = 5_000
) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`native input ${method} timed out after ${timeoutMs} ms`)),
      timeoutMs
    )
    Promise.resolve()
      .then(() => send(method, params))
      .then(resolve, reject)
      .finally(() => clearTimeout(timer))
  })
}

/** Emit a best-effort trace writer for scoped gestures. */
function gestureTraceSource(): string {
  const batch = scopedGestureConfig()?.batch
  return batch
    ? `event => require('node:fs').appendFile(${JSON.stringify(join(batch, 'gesture-events.jsonl'))}, JSON.stringify(event) + ${JSON.stringify('\n')}, () => {})`
    : 'undefined'
}

/** Pair native downs and ups while leaving setup, idle waits and captures outside the lane. */
function createInputDispatch(
  send: SendInput,
  acquire: () => Promise<(() => void | Promise<void>) & { leaseId?: string }>,
  timeoutMs = 5_000,
  alive: () => boolean = () => true,
  observe?: (retire: () => void) => () => void,
  permitted: () => boolean = () => true,
  trace?: (event: Record<string, unknown>) => void
) {
  let release: Awaited<ReturnType<typeof acquire>> | undefined
  let ending: [string, Record<string, unknown>] | undefined
  let gestures = 0
  let measuredGestures = 0
  let abandoned: ReturnType<typeof setTimeout> | undefined
  let abandonedError: Error | undefined
  let stopObserving: (() => void) | undefined
  let retired = false
  const record = (event: string, details: Record<string, unknown> = {}) => {
    const id = release?.leaseId
    if (!id || !trace) return
    try {
      trace({ at: Date.now(), id, source: 'renderer', event, ...details })
    } catch {
      // Diagnostics cannot interfere with native input or its compensating release.
    }
  }
  const releaseLane = async () => {
    record('release-requested')
    const owner = release
    const stop = stopObserving
    release = undefined
    stopObserving = undefined
    try {
      await owner?.()
    } finally {
      stop?.()
    }
  }
  const retire = async () => {
    retired = true
    clearTimeout(abandoned)
    ending = undefined
    await releaseLane()
  }
  const bounded: SendInput = (method, params) =>
    new Promise((resolve, reject) => {
      const details = {
        method,
        type: params.type,
        code: params.code,
        button: params.button,
        modifiers: params.modifiers,
      }
      record('dispatch-start', details)
      const timer = setTimeout(
        () => reject(new Error(`native input ${method} timed out after ${timeoutMs} ms`)),
        timeoutMs
      )
      Promise.resolve()
        .then(() => send(method, params))
        .then(
          (value) => {
            record('dispatch-complete', details)
            resolve(value)
          },
          (error) => {
            record('dispatch-rejected', details)
            reject(error)
          }
        )
        .finally(() => clearTimeout(timer))
    })
  const close = async () => {
    clearTimeout(abandoned)
    try {
      if (ending && alive()) {
        try {
          record('compensating-release')
          await bounded(...ending)
        } catch (error) {
          // A window can close without its proxy reporting destruction first.
          if (
            !/destroyed|object has been released|context was released|missing remote object/i.test(
              String((error as Error)?.message || error)
            )
          )
            throw error
        }
      }
    } finally {
      ending = undefined
      await releaseLane()
    }
  }
  const dispatch: SendInput = async (method, params) => {
    if (!method.startsWith('Input.')) return send(method, params)
    if (retired) throw new Error('native input owner renderer was retired')
    if (abandonedError) throw abandonedError
    if (!permitted()) {
      await close()
      throw new Error('native input renderer is dirty or its job was cancelled')
    }
    if (!alive()) {
      await retire()
      throw new Error('native input target was destroyed or detached')
    }
    if (!release) {
      release = await acquire()
      try {
        stopObserving = observe?.(() => {
          void retire()
        })
      } catch (error) {
        await releaseLane()
        throw error
      }
    }
    if (!alive()) {
      await retire()
      throw new Error('native input target was destroyed or detached')
    }
    if (!permitted()) {
      await close()
      throw new Error('native input renderer is dirty or its job was cancelled')
    }
    clearTimeout(abandoned)
    const type = params.type
    if (type === 'keyDown' || type === 'rawKeyDown') ending = [method, { ...params, type: 'keyUp' }]
    else if (type === 'mousePressed')
      ending = [method, { ...params, type: 'mouseReleased', buttons: 0 }]
    else if (type === 'touchStart') ending = [method, { type: 'touchEnd', touchPoints: [] }]
    try {
      const result = await bounded(method, params)
      if (!alive()) await retire()
      if (
        type === 'keyUp' ||
        type === 'mouseReleased' ||
        type === 'touchEnd' ||
        type === 'touchCancel'
      )
        ending = undefined
      return result
    } catch (error) {
      // A lost down response may still mean the event was delivered. Release its native state.
      try {
        await close()
      } catch {
        /* Preserve the failed command's diagnostic. */
      }
      throw error
    } finally {
      // A paired gesture ends at its native up, even if its caller still waits
      // for rendering or captures evidence. Wheel sweeps have no up and retain
      // their explicit sequence boundary.
      if (
        !ending &&
        !measuredGestures &&
        (!gestures ||
          type === 'keyUp' ||
          type === 'mouseReleased' ||
          type === 'touchEnd' ||
          type === 'touchCancel')
      ) {
        await releaseLane()
      }
      // A nonpersistent long probe can open another window before its final cleanup.
      // Bound an unmatched down even when that window never reports destruction.
      if (ending && !gestures)
        abandoned = setTimeout(() => {
          abandonedError = new Error(
            `native input gesture timed out after ${timeoutMs} ms without a follow-up event`
          )
          console.error(abandonedError.message)
          void close().catch((error) =>
            console.error('native input abandoned gesture cleanup:', error)
          )
        }, timeoutMs)
    }
  }
  const gesture = async <T>(run: () => Promise<T>, measured = false): Promise<T> => {
    // A measured gesture includes target geometry, receipt and final measurement.
    // Ordinary sequences admit at first input and release paired input at native up.
    if (measured) {
      if (!release) {
        release = await acquire()
        try {
          stopObserving = observe?.(() => {
            void retire()
          })
        } catch (error) {
          await releaseLane()
          throw error
        }
      }
      measuredGestures++
    }
    gestures++
    try {
      return await run()
    } finally {
      if (measured) measuredGestures--
      if (!--gestures) await close()
    }
  }
  return { dispatch, close, gesture }
}

/** Renderer snippets use one explicit port, injected before evaluation by the CLI adapter. */
export function nativeInputSource(
  source: string,
  lock = INPUT_LOCK,
  timeoutMs = 5_000,
  persistent = false,
  admissionMs = 1_800_000
): string {
  const held = !!inputContext.getStore()
  const inherited = inheritedGesture.getStore()
  if (
    nativeInputLeaseMode() === 'gesture' &&
    !held &&
    !source.includes('/* native-input-probe */') &&
    !source.includes('/* native-input-wrapped */')
  ) {
    if (/\.\s*sendInputEvent\s*\(/.test(source))
      throw new Error('native input outside helper in scoped test file')
    for (const match of source.matchAll(/\.\s*sendCommand\s*\(\s*([^,)\n]+)/g)) {
      const argument = match[1].trim()
      if (/^['"`]Input\./.test(argument) || !/^['"`]/.test(argument))
        throw new Error('native input outside helper in scoped test file')
    }
  }
  if (source.includes('/* native-input-wrapped */')) return source
  if (!source.includes('nativeInputCommand(')) {
    if (!inherited || source.includes('/* native-input-probe */')) return source
    // A caller-owned port still needs renderer lifetime ownership. Eval preserves the
    // completion value of statement-based probes as well as ordinary expressions.
    return `/* native-input-wrapped */ (async () => {
      ${rendererLeaseRequest()}
      await gestureLeaseRequest(${inherited.port}, ${JSON.stringify(inherited.secret)}, '/watch/${inherited.id}', require('node:http').request, undefined, ${inherited.backup})
      return await eval(${JSON.stringify(source)})
    })()`
  }
  const scoped = broker()
  let wrapped = source
  const receivers = new Set(
    [...source.matchAll(/nativeInputCommand\(([\w.]+),/g)].map((match) => match[1])
  )
  for (const receiver of receivers)
    wrapped = wrapped.replaceAll(
      `${receiver}.detach()`,
      `void (await nativeInputClose(), ${receiver}.detach())`
    )
  return `/* native-input-wrapped */ (async () => {
    ${scoped ? rendererLeaseRequest() : ''}
    ${inherited ? `await gestureLeaseRequest(${inherited.port}, ${JSON.stringify(inherited.secret)}, '/watch/${inherited.id}', require('node:http').request, undefined, ${inherited.backup})` : ''}
    const inputQueueAdmission = (${inputQueueAdmission.toString()})
    const admissionContext = {
      remaining: () => ${scoped ? '1800000' : admissionMs},
      signal: typeof evalSignal === 'undefined' ? undefined : evalSignal,
      queuedMs: 0, started: undefined,
    }
    if (typeof setLongScriptQueueTime === 'function')
      setLongScriptQueueTime(() => admissionContext.queuedMs +
        (admissionContext.started === undefined ? 0 : performance.now() - admissionContext.started))
    const admit = async (target, acquire) => {
      const context = target.admission
      context.started = performance.now()
      try { return await inputQueueAdmission(acquire, Math.max(0, context.remaining()), context.signal) }
      finally { context.queuedMs += performance.now() - context.started; context.started = undefined }
    }
    const ports = ${persistent ? `(window.__abeleNativeInputPorts ??= new Map()).get(${JSON.stringify(lock + ':' + process.pid + ':' + held)}) ?? new Map()` : 'new Map()'}
    ${persistent ? `window.__abeleNativeInputPorts.set(${JSON.stringify(lock + ':' + process.pid + ':' + held)}, ports)` : ''}
    const nativeInputClose = async () => {
      for (const port of ports.values()) await port.close()
    }
    const nativeInputCommand = (api, method, params, owner) => {
      if (!ports.has(api)) {
        const target = { owner, admission: admissionContext }
        const port = (${createInputDispatch.toString()})(
        (method, params) => api.sendCommand(method, params),
        ${
          held
            ? 'async () => () => {}'
            : scoped
              ? `() => admit(target, async signal => {
              const { id } = JSON.parse(await gestureLeaseRequest(${scoped.port}, ${JSON.stringify(scoped.secret)}, '/acquire', require('node:http').request, signal, ${scoped.backup}))
              return Object.assign(() => gestureLeaseRequest(${scoped.port}, ${JSON.stringify(scoped.secret)}, '/retire/' + id, require('node:http').request, undefined, ${scoped.backup}), { leaseId: id })
            })`
              : `() => admit(target, signal => (${acquireNativeInput.toString()})(${JSON.stringify(lock)}, Math.max(1, target.admission.remaining()), require('node:fs'),
          { pid: require('node:process').pid, kill: (...args) => require('node:process').kill(...args) }, signal))`
        },
        ${timeoutMs},
        () => {
          try { return target.owner?.isDestroyed?.() !== true && (api.isAttached?.() ?? true) }
          catch (error) {
            if (/destroyed|object has been released|context was released|missing remote object/i.test(String(error?.message || error))) return false
            throw error
          }
        },
        retire => {
          const owner = target.owner
          if (typeof window !== 'undefined') window.addEventListener?.('unload', retire, { once: true })
          owner?.once?.('destroyed', retire)
          owner?.once?.('render-process-gone', retire)
          return () => {
            if (typeof window !== 'undefined') window.removeEventListener?.('unload', retire)
            try {
              owner?.removeListener?.('destroyed', retire)
              owner?.removeListener?.('render-process-gone', retire)
            }
            catch (error) {
              if (!/destroyed|object has been released|context was released|missing remote object/i.test(String(error?.message || error))) throw error
            }
          }
        },
        () => (typeof window === 'undefined' || !window.__abeleRendererDirty) &&
          !target.admission.signal?.aborted,
        ${gestureTraceSource()}
        )
        port.setContext = (owner, admission) => { if (owner) target.owner = owner; target.admission = admission }
        ports.set(api, port)
      } else ports.get(api).setContext(owner, admissionContext)
      return ports.get(api).dispatch(method, params)
    }
    try { return await (${wrapped}) }
    ${persistent ? 'catch (error) { await nativeInputClose(); throw error }' : 'finally { await nativeInputClose() }'}
  })()`
}

export function nativeInputCliCleanup(lock = INPUT_LOCK): string {
  const key = JSON.stringify(lock + ':' + process.pid + ':true')
  return `(async () => {
    const ports = window.__abeleNativeInputPorts?.get(${key})
    if (!ports) return
    try { for (const port of ports.values()) await port.close() }
    finally { window.__abeleNativeInputPorts.delete(${key}) }
  })()`
}

/** Add gesture-scoped locking to a renderer probe's explicit CDP port. */
export function nativeInputProbe(source: string, lock = INPUT_LOCK): string {
  const scoped = broker()
  const held = !!inputContext.getStore()
  const inherited = inheritedGesture.getStore()
  // The input lane owns queue time; matrix clocks exclude even an in-progress wait.
  // Freeze and pixel probes continue to use their original frame and geometry clocks.
  const timed = source.includes('Matrix case exceeded its input budget')
  const port = 'const cdp = (method, params) => debuggerApi.sendCommand(method, params)'
  if (!source.includes(port)) throw new Error('Native input probe has no explicit CDP port')
  const wrapped = source
    .replaceAll(port, 'const cdp = nativeDispatch.dispatch')
    .replaceAll('debuggerApi.sendCommand(', 'nativeDispatch.dispatch(')
    .replace(
      'const inputGesture = async run => run()',
      'const inputGesture = run => nativeDispatch.gesture(run, true)'
    )
    .replace(
      'const inputSequence = async run => run()',
      'const inputSequence = nativeDispatch.gesture'
    )
    .replaceAll(
      'deadline = Date.now()',
      timed ? 'deadline = nativeInputNow()' : 'deadline = Date.now()'
    )
    .replaceAll(
      'Date.now() > deadline',
      timed ? 'nativeInputNow() > deadline' : 'Date.now() > deadline'
    )
    .replaceAll('debuggerApi.detach()', '(await nativeDispatch.close(), debuggerApi.detach())')
  return `/* native-input-probe */ (async () => {
    ${scoped ? rendererLeaseRequest() : ''}
    ${inherited ? `await gestureLeaseRequest(${inherited.port}, ${JSON.stringify(inherited.secret)}, '/watch/${inherited.id}', require('node:http').request, undefined, ${inherited.backup})` : ''}
    const inputQueueAdmission = (${inputQueueAdmission.toString()})
    const debuggerApiPort = require('@electron/remote').getCurrentWebContents().debugger
    let nativeQueuedMs = 0, nativeQueueStarted
    const nativeInputNow = () => (nativeQueueStarted ?? performance.now()) - nativeQueuedMs
    // Subtracting separate clock reads can report a negative wait on a clock tick.
    // Queue durations use the monotonic clock and are read directly from their state.
    if (typeof setLongScriptQueueTime === 'function')
      setLongScriptQueueTime(() => nativeQueuedMs +
        (nativeQueueStarted === undefined ? 0 : performance.now() - nativeQueueStarted))
    const nativeDispatch = (${createInputDispatch.toString()})(
      (method, params) => debuggerApiPort.sendCommand(method, params),
      ${
        held
          ? 'async () => () => {}'
          : scoped
            ? `async () => {
          nativeQueueStarted = performance.now()
          try {
            return await inputQueueAdmission(async signal => {
              const { id } = JSON.parse(await gestureLeaseRequest(${scoped.port}, ${JSON.stringify(scoped.secret)}, '/acquire', require('node:http').request, signal, ${scoped.backup}))
              return Object.assign(() => gestureLeaseRequest(${scoped.port}, ${JSON.stringify(scoped.secret)}, '/retire/' + id, require('node:http').request, undefined, ${scoped.backup}), { leaseId: id })
            }, 1800000,
              typeof evalSignal === 'undefined' ? undefined : evalSignal)
          } finally { nativeQueuedMs += performance.now() - nativeQueueStarted; nativeQueueStarted = undefined }
        }`
            : `async () => { nativeQueueStarted = performance.now(); try { return await (${acquireNativeInput.toString()})(${JSON.stringify(lock)}, 60000, require('node:fs'),
        { pid: require('node:process').pid, kill: (...args) => require('node:process').kill(...args) }) } finally { nativeQueuedMs += performance.now() - nativeQueueStarted; nativeQueueStarted = undefined } }`
      },
      5000,
      () => true,
      retire => {
        if (typeof window === 'undefined') return () => {}
        window.addEventListener?.('unload', retire, { once: true })
        return () => window.removeEventListener?.('unload', retire)
      },
      () => (typeof window === 'undefined' || !window.__abeleRendererDirty) &&
        (typeof evalSignal === 'undefined' || !evalSignal.aborted),
      ${gestureTraceSource()}
    )
    try { return await (${wrapped}) }
    finally { await nativeDispatch.close() }
  })()`
}
