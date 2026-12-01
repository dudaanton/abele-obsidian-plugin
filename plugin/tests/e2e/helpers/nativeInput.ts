import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'

const INPUT_LOCK = join(tmpdir(), 'abele-e2e-native-input.lock')
const inputContext = new AsyncLocalStorage<Set<() => void | Promise<void>>>()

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
  timeoutMs = 60_000
): Promise<T> {
  const release = await acquireNativeInput(lock, timeoutMs, fs, process)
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
  owner: Pick<NodeJS.Process, 'pid' | 'kill'>
): Promise<() => void> {
  let deadline = Date.now() + timeoutMs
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
      `native input lock was not released in time; holder: ${holders.join(', ') || 'none'}; lock: ${lock}`
    )
  }
  // A fresh wheel event must not repeatedly jump ahead of a waiting window between
  // its 50 ms polls. Queue whole gestures while retaining the live-owner lock rule.
  const queue = lock + '.queue'
  fileSystem.mkdirSync(queue, { recursive: true })
  const ticket =
    Date.now().toString().padStart(16, '0') +
    '-' +
    owner.pid +
    '-' +
    Math.random().toString(36).slice(2)
  const ticketFile = queue + '/' + ticket
  fileSystem.writeFileSync(ticketFile, '')
  try {
    for (;;) {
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
    fileSystem.unlinkSync(ticketFile)
  }
  return () => {
    fileSystem.unlinkSync(ownerFile)
    fileSystem.rmdirSync(lock)
  }
}

type SendInput = (method: string, params: Record<string, unknown>) => Promise<unknown>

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

/** Pair native downs and ups while leaving setup, idle waits and captures outside the lane. */
function createInputDispatch(
  send: SendInput,
  acquire: () => Promise<() => void>,
  timeoutMs = 5_000,
  alive: () => boolean = () => true,
  observe?: (retire: () => void) => () => void
) {
  let release: (() => void) | undefined
  let ending: [string, Record<string, unknown>] | undefined
  let gestures = 0
  let abandoned: ReturnType<typeof setTimeout> | undefined
  let abandonedError: Error | undefined
  let stopObserving: (() => void) | undefined
  const releaseLane = () => {
    try {
      stopObserving?.()
    } finally {
      stopObserving = undefined
      release?.()
      release = undefined
    }
  }
  const retire = () => {
    clearTimeout(abandoned)
    ending = undefined
    releaseLane()
  }
  const bounded: SendInput = (method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`native input ${method} timed out after ${timeoutMs} ms`)),
        timeoutMs
      )
      Promise.resolve()
        .then(() => send(method, params))
        .then(resolve, reject)
        .finally(() => clearTimeout(timer))
    })
  const close = async () => {
    clearTimeout(abandoned)
    try {
      if (ending && alive()) {
        try {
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
      releaseLane()
    }
  }
  const dispatch: SendInput = async (method, params) => {
    if (!method.startsWith('Input.')) return send(method, params)
    if (abandonedError) throw abandonedError
    if (!alive()) {
      retire()
      throw new Error('native input target was destroyed or detached')
    }
    if (!release) {
      release = await acquire()
      try {
        stopObserving = observe?.(retire)
      } catch (error) {
        releaseLane()
        throw error
      }
    }
    if (!alive()) {
      retire()
      throw new Error('native input target was destroyed or detached')
    }
    clearTimeout(abandoned)
    const type = params.type
    if (type === 'keyDown' || type === 'rawKeyDown') ending = [method, { ...params, type: 'keyUp' }]
    else if (type === 'mousePressed')
      ending = [method, { ...params, type: 'mouseReleased', buttons: 0 }]
    else if (type === 'touchStart') ending = [method, { type: 'touchEnd', touchPoints: [] }]
    try {
      const result = await bounded(method, params)
      if (!alive()) retire()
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
      if (!ending && !gestures) {
        releaseLane()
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
  const gesture = async <T>(run: () => Promise<T>): Promise<T> => {
    if (!release) release = await acquire()
    gestures++
    try {
      return await run()
    } finally {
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
  persistent = false
): string {
  if (!source.includes('nativeInputCommand(') || source.includes('/* native-input-wrapped */'))
    return source
  const held = !!inputContext.getStore()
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
    const ports = ${persistent ? `(window.__abeleNativeInputPorts ??= new Map()).get(${JSON.stringify(lock + ':' + process.pid + ':' + held)}) ?? new Map()` : 'new Map()'}
    ${persistent ? `window.__abeleNativeInputPorts.set(${JSON.stringify(lock + ':' + process.pid + ':' + held)}, ports)` : ''}
    const nativeInputClose = async () => {
      for (const port of ports.values()) await port.close()
    }
    const nativeInputCommand = (api, method, params, owner) => {
      if (!ports.has(api)) {
        const target = { owner }
        const port = (${createInputDispatch.toString()})(
        (method, params) => api.sendCommand(method, params),
        ${
          held
            ? 'async () => () => {}'
            : `() => (${acquireNativeInput.toString()})(${JSON.stringify(lock)}, 30000, require('node:fs'),
          { pid: ${process.pid}, kill: (...args) => require('node:process').kill(...args) })`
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
          if (!owner?.once) return () => {}
          owner.once('destroyed', retire)
          return () => {
            try { owner.removeListener('destroyed', retire) }
            catch (error) {
              if (!/destroyed|object has been released|context was released|missing remote object/i.test(String(error?.message || error))) throw error
            }
          }
        }
        )
        port.setOwner = owner => { target.owner = owner }
        ports.set(api, port)
      } else if (owner) ports.get(api).setOwner(owner)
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
      'const inputGesture = nativeDispatch.gesture'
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
  return `(async () => {
    const debuggerApiPort = require('@electron/remote').getCurrentWebContents().debugger${
      timed
        ? `
    let nativeQueuedMs = 0, nativeQueueStarted
    const nativeInputNow = () => (nativeQueueStarted ?? Date.now()) - nativeQueuedMs`
        : ''
    }
    const nativeDispatch = (${createInputDispatch.toString()})(
      (method, params) => debuggerApiPort.sendCommand(method, params),
      ${timed ? 'async () => { nativeQueueStarted = Date.now(); try { return await' : '() =>'} (${acquireNativeInput.toString()})(${JSON.stringify(lock)}, 60000, require('node:fs'),
        { pid: ${process.pid}, kill: (...args) => require('node:process').kill(...args) })${timed ? ' } finally { nativeQueuedMs += Date.now() - nativeQueueStarted; nativeQueueStarted = undefined } }' : ''}
    )
    try { return await (${wrapped}) }
    finally { await nativeDispatch.close() }
  })()`
}
