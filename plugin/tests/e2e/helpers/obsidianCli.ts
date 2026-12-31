import { phoneLifecycle } from './phoneLifecycle'
/**
 * Thin wrapper around the `obsidian` CLI, which is what drives the app in the e2e tier.
 *
 * There is no Playwright or Electron harness here on purpose: the CLI already exposes
 * `eval`, DOM queries, console capture and plugin reload against the real running instance,
 * which is everything these tests need.
 */
import { linkIndexReadiness } from './linkIndexReadiness'
import {
  execFileSync,
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
} from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { onPhone, desktopOnly, emulationCovered, EmulationCoveredError } from './target'
import { expect } from 'vitest'
import { getCurrentTest } from '@vitest/runner'
import {
  phoneEval,
  PhoneEvalTimeoutError,
  installPhoneHost,
  assertPhoneTransport,
  driverAsync,
  PHONE_VAULT,
} from './phone'
import { confirmReload, recoverReload, type ReloadWitness } from './reloadWitness'
import { nativeInputSource, nativeInputCliCleanup, registerNativeInputCleanup } from './nativeInput'
import { rendererEvalDeadline } from './rendererEvalDeadline'
import {
  rendererReloadError,
  serializeRendererError,
  restoreRendererError,
  type RendererError,
} from './rendererError'
import { RendererBarrier } from './rendererBarrier'
import { nodeFixtureRegistrationGuard } from './nodePathRegistry'

/**
 * Where the CLI is: `OBSIDIAN_CLI` when it is set, else the first of the places an install
 * puts it, else whatever `obsidian` the PATH finds. A fixed default that did not exist on the
 * machine read as "Obsidian is not running", and a suite skipped for that reason passes.
 */
const CLI =
  process.env.OBSIDIAN_CLI ??
  ['/usr/local/bin/obsidian', join(homedir(), '.local/bin/obsidian')].find((path) =>
    existsSync(path)
  ) ??
  'obsidian'

/**
 * Which vault to drive. Obsidian can have several windows open at once and the CLI
 * otherwise targets whichever is frontmost, which would make results depend on where the
 * user last clicked. Set OBSIDIAN_TEST_VAULT to pin the tests to one window.
 */
const TARGET_VAULT = process.env.OBSIDIAN_TEST_VAULT ?? ''

export class ObsidianUnavailableError extends Error {}

/**
 * What the CLI prints, with exit code 0, when the window is there but the app inside it is
 * still loading — right after `emulateMobile` or a plugin reload, its commands are not yet
 * registered. Parsed as a result, it failed whichever probe came next with "not valid JSON".
 */
const NOT_READY = /^Error: Command "[^"]+" not found/

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * The longest one CLI call may block for, whatever its caller asked for.
 *
 * Every call here is synchronous, so while it waits the test worker cannot answer the runner —
 * and the runner gives up on a worker after 60 s without an answer ("Timeout calling
 * onTaskUpdate"), ending the whole tier with most of its files never run. A call the app never
 * answered used to wait out its own allowance, fifteen minutes for a group read. Nothing the
 * app is asked takes more than seconds; one that has not answered in this long is not going to.
 */
const CALL_CEILING_MS = 45_000
const EVAL_PROCESS = join(dirname(fileURLToPath(import.meta.url)), 'obsidianEvalProcess.mjs')

class CliNoAnswerError extends Error {}
const rendererBarrier = new RendererBarrier({ now: () => Date.now(), pause: sleepSync })

/** Opt-in only: arbitrary evals, reloads and native input must never be replayed. */
function run(
  args: string[],
  timeoutMs = CALL_CEILING_MS,
  idempotent = false,
  vault = TARGET_VAULT,
  reply?: string,
  readOnly = false
): string {
  timeoutMs = Math.min(timeoutMs, CALL_CEILING_MS)
  if (args[0] === 'plugin:reload') {
    reloadPluginInVault(
      args.find((arg) => arg.startsWith('id='))?.slice(3) ?? 'abele',
      vault,
      timeoutMs
    )
    return 'ok'
  }
  if (onPhone()) return runOnPhone(args, timeoutMs, readOnly)
  const attempts = idempotent ? 3 : 1
  for (let attempt = 1; attempt <= attempts; attempt++) {
    // Even all three lost answers must leave the synchronous worker below its 60 s ceiling.
    const allowance = idempotent ? Math.min(timeoutMs, attempt === 1 ? 30_000 : 10_000) : timeoutMs
    try {
      return runReady(args, allowance, vault, reply)
    } catch (error) {
      if (!(error instanceof CliNoAnswerError)) throw error
      if (attempt === attempts)
        throw new CliNoAnswerError(
          `${error.message} (${attempt} attempt${attempt === 1 ? '' : 's'}; ${idempotent ? 'idempotent retry exhausted' : 'not retried'})`,
          { cause: error }
        )
    }
  }
  throw new Error('unreachable CLI attempt')
}

function runReady(args: string[], timeoutMs: number, vault: string, reply?: string): string {
  const deadline = Date.now() + timeoutMs
  rendererBarrier.wait(vault, timeoutMs)
  for (;;) {
    // What is left of the one allowance: waiting for the app to get ready counts against it.
    const output = runOnce(args, Math.max(1_000, deadline - Date.now()), vault, reply)
    if (!NOT_READY.test(output)) return output
    if (Date.now() > deadline)
      throw new Error(`obsidian ${args[0]}: the app never got ready: ${output}`)
    sleepSync(500)
  }
}

/**
 * What the CLI costs this file: every desktop call, timed from spawn to answer, so a run shows
 * whether the two process spawns per call or the app itself is where the time goes. Read by
 * the setup file at the end of each file (`cliCost`).
 */
const cliCalls: number[] = []

/** Calls made so far by this file, their total and the cheapest (the bare spawn cost). */
export function cliCost(): { calls: number; totalMs: number; minMs: number; medianMs: number } {
  const sorted = [...cliCalls].sort((a, b) => a - b)
  return {
    calls: sorted.length,
    totalMs: Math.round(sorted.reduce((sum, ms) => sum + ms, 0)),
    minMs: Math.round(sorted[0] ?? 0),
    medianMs: Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0),
  }
}

function runOnce(
  args: string[],
  timeoutMs: number,
  vault: string,
  reply?: string,
  control = false
): string {
  const started = performance.now()
  try {
    return runOnceUntimed(args, timeoutMs, vault, reply, control)
  } finally {
    cliCalls.push(performance.now() - started)
  }
}

function runOnceUntimed(
  args: string[],
  timeoutMs: number,
  vault: string,
  reply?: string,
  control = false
): string {
  // `vault=` MUST precede the command. Passed after it the CLI ignores it without an error
  // and runs against whichever window is frontmost, so the tests would silently measure
  // whatever vault the user happened to be looking at.
  const fullArgs = vault ? [`vault=${vault}`, ...args] : [...args]
  if (reply !== undefined && !control) {
    // The page must reject an unresolved await before the transport kills the CLI. This
    // wraps the existing request once; a timeout never starts the action a second time.
    const index = fullArgs.findIndex((arg) => arg.startsWith('code='))
    const expression = fullArgs[index]?.slice(5)
    const pageTimeout = Math.max(1, timeoutMs - Math.min(1_500, timeoutMs / 5))
    const pageDeadline = Date.now() + pageTimeout
    if (expression !== undefined)
      fullArgs[index] =
        `code=(${rendererEvalDeadline.toString()})(() => (${expression}), Math.max(1, ${pageDeadline} - Date.now()), 'eval').catch(error => JSON.stringify({ __abeleReply: ${JSON.stringify(reply)}, __abeleError: (${serializeRendererError.toString()})(error) }))`
  }
  try {
    // SIGKILL, not the default SIGTERM: a CLI call that never gets its answer from the app
    // ignores SIGTERM, and the timeout then stopped nothing — the whole run hung on it.
    if (reply === undefined)
      return execFileSync(CLI, fullArgs, {
        encoding: 'utf8',
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024 * 1024,
      }).trim()
    const framed = reply !== undefined
    const executable = framed ? process.execPath : CLI
    const command = framed
      ? [EVAL_PROCESS, CLI, reply, String(Date.now() + timeoutMs), ...fullArgs]
      : fullArgs
    const options: SpawnSyncOptionsWithStringEncoding & { detached: boolean } = {
      encoding: 'utf8',
      detached: framed && process.platform !== 'win32',
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024 * 1024,
    }
    const result = spawnSync(executable, command, options)
    // A proxy killed at the outer deadline must not leave its CLI child running. The running
    // Obsidian app is a different process group and is never touched.
    if (framed && result.pid > 0 && process.platform !== 'win32') {
      try {
        process.kill(-result.pid, 'SIGKILL')
      } catch {
        /* the group already exited */
      }
    }
    if (result.error || result.status !== 0) {
      throw Object.assign(result.error ?? new Error('CLI process failed'), {
        stdout: result.stdout,
        stderr: result.stderr,
        signal: result.status === 124 ? 'SIGKILL' : result.signal,
        code:
          result.status === 124
            ? 'ETIMEDOUT'
            : (result.error as NodeJS.ErrnoException | undefined)?.code,
      })
    }
    return result.stdout.trim()
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      stderr?: string
      stdout?: string
      signal?: string | null
    }
    if (err.code === 'ENOENT') {
      throw new ObsidianUnavailableError(`Obsidian CLI not found at ${CLI}`)
    }
    if (err.signal === 'SIGKILL' && err.code === 'ETIMEDOUT') {
      const stdout = String(err.stdout ?? '')
      const stderr = String(err.stderr ?? '')
      // Distinguish a missing renderer reply from a CLI process that printed its reply but
      // never exited. Do not include the output itself: an eval can return device credentials.
      const diagnostics = JSON.stringify({
        stdoutBytes: Buffer.byteLength(stdout),
        stderrBytes: Buffer.byteLength(stderr),
        responsePrinted: stdout.includes('=>'),
      })
      throw new CliNoAnswerError(
        `obsidian ${args[0]} gave no answer in ${timeoutMs} ms and was killed [vault=${vault || 'front'}]; ${diagnostics}; ${rendererDiagnostics(vault)}`,
        // Process errors carry raw output and spawn arguments. Preserve only error fields.
        {
          cause: restoreRendererError(serializeRendererError(error), args[0], vault, 'CLI process'),
        }
      )
    }
    const detail = (err.stderr || err.stdout || err.message || '').toString().trim()
    throw new Error(
      `obsidian ${fullArgs.join(' ')} [vault=${vault || 'front'}] failed: ${detail}`,
      { cause: restoreRendererError(serializeRendererError(error), args[0], vault, 'CLI process') }
    )
  }
}

/** A separate bounded read after a lost reply. Never resend the original expression. */
function rendererDiagnostics(vault: string): string {
  const code = `JSON.stringify({window: document.title, readyState: document.readyState,
    visibility: document.visibilityState,
    modals: [...document.querySelectorAll('.modal')].map(m => ({title: m.querySelector('.modal-title')?.textContent?.slice(0,100) ?? '', classes: m.className})),
    errors: window.__abeleEvalErrors ?? []})`
  try {
    const output = execFileSync(
      CLI,
      [...(vault ? [`vault=${vault}`] : []), 'eval', `code=${code}`],
      {
        encoding: 'utf8',
        timeout: 1_500,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024,
      }
    )
    // Include only a parsed diagnostic response, never incidental output from the CLI.
    const evidence = JSON.parse(answerOf(output)) as Record<string, unknown>
    return `renderer diagnostics: ${JSON.stringify(evidence)}`
  } catch {
    return 'renderer diagnostics unavailable within 1500 ms (renderer or CLI unresponsive)'
  }
}

/**
 * The CLI commands the tier uses, answered on a phone from inside its page; the ones that only
 * a desktop has — the DevTools protocol, the CLI's console capture — say so (`DesktopOnlyError`).
 */
function runOnPhone(args: string[], timeoutMs: number, readOnly = false): string {
  const [command, ...rest] = args
  switch (command) {
    case 'vault': {
      const name = phoneEval('app.vault.getName()', timeoutMs)
      if (!name.startsWith('=> '))
        throw new ObsidianUnavailableError(`no vault open on the phone: ${name}`)
      return `name\t${name.slice(3)}`
    }
    case 'eval':
      return phoneEval(rest[0].replace(/^code=/, ''), timeoutMs, {
        idempotent: readOnly,
        step: readOnly ? 'read' : 'eval',
      })
    case 'plugin:reload': {
      const id = (rest[0] ?? 'id=abele').replace(/^id=/, '')
      return phoneEval(
        `(async () => { await app.plugins.disablePlugin(${JSON.stringify(id)}); await app.plugins.enablePlugin(${JSON.stringify(id)}); return 'ok' })()`,
        timeoutMs
      )
    }
    default:
      return desktopOnly(`obsidian ${command}`)
  }
}

function evalReply<T>(
  output: string,
  id: string,
  vault = TARGET_VAULT
): { value: T; hasValue: boolean; logs: string } {
  for (const match of output.matchAll(/(?:^|\n)=> /g)) {
    let reply: {
      __abeleReply?: string
      __abeleError?: RendererError | string
      hasValue: boolean
      value: T
    }
    try {
      reply = JSON.parse(output.slice(match.index! + match[0].length).trim())
    } catch {
      /* only a completed reply with the nonce is a result */
      continue
    }
    if (reply?.__abeleReply === id) {
      if (reply.__abeleError) throw restoreRendererError(reply.__abeleError, 'eval', vault)
      return { ...reply, logs: output.slice(0, match.index).trim() }
    }
  }
  throw new Error(`Could not parse eval result as JSON: ${output.slice(0, 400)}`)
}

/** All entry points catch inside the page, before either CLI can stringify a throw. */
function rendererReply(code: string, id: string, raw: boolean): string {
  return `(async () => {
    try {
      const value = await window.eval(${JSON.stringify(code)})
      const rendered = ${raw ? "value === undefined ? null : value === null ? 'null' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)" : 'value'}
      return JSON.stringify({ __abeleReply: ${JSON.stringify(id)}, hasValue: value !== undefined, value: rendered })
    } catch (error) {
      return JSON.stringify({ __abeleReply: ${JSON.stringify(id)}, __abeleError: (${serializeRendererError.toString()})(error) })
    }
  })()`
}

/** The CLI pinned to one vault's window, by name, whatever `OBSIDIAN_TEST_VAULT` says. */
export interface VaultCli {
  /** The vault every call goes to, which is what `vault=` takes. */
  readonly name: string
  /** A command with its arguments, `vault=` put where it belongs. */
  run(args: string[], timeoutMs?: number): string
  /** Evaluates an expression and returns its `=> …` payload as text. */
  evalRaw(code: string, timeoutMs?: number): string
  /**
   * Evaluates an expression, awaits it, and parses the result as JSON.
   *
   * Everything is awaited, promise or not: much of what a test asks the app for is
   * asynchronous, and a promise stringifies to `{}`.
   */
  evalAwait<T>(expression: string, timeoutMs?: number): T
  /** For credential-bearing setup: failures never retain expression, raw output or cause. */
  evalAwaitPrivate<T>(expression: string, timeoutMs?: number): T
}

/**
 * The same calls as the rest of this module, against a vault named here rather than in the
 * environment — for a suite that opens a vault of its own beside the one the tier drives.
 * Every call keeps the tier's ceiling and its "not ready yet" retry.
 */
export function vaultCli(name: string): VaultCli {
  const cli: VaultCli = {
    name,
    run: (args, timeoutMs) => run(args, timeoutMs, false, name),
    evalRaw: (code, timeoutMs) => {
      const id = randomBytes(16).toString('hex')
      const wrapped = rendererReply(nativeInputSource(code), id, true)
      const output = run(['eval', `code=${wrapped}`], timeoutMs, false, name, id)
      const reply = evalReply<string>(output, id, name)
      if (reply.hasValue && /^Error:/.test(reply.value)) throw new Error(reply.value)
      return reply.hasValue ? reply.value : reply.logs || '(no output)'
    },
    evalAwaitPrivate: <T>(expression: string, timeoutMs?: number): T => {
      try {
        return cli.evalAwait<T>(expression, timeoutMs)
      } catch (error) {
        if (error instanceof PhoneEvalTimeoutError) throw error
        throw new Error('Sensitive Obsidian setup evaluation failed; diagnostic payload suppressed')
      }
    },
    evalAwait: <T>(expression: string, timeoutMs?: number): T => {
      const id = randomBytes(16).toString('hex')
      const wrapped = rendererReply(nativeInputSource(expression), id, false)
      const output = run(['eval', `code=${wrapped}`], timeoutMs, false, name, id)
      const reply = evalReply<T>(output, id, name)
      if (!reply.hasValue) throw new Error('Could not parse eval result as JSON: undefined')
      return reply.value
    },
  }
  return cli
}

/** A CLI command with its arguments, as they are passed — `dev:cdp`, say. */
const cleanupNativeCli = () => {
  evalRaw(nativeInputCliCleanup(), 15_000)
}
export const runCli = (args: string[], timeoutMs?: number): string => {
  // Enabling capture is a state setter; a lost acknowledgement cannot repeat a user action.
  if (args.length === 2 && args[0] === 'dev:debug' && args[1] === 'on')
    return run(args, timeoutMs, true)
  const method = args.find((arg) => arg.startsWith('method='))?.slice(7)
  if (args[0] === 'dev:cdp' && method?.startsWith('Input.')) {
    registerNativeInputCleanup(cleanupNativeCli)
    const params = JSON.parse(args.find((arg) => arg.startsWith('params='))?.slice(7) ?? '{}')
    return evalRaw(
      nativeInputSource(
        `(${rendererEvalDeadline.toString()})(async () => {
      const api = require('@electron/remote').getCurrentWebContents().debugger
      if (!api.isAttached()) api.attach('1.3')
      return await nativeInputCommand(api, ${JSON.stringify(method)}, ${JSON.stringify(params)})
    }, 7_000, ${JSON.stringify(`${method} ${String(params.type ?? '')}`)})`,
        undefined,
        5_000,
        true
      ),
      timeoutMs
    )
  }
  return run(args, timeoutMs)
}

/** Native input can queue behind other windows. Poll its job asynchronously so
 * admission spends the caller's budget, never a synchronous CLI allowance. */
export async function runCliAsync(args: string[], timeoutMs?: number): Promise<string> {
  const method = args.find((arg) => arg.startsWith('method='))?.slice(7)
  if (args[0] !== 'dev:cdp' || !method?.startsWith('Input.')) return runCli(args, timeoutMs)
  registerNativeInputCleanup(cleanupNativeCli)
  const params = JSON.parse(args.find((arg) => arg.startsWith('params='))?.slice(7) ?? '{}')
  return evalLong(
    nativeInputSource(
      `(async () => {
    const api = require('@electron/remote').getCurrentWebContents().debugger
    if (!api.isAttached()) api.attach('1.3')
    return await nativeInputCommand(api, ${JSON.stringify(method)}, ${JSON.stringify(params)})
  })()`,
      undefined,
      Math.min(5_000, timeoutMs ?? 5_000),
      true
    ),
    getCurrentTest()?.timeout || 180_000
  )
}

/** True when the CLI exists and a vault is currently open. Explicit runs wait or fail. */
export function isObsidianRunning(): boolean {
  if (process.env.ABELE_E2E_EXPLICIT !== '1') return obsidianUnavailableReason() === null
  const deadline = Date.now() + 20_000
  let reason: string | null
  do {
    reason = obsidianUnavailableReason()
    if (reason === null) return true
    if (reason.startsWith('Obsidian CLI not found')) break
    if (Date.now() >= deadline) break
    sleepSync(Math.min(500, deadline - Date.now()))
  } while (Date.now() < deadline)
  throw new Error(`Obsidian did not become available for the explicit e2e run: ${reason}`)
}

/**
 * Why there is no Obsidian to drive, or null when there is — for a skip message that says
 * what to fix rather than guessing at it.
 */
export function obsidianUnavailableReason(): string | null {
  try {
    run(['vault'], 15_000, true)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** Name of the vault Obsidian currently has open. */
export function activeVaultName(): string {
  const output = run(['vault'], 15_000, true)
  const line = output.split('\n').find((l) => l.startsWith('name'))
  return line ? line.split('\t').slice(1).join('\t').trim() : ''
}

/** Number of files the open vault reports. */
export function activeVaultFileCount(): number {
  return evalJson<number>('app.vault.getFiles().length')
}

/**
 * Evaluates an expression in the app and returns its raw `=> …` payload as text.
 *
 * `timeoutMs` is capped at `CALL_CEILING_MS`: a multi-second stall is measured, a call that
 * never answers fails its test rather than the whole tier.
 */
export function evalRaw(code: string, timeoutMs?: number): string {
  return evalRawFramed(code, timeoutMs, false)
}

/** Only reads and absolute setters/cleanup that remain safe if the first call ran.
 * Thrown renderer errors fail with evidence; only lost transport answers retry.
 */
export function evalRawIdempotent(code: string, timeoutMs?: number): string {
  return evalRawFramed(code, timeoutMs, true)
}

function evalRawFramed(
  code: string,
  timeoutMs: number | undefined,
  idempotent: boolean,
  readOnly = false
): string {
  // Synchronous probes own an explicit call budget, including native-input admission.
  // Do not impose the wrapper's shorter default on a longer caller.
  code = nativeInputSource(code, undefined, undefined, false, timeoutMs ?? 30_000)
  const id = randomBytes(16).toString('hex')
  const wrapped = rendererReply(code, id, true)
  const output = run(['eval', `code=${wrapped}`], timeoutMs, idempotent, TARGET_VAULT, id, readOnly)
  const reply = evalReply<string>(output, id)
  if (!idempotent && reply.hasValue && /^Error:/.test(reply.value)) throw new Error(reply.value)
  return reply.hasValue ? reply.value : reply.logs || '(no output)'
}

/**
 * The answer in what the CLI printed for an `eval`: the line that starts with `=>` and what
 * follows it. The page's console messages from while the eval ran come first, and one of them
 * can hold an arrow of its own — Obsidian logging a command it received, the code of an arrow
 * function in it — which, read as the answer, handed a test half of someone's script.
 */
export function answerOf(output: string): string {
  const marker = /^=>/m.exec(output)
  return marker ? output.slice(marker.index + 2).trim() : output
}

/**
 * `evalRaw` for a script that runs long — a probe walking through every dialog. It is started in
 * the page and polled with backoff, so the worker is never blocked for longer than one short
 * call: a call that blocks it past a minute ends the whole run ("Timeout calling onTaskUpdate"),
 * and a single call is cut at `CALL_CEILING_MS` — the phone probe, walking every dialog of the
 * plugin, took longer than that on the desktop too.
 */
export async function evalLong(code: string, timeoutMs = 180_000): Promise<string> {
  const task = getCurrentTest()
  const bodyDeadline = (task?.meta as { nativeInputDeadline?: number } | undefined)
    ?.nativeInputDeadline
  if (bodyDeadline !== undefined)
    timeoutMs = Math.max(0, Math.min(timeoutMs, bodyDeadline - Date.now()))
  else if (task?.result?.startTime && task.timeout > 0)
    timeoutMs = Math.max(0, Math.min(timeoutMs, task.result.startTime + task.timeout - Date.now()))
  code = nativeInputSource(code)
  const phone = onPhone()
  // Choose the ID before sending the launch. A lost reply can then retry the same job,
  // never the action it contains (a tap, a write, or an async generator's next step).
  const id = 'job' + Date.now() + Math.random().toString(36).slice(2)
  // The transport owns the one bounded retry budget for this idempotent launch.
  let cleanupAttempted = false
  const cancelJob = () => {
    try {
      evalRawIdempotent(
        `(() => {
          const job = (window.__e2eJobs || {})[${JSON.stringify(id)}]
          if (!job) return 'absent'
          if (job.done) { delete window.__e2eJobs[${JSON.stringify(id)}]; return 'removed' }
          job.cancelled = true
          job.cancel()
          delete window.__e2eJobs[${JSON.stringify(id)}]
          window.__abeleRendererDirty = 'long job ' + ${JSON.stringify(id)} + ' cancelled without completion acknowledgement'
          return 'cancelled; renderer requires reload'
        })()`,
        5_000
      )
      cleanupAttempted = true
    } catch (error) {
      console.warn('Eval job cleanup failed', String(error))
    }
  }
  // Cancellation cannot wait for the next poll: the input lane may become free first.
  const signal = task?.context?.signal
  signal?.addEventListener('abort', cancelJob, { once: true })
  try {
    signal?.throwIfAborted()
    const launched = evalRawIdempotent(
      `(() => {
      const id = ${JSON.stringify(id)}
      const jobs = (window.__e2eJobs = window.__e2eJobs || {})
      if (jobs[id]) return id
      ${phone ? `;(${phoneLifecycle.toString()})(window, 'long job start');` : ''}
      const controller = new AbortController()
      const evalSignal = controller.signal
      // The polling clock bounds active work. Admission owns its FIFO wait budget;
      // cancellation below still fences input when this job is abandoned.
      const job = jobs[id] = { done: false, cancelled: false, cancel: () => controller.abort() }
      // Native probes report only time queued behind another window's input.
      // Keep it live during an acquire, rather than charging the whole wait at release.
      const setLongScriptQueueTime = (read) => Object.defineProperty(job, 'queuedMs', {
        enumerable: true, get: read
      })
      // Started from a timer, after this call has answered: begun in a microtask it could run
      // on before the answer went out, and the call waited for the script it was only to start.
      new Promise((ready) => setTimeout(ready, 0))
        .then(() => { evalSignal.throwIfAborted(); return (${code}) })
        .then(
          (v) => {
            if (job.cancelled) { job.done = true; return }
            try { job.out = v === undefined ? '(no output)' : '=> ' + (typeof v === 'string' ? v : JSON.stringify(v, null, 2)) }
            catch (error) { job.error = (${serializeRendererError.toString()})(error) }
            finally { job.done = true }
          },
          (e) => { job.done = true; if (job.cancelled) return; job.error = (${serializeRendererError.toString()})(e) }
        )
      return id
    })()`,
      30_000
    )
    if (launched.startsWith('Error:')) throw new Error(`Could not launch eval job: ${launched}`)
    const deadline = Date.now() + timeoutMs
    let pollMs = 50
    for (;;) {
      signal?.throwIfAborted()
      await pauseAsync(pollMs)
      signal?.throwIfAborted()
      pollMs = Math.min(1000, pollMs * 2)
      // Reading must not delete the result: the reply itself may be lost.
      const job = evalJsonIdempotent<{
        done: boolean
        out?: string
        error?: RendererError
        queuedMs?: number
      } | null>(`(window.__e2eJobs || {})[${JSON.stringify(id)}] ?? null`, 30_000)
      // Gone with the page: something in the script reloaded it.
      if (!job) {
        let evidence = ''
        if (phone) {
          try {
            evidence = JSON.stringify(
              evalJsonIdempotent<unknown>(
                `(() => {
              const snapshot = (${phoneLifecycle.toString()})(window).snapshot()
              const withAge = row => row && { ...row, actionAgeMs: Math.max(0, Date.now() - row.actionAt) }
              return { storageAvailable: snapshot.storageAvailable,
                previous: withAge(snapshot.previous), current: withAge(snapshot.current) }
            })()`,
                2_000
              )
            )
          } catch {
            evidence = 'unavailable'
          }
        }
        throw rendererReloadError(
          'page reloaded during long script: the job was lost' +
            (phone ? '; phone lifecycle: ' + evidence : '')
        )
      }
      if (job.done) {
        // Acknowledge only after the worker has the answer. Cleanup is idempotent, and a
        // lost cleanup reply is not a failed probe; the page already has its result.
        cleanupAttempted = true
        try {
          evalRawIdempotent(
            `(() => { delete (window.__e2eJobs || {})[${JSON.stringify(id)}]; return 'removed' })()`,
            5_000
          )
        } catch (error) {
          if (!/gave no answer/.test(String(error))) throw error
        }
        if (job.error) throw restoreRendererError(job.error, `evalLong ${id}`, TARGET_VAULT)
        const out = job.out ?? ''
        assertPhoneTransport(out)
        if (out.startsWith('Error: ')) throw new Error(out.slice(7))
        return out.startsWith('=> ') ? out.slice(3) : out
      }
      const queuedMs = job.queuedMs ?? 0
      if (!Number.isFinite(queuedMs) || queuedMs < 0)
        throw new Error('Invalid native input queue time')
      if (Date.now() - queuedMs > deadline)
        throw new Error(`the script did not finish in ${timeoutMs} ms`)
    }
  } finally {
    signal?.removeEventListener('abort', cancelJob)
    if (!cleanupAttempted) cancelJob()
  }
}

/**
 * Evaluates an expression and parses the result as JSON.
 *
 * The expression is wrapped in `JSON.stringify` inside the app rather than parsed from the
 * CLI's own formatting, so objects survive the round trip intact instead of arriving as
 * `[object Object]`.
 */
export function evalJson<T>(expression: string, timeoutMs?: number): T {
  const wrapped = `JSON.stringify((() => { return (${expression}) })())`
  return parseEvalJson<T>(evalRaw(wrapped, timeoutMs))
}

export function evalJsonIdempotent<T>(expression: string, timeoutMs?: number): T {
  const wrapped = `JSON.stringify((() => { return (${expression}) })())`
  return parseEvalJson<T>(
    evalRawFramed(wrapped, timeoutMs, true, phoneReadOnlyAllowlist(expression))
  )
}

/** Only these inspected expressions may run again after a new phone page loads. */
export function phoneReadOnlyAllowlist(expression: string): boolean {
  if (
    expression === 'typeof window.__abeleTest !== "undefined"' ||
    expression === 'app.isMobile' ||
    expression === '[window.innerWidth, window.innerHeight]'
  )
    return true
  return /^\(window\.__e2eJobs \|\| \{\}\)\["job[\w.-]+"\] \?\? null$/.test(expression)
}

function parseEvalJson<T>(raw: string): T {
  const unquoted = raw.replace(/^'(.*)'$/s, '$1').replace(/^"(.*)"$/s, '$1')
  try {
    return JSON.parse(unquoted) as T
  } catch {
    throw new Error(`Could not parse eval result as JSON: ${raw.slice(0, 400)}`)
  }
}

/** True when the development build's test API is present in the running app. */
export function hasTestApi(): boolean {
  if (process.env.ABELE_E2E_EXPLICIT === '1') {
    const deadline = Date.now() + 20_000
    let last = 'API absent'
    do {
      try {
        if (evalJsonIdempotent<boolean>('typeof window.__abeleTest !== "undefined"', 5_000))
          return true
        last = 'API absent'
      } catch (error) {
        last = error instanceof Error ? error.message : String(error)
      }
      if (Date.now() >= deadline) break
      sleepSync(Math.min(500, deadline - Date.now()))
    } while (Date.now() < deadline)
    throw new Error(`The e2e test API did not become available for the explicit run: ${last}`)
  }
  try {
    return evalJsonIdempotent<boolean>('typeof window.__abeleTest !== "undefined"', 30_000)
  } catch {
    return false
  }
}

/** Readiness is bounded, and a lost answer is not diagnosed as a missing development build. */
export async function waitForTestApi(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let last = 'API absent'
  do {
    try {
      if (evalJsonIdempotent<boolean>('typeof window.__abeleTest !== "undefined"', 10_000)) return
      last = 'API absent'
    } catch (error) {
      if (!(error instanceof CliNoAnswerError)) throw error
      last = error.message
    }
    if (Date.now() >= deadline) break
    await pauseAsync(500)
  } while (Date.now() < deadline)
  throw new Error(
    `The e2e test API did not settle in ${timeoutMs} ms: ${last}. ` +
      (last === 'API absent' ? 'The e2e vault needs a development build with the test API.' : '')
  )
}

export function reloadPlugin(id = 'abele'): void {
  reloadPluginInVault(id, TARGET_VAULT)
}

/** Control probes bypass a dirty/invalid old context; test programs never do. */
function rendererControl<T>(code: string, vault: string, timeoutMs: number, idempotent = false): T {
  const id = randomBytes(16).toString('hex')
  const wrapped = rendererReply(code, id, false)
  const deadline = Date.now() + timeoutMs
  for (let attempt = 1; ; attempt++) {
    try {
      const output = onPhone()
        ? runOnPhone(['eval', `code=${wrapped}`], Math.max(1, deadline - Date.now()), idempotent)
        : runOnce(['eval', `code=${wrapped}`], Math.max(1, deadline - Date.now()), vault, id, true)
      return evalReply<T>(output, id, vault).value
    } catch (error) {
      if (!(error instanceof CliNoAnswerError)) throw error
      if (!idempotent || attempt === 3 || Date.now() >= deadline)
        throw new CliNoAnswerError(
          `${error.message} (${attempt} attempt${attempt === 1 ? '' : 's'}; ${idempotent ? 'idempotent retry exhausted' : 'not retried'})`,
          { cause: error }
        )
    }
  }
}

function reloadPluginInVault(id: string, vault: string, timeoutMs = CALL_CEILING_MS): void {
  const deadline = Date.now() + Math.min(timeoutMs, CALL_CEILING_MS)
  const allowance = () => Math.max(1, Math.min(5_000, deadline - Date.now()))
  const requestId = randomBytes(16).toString('hex')
  const before = rendererControl<{ generation: number; vault: string }>(
    '({ generation: performance.timeOrigin, vault: app.vault.getName() })',
    vault,
    allowance()
  )
  let requestError: unknown
  // Return before unload starts: plugin shutdown can detach the CLI command's handler.
  // Store the old API reference so a stale truthy __abeleTest can never satisfy readiness.
  try {
    rendererControl(
      `(() => {
    const oldApi = window.__abeleTest
    const state = window.__abelePluginReload = { id: ${JSON.stringify(requestId)}, done: false, error: null, stage: 'plugin reload: disable' }
    setTimeout(async () => {
      try {
        await app.plugins.disablePlugin(${JSON.stringify(id)})
        state.stage = 'plugin reload: enable'
        await app.plugins.enablePlugin(${JSON.stringify(id)})
        state.done = ${JSON.stringify(id)} !== 'abele' || (!!window.__abeleTest && window.__abeleTest !== oldApi)
      } catch (error) { state.error = (${serializeRendererError.toString()})(error) }
    }, 0)
    return performance.timeOrigin
  })()`,
      vault,
      allowance()
    )
  } catch (error) {
    requestError = error
  }
  const barrierMs = Math.max(1, Math.min(40_000, deadline - Date.now()))
  rendererBarrier.invalidate(
    vault,
    `plugin reload ${id} request=${requestId}`,
    (remaining) =>
      rendererControl<boolean>(
        `(() => {
      const state = window.__abelePluginReload
      if (state?.id === ${JSON.stringify(requestId)} && state.error) throw Object.assign(new Error(state.error.message), state.error)
      const ready = app.vault.getName() === ${JSON.stringify(before.vault)} && !!app.workspace.layoutReady && !!window.__abeleTest && !window.__abeleRendererDirty &&
        (performance.timeOrigin !== ${before.generation} || (state?.id === ${JSON.stringify(requestId)} && state.done))
      if (!ready) throw new Error('Plugin readiness handshake: ' + JSON.stringify({
        vault: app.vault.getName(), generation: performance.timeOrigin, apiReady: !!window.__abeleTest,
        layoutReady: !!app.workspace.layoutReady, requestId: state?.id, done: state?.done, stage: state?.stage, dirty: window.__abeleRendererDirty
      }))
      return true
    })()`,
        vault,
        Math.min(2_000, remaining)
      ),
    (remaining) => {
      rendererControl(
        `(() => { setTimeout(() => location.reload(), 50); return true })()`,
        vault,
        Math.min(2_000, remaining)
      )
    },
    barrierMs
  )
  try {
    rendererBarrier.wait(vault, barrierMs)
  } catch (error) {
    throw new Error(
      `Plugin reload [vault=${vault || 'front'}] failed; request: ${String(requestError ?? 'acknowledged')}; ${String(error)}`,
      { cause: error }
    )
  }
}

export function enableDebugCapture(): void {
  runCli(['dev:debug', 'on'], 30_000)
}

export function consoleMessages(limit = 50): string {
  return run(['dev:console', `limit=${limit}`], 30_000)
}

export function capturedErrors(): string {
  return run(['dev:errors'], 30_000)
}

/**
 * The window the tier drives sits behind whatever the person is working in, and Chromium
 * throttles a background window: ten 100 ms timeouts took two minutes, a probe waiting on
 * them timed out, and a layout read after a resize was a frame stale. Switched off for the
 * run and back on after it — left off, a window nobody looks at keeps burning a core.
 */
export function setBackgroundThrottling(on: boolean): void {
  // A phone's app is in front, on a screen that stays awake: nothing to throttle.
  if (onPhone()) return
  const code = `(() => { require('@electron/remote').getCurrentWebContents().setBackgroundThrottling(${on}); return 'ok' })()`
  evalRawIdempotent(code, 30_000)
}

/**
 * How many frames a second the driven window draws. Throttling off keeps its timers running, but
 * a window nobody can see — the Mac's screen locked, above all — is drawn once or twice a second,
 * and every input sent through the DevTools protocol waits for a frame: a tap held 60 ms reaches
 * the page as a one-second long press, a mouse held at the page's edge moves once a second. The
 * tests that time gestures then fail in ways that look like bugs (2026-09-26: six book tests).
 */
export function framesPerSecond(): number {
  const raw = evalRaw(
    `(async () => {
      let frames = 0
      const start = performance.now()
      await Promise.race([
        new Promise((done) => {
          const tick = () => { frames++; if (performance.now() - start < 500) requestAnimationFrame(tick); else done() }
          requestAnimationFrame(tick)
        }),
        new Promise((done) => setTimeout(done, 1500)),
      ])
      return String(Math.round(frames * 1000 / Math.max(500, performance.now() - start)))
    })()`,
    30_000
  )
  return Number(raw.replace(/^['"]|['"]$/g, ''))
}

/**
 * Makes the driven window's page behave as if it had the keyboard focus, whichever window really
 * has it. Only one window of the app can, and it is rarely this one: another vault's window, the
 * person's own, a second run's. Without it a field focused in the page gets no `focus` event
 * and a phone's toolbar for the field never comes up (2026-09-26, `noteField` on a phone,
 * failing in every window but the one in front). Survives a reload; switched off after the run.
 */
export function setFocusEmulation(on: boolean): void {
  // The phone's app is the one in front and has the focus for real.
  if (onPhone()) return
  run(
    ['dev:cdp', 'method=Emulation.setFocusEmulationEnabled', `params={"enabled":${on}}`],
    30_000,
    true
  )
}

/**
 * Obsidian's menus drawn in the page, as on Windows, Linux and a phone, rather than by macOS.
 * On a Mac Obsidian takes an unset "Native menus" for on, and every `Menu` then opens as the
 * system's own popup: nothing of it is in the page, so a test can neither see nor pick its items,
 * and a window that is not in front (a pool vault's, always) does not show it at all. The
 * setting is the vault's own, so only the driven window is touched; it is kept in the fixture.
 */
export function useDomMenus(): void {
  evalRawIdempotent(
    `(() => { if (app.vault.getConfig('nativeMenus') !== false) app.vault.setConfig('nativeMenus', false); return 'ok' })()`,
    30_000
  )
}

/**
 * Gets a window that is not being drawn drawn again, where it can be.
 *
 * Throttling off keeps a window drawing while nobody can see it, the Mac's screen locked or
 * asleep — but only a page that was showing when that happened. A page loaded while it lasts,
 * after a reload, starts hidden and stays so, at a frame or two a second, whatever the throttling
 * says, until the window is shown again (2026-09-27: every reload after the screen went off left
 * its window unable to draw, and a mermaid diagram waiting to be scrolled to was never drawn).
 * Shown without taking the focus, it is drawn again at once. Only a window that draws too few
 * frames is touched: showing puts it in front of the other windows.
 */
export function wakeWindow(): void {
  if (onPhone() || framesPerSecond() >= 15) return
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().showInactive(); return 'ok' })()`,
    30_000
  )
  sleepSync(500)
}

/** Stops the run with the reason when the window is not being drawn: see `framesPerSecond`. */
export function assertWindowDrawn(): void {
  wakeWindow()
  const fps = framesPerSecond()
  if (fps < 15)
    throw new Error(
      `The Obsidian window draws ${fps} frames a second: the screen is locked or the window is ` +
        'hidden, and gestures sent to it arrive a second late. Unlock the screen and run again.'
    )
}

/**
 * Closes settings windows this vault's window left open. A probe that failed half way, or an
 * app reload under `emulateMobile`, leaves one behind; the next probe then finds two windows
 * called "Settings" and measures whichever comes first. Only popouts of the driven window are
 * touched, told by the vault name in the title — another vault's window, and whatever its owner
 * has open, is not ours.
 *
 * With no popout left in the workspace, any other window of the vault goes too. Obsidian closes a
 * popout whose last tab is gone on the next frame, and a window nobody can see — the screen
 * locked — gets none: the popout stays open, empty and hidden, through the rest of the tier
 * (2026-09-27, "Other" and "Gallery" from the popout widget test).
 */
export function closeStrayWindows(): number {
  // A phone has one window; settings is a dialog in it.
  if (onPhone())
    return evalJsonIdempotent<number>(
      `(() => { try { app.setting.close() } catch {} return 0 })()`,
      30_000
    )
  return evalJsonIdempotent<number>(
    `(() => {
      const remote = require('@electron/remote')
      const main = remote.getCurrentWindow()
      try { app.setting.close() } catch {}
      let closed = 0
      for (const w of remote.BrowserWindow.getAllWindows()) {
        if (w.id === main.id || w.isDestroyed()) continue
        // Obsidian titles a popout after its vault: "Settings - <vault> - Obsidian 1.x".
        try {
          const title = w.getTitle()
          const ours = title.includes(' - ' + app.vault.getName() + ' - ')
          const orphan = ours && app.workspace.floatingSplit.children.length === 0
          if ((ours && title.startsWith('Settings')) || orphan) {
            w.destroy()
            closed++
          }
        } catch (error) {
          // The app may finish closing a popout after enumeration or the first liveness check.
          if (!w.isDestroyed()) throw error
        }
      }
      return closed
    })()`,
    30_000
  )
}

/** Resolve the known document owner, or a settings popout while it is being recreated. This function is
 * also injected into browser scripts, so it only uses its arguments and standard globals.
 * Supply `current` only when the settings document belongs to that window.
 */
export async function waitForLiveWindow<T extends { isDestroyed(): boolean; getTitle(): string }>(
  windows: () => T[],
  vault: string,
  timeoutMs = 5_000,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  current?: () => T
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  do {
    // Mobile Settings lives in the main document. A surviving desktop popout can still
    // have a matching title without painting that document, so its title must not win.
    const active = current?.()
    if (active && !active.isDestroyed()) return active
    for (const window of windows()) {
      if (window.isDestroyed()) continue
      try {
        const title = window.getTitle()
        if (title.startsWith(`Settings - ${vault} - `) && !window.isDestroyed()) return window
      } catch (error) {
        if (!window.isDestroyed()) throw error
      }
    }
    if (Date.now() >= deadline) break
    await pause(Math.min(100, deadline - Date.now()))
  } while (Date.now() < deadline)
  throw new Error(`No live Settings window for ${vault} appeared within ${timeoutMs} ms`)
}

/**
 * Puts every note tab of the driven window, pop-outs included, back in the editor (live
 * preview), at the note it shows. A tab keeps the mode it was left in, and the lists under a note
 * live in the editor only: a file that left a tab in reading view handed the next one an editor
 * hidden behind it, still holding the lists of the note it showed before. Tabs not yet drawn
 * carry their mode in their saved state, which is where it is changed for them too.
 */
export function notesInEditor(): number {
  const out = evalRawIdempotent(
    `(async () => {
      let changed = 0
      for (const leaf of app.workspace.getLeavesOfType('markdown')) {
        const vs = leaf.getViewState()
        if (vs.state?.mode !== 'preview') continue
        await leaf.setViewState({ ...vs, state: { ...vs.state, mode: 'source', source: false } })
        changed++
      }
      return changed
    })()`,
    30_000
  )
  return Number(out) || 0
}

/**
 * Waits until Obsidian has resolved every note's links. After an app reload — which every
 * `emulateMobile` switch is — the link index fills in over several seconds while the
 * metadata is already there, so a file running right after one saw a group of 442 notes as 6.
 * And until the workspace's layout is ready too: the plugin is back, and the test API with it,
 * before the layout is, and a file opening a tab in that moment was told "No tab group found".
 */
export function waitForLinkIndex(timeoutMs = 120_000): void {
  const deadline = Date.now() + timeoutMs
  let idleSince = 0
  let repaired = false
  for (;;) {
    const repair = !repaired && idleSince > 0 && Date.now() - idleSince >= 5000
    const read = repair ? evalJson : evalJsonIdempotent
    const state = read<ReturnType<typeof linkIndexReadiness>>(
      `(${linkIndexReadiness.toString()})(app, ${repair})`,
      30_000
    )
    if (state.ready) return
    if (repair && state.idle) repaired = true
    idleSince = state.idle ? idleSince || Date.now() : 0
    if (Date.now() > deadline)
      throw new Error('Obsidian did not finish resolving links in time ' + JSON.stringify(state))
    sleepSync(1000)
  }
}

/**
 * Where Obsidian keeps "emulate a phone": one `localStorage` key, read once as a window starts.
 * `localStorage` is shared by every window of the app, so a phone switched on in one vault's
 * window came up as a phone in any other window that reloaded while it was set — another test
 * run's, or the person's own — and switching it off anywhere turned a phone back into a desktop
 * on its next reload (2026-09-26, two runs side by side in two vaults).
 */
const MOBILE_KEY = 'EmulateMobile'
/** What this window wants, kept in its own `sessionStorage`, which survives a reload. */
const MOBILE_WISH = 'abele-e2e-mobile'
/** Held from writing the shared key until the reloaded window has read it: one reload at a time. */
const RELOAD_LOCK = join(tmpdir(), 'abele-e2e-reload.lock')
/** Only for an abandoned acquisition that died before recording its live owner. */
const RELOAD_LOCK_STALE_MS = 120_000

const pauseAsync = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function takeReloadLock(): Promise<void> {
  const deadline = Date.now() + 5 * 60_000
  for (;;) {
    try {
      mkdirSync(RELOAD_LOCK)
      writeFileSync(join(RELOAD_LOCK, String(process.pid)), '')
      return
    } catch {
      try {
        // A slow CLI retry must not let another window steal the shared-key lock.
        const owners = readdirSync(RELOAD_LOCK)
        if (owners.length === 1 && /^\d+$/.test(owners[0])) {
          try {
            process.kill(Number(owners[0]), 0)
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
              unlinkSync(join(RELOAD_LOCK, owners[0]))
              rmdirSync(RELOAD_LOCK)
            }
          }
        } else if (
          !owners.length &&
          Date.now() - statSync(RELOAD_LOCK).mtimeMs > RELOAD_LOCK_STALE_MS
        )
          rmdirSync(RELOAD_LOCK)
      } catch {
        // Gone in between: the next attempt takes it.
      }
      if (Date.now() > deadline) throw new Error(`${RELOAD_LOCK} was not released in 5 minutes`)
      await pauseAsync(250)
    }
  }
}

/**
 * Reloads the driven window and waits for the plugin to be back, as a phone, a desktop, or —
 * given anything else — whatever the window was. `how` takes what the tests used to evaluate
 * themselves: `app.emulateMobile(true)`, `app.emulateMobile(false)`, `location.reload()`.
 *
 * Every reload in the tier comes through here, so the shared key is only ever set for the few
 * seconds one window takes to start, under a lock across runs, and taken away again after: a
 * window's phone or desktop is its own, whoever else reloads.
 */
export async function reloadApp(
  how = 'location.reload()',
  launch: typeof evalRaw = evalRaw
): Promise<void> {
  const entry = /^abele-e2e:enterPhone\((\d+),(\d+)\)$/.exec(how)
  if (entry) return enterPhone(Number(entry[1]), Number(entry[2]))
  if (onPhone()) return reloadPhone()
  const asked = /emulateMobile\((true|false)\)/.exec(how)?.[1]
  if (asked === 'true') skipCoveredEmulation()
  // Leaving a phone this file never entered: nothing to reload, and its cases run again.
  if (asked === 'false' && emulationSkipped && !evalJsonIdempotent<boolean>('app.isMobile')) {
    emulationSkipped = false
    return
  }
  if (asked === 'true') rememberDesktop()
  await reloadWindow(asked, launch)
  if (asked === 'false') putDesktopBack()
}

let emulationSkipped = false
let fileSource: [string, string] | undefined

/**
 * Whether this file asked for an emulated phone the real one covers (`skipCoveredEmulation`) and
 * has not left it since: its cases from there on were written for the phone layout, and would
 * run in the desktop one instead. The setup file skips them, with the same reason.
 */
export const insideCoveredPhone = (): boolean => emulationSkipped

/** Skips entering the emulated phone where the real phone in this batch checks the same. */
function skipCoveredEmulation(): void {
  const path = expect.getState().testPath
  if (path && fileSource?.[0] !== path) fileSource = [path, readFileSync(path, 'utf8')]
  if (!emulationCovered(path, fileSource?.[1] ?? '')) return
  emulationSkipped = true
  throw new EmulationCoveredError()
}

/**
 * Turns this window into a phone of the given size with one reload: the window is made that size
 * first, so the app starts already at a phone's width. It used to take three — `emulateMobile`,
 * a resize with a fixed sleep, and a second reload for the app to pick the new width up.
 *
 * The desktop size is recorded before the resize (`rememberDesktop`), so leaving the phone with
 * `reloadApp('app.emulateMobile(false)')` puts the real one back. On a real phone it is just the
 * reload that `reloadApp` gives a phone.
 */
export async function enterPhone(width = 390, height = 844): Promise<void> {
  if (onPhone()) return reloadPhone()
  skipCoveredEmulation()
  rememberDesktop()
  setContentSize(width, height)
  await reloadWindow('true')
  // The viewport is checked once, so a window that refused the size fails here, not as a layout.
  let viewport: [number, number] = [0, 0]
  for (const deadline = Date.now() + 10_000; ; ) {
    viewport = evalJsonIdempotent<[number, number]>('[window.innerWidth, window.innerHeight]')
    if (viewport[0] === width && viewport[1] === height) return
    if (Date.now() > deadline) break
    await pauseAsync(100)
  }
  throw new Error(`the phone window is ${viewport.join('×')}, not ${width}×${height}`)
}

/**
 * `enterPhone` as something `reloadApp` takes, for a file whose own reload wrapper does more
 * after the reload (a debugger attached, throttling off): `reload(phoneEntry(390, 844))`.
 */
export const phoneEntry = (width = 390, height = 844): string =>
  `abele-e2e:enterPhone(${Math.round(width)},${Math.round(height)})`

/**
 * The window's desktop size, kept on disk from the moment a file turns it into a phone until it
 * is a desktop again at that size.
 *
 * Every phone file resized the window to 390×844 and put it back in its own `afterAll`, from a
 * size it had read in `beforeAll`. A run killed half way never got there, and neither did one
 * whose `afterAll` failed before the resize — and the next file then read 390×844 as the size
 * to go back to, so the window stayed a phone for good (2026-09-29, pool windows found at phone
 * size by several runs). Kept here, the size outlives the run that wrote it: `reloadApp` puts it
 * back whenever the window leaves the phone, and `restoreDesktopWindow` at the start and end of
 * every run puts back whatever a dead run left.
 */
const desktopRecord = () =>
  join(tmpdir(), `abele-e2e-desktop-${(TARGET_VAULT || 'front').replace(/[^\w.-]/g, '_')}.json`)

const contentSize = (): [number, number] =>
  evalJsonIdempotent<[number, number]>(
    `require('@electron/remote').getCurrentWindow().getContentSize()`
  )

const setContentSize = (width: number, height: number): void => {
  evalRawIdempotent(
    `(() => { const remote = require('@electron/remote'); remote.getCurrentWebContents().setZoomFactor(1); remote.getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
}

/** Narrower than any desktop window a file drives, wider than any phone or tablet it plays. */
const PHONE_SIZED = 900
/** For a window found as a phone with no record of what it was: a desktop that fits a laptop. */
const DEFAULT_DESKTOP: [number, number] = [1280, 800]

function rememberDesktop(): void {
  // The first record stands: a second phone in the same run must not take the first one's size.
  if (existsSync(desktopRecord())) return
  const [width, height] = contentSize()
  const size =
    evalJsonIdempotent<boolean>('app.isMobile') || width < PHONE_SIZED
      ? DEFAULT_DESKTOP
      : [width, height]
  writeFileSync(desktopRecord(), JSON.stringify(size))
}

function putDesktopBack(): void {
  if (!existsSync(desktopRecord())) return
  const [width, height] = JSON.parse(readFileSync(desktopRecord(), 'utf8')) as [number, number]
  setContentSize(width, height)
  rmSync(desktopRecord(), { force: true })
}

/**
 * Puts the window back to a desktop at its desktop size, if a run before this one left it a
 * phone or at a phone's size. For the start and the end of a run; a no-op on a real phone.
 */
export async function restoreDesktopWindow(): Promise<void> {
  if (onPhone()) return
  if (evalJsonIdempotent<boolean>('app.isMobile')) {
    rememberDesktop()
    await reloadWindow('false')
  }
  if (!existsSync(desktopRecord()) && contentSize()[0] < PHONE_SIZED)
    writeFileSync(desktopRecord(), JSON.stringify(DEFAULT_DESKTOP))
  putDesktopBack()
}

const RELOAD_REQUEST = 'abele-e2e-reload-request'

function readReloadWitness(): ReloadWitness {
  return evalJsonIdempotent<ReloadWitness>(
    `({ owner: app.vault.getName() + ':' + require('@electron/remote').getCurrentWindow().id,
      generation: performance.timeOrigin, requestId: sessionStorage.getItem('${RELOAD_REQUEST}'),
      mobile: !!app.isMobile, apiReady: !!window.__abeleTest, layoutReady: !!app.workspace.layoutReady })`,
    10_000
  )
}

function invalidateRenderer(before: ReloadWitness, requestId: string, mobile: boolean): void {
  rendererBarrier.invalidate(
    TARGET_VAULT,
    `window reload request=${requestId}`,
    (remaining) =>
      rendererControl<boolean>(
        `(() => {
      const owner = app.vault.getName() + ':' + require('@electron/remote').getCurrentWindow().id
      const ready = owner === ${JSON.stringify(before.owner)} && performance.timeOrigin !== ${before.generation} &&
        sessionStorage.getItem('${RELOAD_REQUEST}') === ${JSON.stringify(requestId)} &&
        !!app.workspace.layoutReady && !!window.__abeleTest
      if (!ready) throw new Error('Window readiness handshake: ' + JSON.stringify({
        owner, generation: performance.timeOrigin, requestId: sessionStorage.getItem('${RELOAD_REQUEST}'),
        apiReady: !!window.__abeleTest, layoutReady: !!app.workspace.layoutReady,
        startupSteps: performance.getEntriesByType('measure')
          .filter(entry => entry.name.startsWith('abele:start:'))
          .slice(-5).map(entry => ({ name: entry.name, endMs: Math.round(entry.startTime + entry.duration) }))
      }))
      return true
    })()`,
        TARGET_VAULT,
        Math.min(2_000, remaining)
      ),
    (remaining) => {
      rendererControl(
        `(() => {
        const owner = app.vault.getName() + ':' + require('@electron/remote').getCurrentWindow().id
        return (${recoverReload.toString()})(${JSON.stringify(before)}, {
          owner, generation: performance.timeOrigin
        }, () => {
          sessionStorage.setItem('${MOBILE_WISH}', ${JSON.stringify(mobile ? '1' : '')})
          if (${mobile}) localStorage.setItem('${MOBILE_KEY}', '1')
          else localStorage.removeItem('${MOBILE_KEY}')
          sessionStorage.setItem('${RELOAD_REQUEST}', ${JSON.stringify(requestId)})
          setTimeout(() => location.reload(), 50)
        })
      })()`,
        TARGET_VAULT,
        Math.min(2_000, remaining)
      )
    },
    40_000
  )
}

/** Close and reopen only the explicitly selected vault in the running application.
 * Other lanes can replace their own windows independently. The pool lease belongs to the caller.
 * Reuse the reload lock because emulation state is shared across renderers. */
export async function reopenVaultWindow(): Promise<void> {
  if (onPhone()) desktopOnly('vault window reopen')
  if (!TARGET_VAULT) throw new Error('Vault window reopen requires OBSIDIAN_TEST_VAULT')
  await takeReloadLock()
  const uri = 'obsidian://open?vault=' + encodeURIComponent(TARGET_VAULT)
  const open = (timeoutMs = 15_000): void => {
    const command =
      process.platform === 'darwin'
        ? 'open'
        : process.platform === 'win32'
          ? 'rundll32.exe'
          : 'xdg-open'
    const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', uri] : [uri]
    execFileSync(command, args, { timeout: timeoutMs, stdio: 'pipe' })
  }
  let closed = false
  let reopened = false
  let openRequested = false
  try {
    closeStrayWindows()
    const inspect = () =>
      evalJsonIdempotent<{
        vault: string
        windowId: number
        contentsId: number
        generation: number
        mainPid: number
        hasOtherWindow: boolean
      }>(`(() => {
      const remote = require('@electron/remote'), current = remote.getCurrentWindow()
      return { vault: app.vault.getName(), windowId: current.id, contentsId: current.webContents.id,
        generation: performance.timeOrigin, mainPid: remote.getGlobal('process').pid,
        hasOtherWindow: remote.BrowserWindow.getAllWindows().some(win => win.id !== current.id && !win.isDestroyed()) }
    })()`)

    const before = inspect()
    if (before.vault !== TARGET_VAULT)
      throw new Error('Refusing to close an unselected vault: ' + JSON.stringify(before))
    const neighborDeadline = Date.now() + 5000
    let current = before
    while (!current.hasOtherWindow && Date.now() < neighborDeadline) {
      await pauseAsync(100)
      current = inspect()
      if (
        current.vault !== TARGET_VAULT ||
        current.windowId !== before.windowId ||
        current.contentsId !== before.contentsId ||
        current.generation !== before.generation ||
        current.mainPid !== before.mainPid
      )
        throw new Error('Vault window changed while waiting for another window')
    }
    if (!current.hasOtherWindow)
      throw new Error('Refusing to close the application’s last window: ' + JSON.stringify(current))
    evalRawIdempotent(
      '(async () => { await app.workspace.requestSaveLayout.run(); return true })()'
    )
    evalRaw(`(() => {
      const remote = require('@electron/remote'), current = remote.getCurrentWindow()
      if (app.vault.getName() !== ${JSON.stringify(TARGET_VAULT)} || current.id !== ${before.windowId} ||
          current.webContents.id !== ${before.contentsId} || performance.timeOrigin !== ${before.generation} ||
          remote.getGlobal('process').pid !== ${before.mainPid}) throw new Error('Vault window changed before close')
      const hasNeighbor = () => remote.BrowserWindow.getAllWindows().some(win => win.id !== current.id && !win.isDestroyed())
      if (!hasNeighbor()) throw new Error('Refusing to close the application’s last window')
      setTimeout(() => {
        if (!current.isDestroyed() && hasNeighbor()) current.close()
      }, 50)
      return true
    })()`)
    closed = true
    const deadline = Date.now() + 60_000
    rendererBarrier.invalidate(
      TARGET_VAULT,
      'vault window reopen',
      (remaining) =>
        rendererControl<boolean>(
          `(() => {
        const remote = require('@electron/remote'), current = remote.getCurrentWindow()
        const ready = app.vault.getName() === ${JSON.stringify(TARGET_VAULT)} &&
          current.id !== ${before.windowId} && current.webContents.id !== ${before.contentsId} &&
          performance.timeOrigin !== ${before.generation} && !!app.workspace.layoutReady && !!window.__abeleTest
        if (!ready) throw new Error('Vault reopen handshake: ' + JSON.stringify({
          vault: app.vault.getName(), windowId: current.id, contentsId: current.webContents.id,
          generation: performance.timeOrigin, apiReady: !!window.__abeleTest, layoutReady: !!app.workspace.layoutReady
        }))
        return true
      })()`,
          TARGET_VAULT,
          Math.min(2_000, remaining)
        ),
      (remaining) => open(Math.min(15_000, remaining)),
      40_000
    )
    await pauseAsync(1000)
    openRequested = true
    open()
    rendererBarrier.wait(TARGET_VAULT, 40_000)
    let lastError: unknown
    while (Date.now() < deadline) {
      await pauseAsync(500)
      try {
        const after = evalJsonIdempotent<{
          vault: string
          windowId: number
          contentsId: number
          generation: number
          mainPid: number
          oldWindowPresent: boolean
          ready: boolean
        }>(
          `(() => {
          const remote = require('@electron/remote'), current = remote.getCurrentWindow()
          return { vault: app.vault.getName(), windowId: current.id, contentsId: current.webContents.id,
            generation: performance.timeOrigin, mainPid: remote.getGlobal('process').pid,
            oldWindowPresent: remote.BrowserWindow.getAllWindows().some(win => win.id === ${before.windowId} && !win.isDestroyed()),
            ready: !!window.__abeleTest && !!app.workspace.layoutReady }
        })()`,
          10000
        )
        if (after.vault !== TARGET_VAULT) throw new Error('Vault reopen reached a different vault')
        if (after.mainPid !== before.mainPid)
          throw new Error('Vault reopen changed the application process')
        if (
          after.ready &&
          after.windowId !== before.windowId &&
          after.contentsId !== before.contentsId &&
          after.generation !== before.generation &&
          !after.oldWindowPresent
        ) {
          console.info('[abele e2e] vault renderer restart', JSON.stringify({ before, after }))
          reopened = true
          setBackgroundThrottling(false)
          wakeWindow()
          waitForLinkIndex()
          return
        }
      } catch (error) {
        lastError = error
      }
    }
    throw new Error('Vault renderer did not close/reopen with a fresh context', {
      cause: lastError,
    })
  } finally {
    // Even a failed check leaves the leased vault available to the batch recovery path.
    try {
      if (closed && !reopened && !openRequested) open()
    } finally {
      unlinkSync(join(RELOAD_LOCK, String(process.pid)))
      rmdirSync(RELOAD_LOCK)
    }
  }
}

async function reloadWindow(
  asked: string | undefined,
  launch: typeof evalRaw = evalRaw
): Promise<void> {
  const asked0 = performance.now()
  await takeReloadLock()
  const locked = performance.now()
  const requestId = 'reload-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  let owner: string | undefined
  let failure: unknown
  let cleanupFailure: unknown
  try {
    // A just-detached fixture pane still exists in the debounced saved layout. Reloading
    // that layout resurrects it, even though the file's own teardown closed it correctly.
    evalRawIdempotent(
      `(async () => { await app.workspace.requestSaveLayout.run(); return 'saved' })()`,
      30_000
    )
    const before = readReloadWitness()
    owner = before.owner
    const mobile = asked === undefined ? before.mobile : asked === 'true'
    const outcome = await confirmReload(
      before,
      requestId,
      mobile,
      {
        request: () => {
          try {
            return launch(
              `(() => {
        const asked = ${asked === undefined ? 'null' : `'${asked === 'true' ? '1' : ''}'`}
        if (asked !== null) sessionStorage.setItem('${MOBILE_WISH}', asked)
        const wish = sessionStorage.getItem('${MOBILE_WISH}') ?? (app.isMobile ? '1' : '')
        if (wish) localStorage.setItem('${MOBILE_KEY}', '1')
        else localStorage.removeItem('${MOBILE_KEY}')
        sessionStorage.setItem('${RELOAD_REQUEST}', ${JSON.stringify(requestId)})
        setTimeout(() => location.reload(), 50)
        return ${JSON.stringify(requestId)}
      })()`,
              5_000
            ).replace(/^['"]|['"]$/g, '')
          } finally {
            invalidateRenderer(before, requestId, mobile)
          }
        },
        read: () => {
          rendererBarrier.wait(TARGET_VAULT, 40_000)
          return readReloadWitness()
        },
        pause: pauseAsync,
        now: Date.now,
      },
      60_000
    )
    // How long this window waited for other windows' reloads, and how long its own took.
    const timing = {
      lockWaitMs: Math.round(locked - asked0),
      reloadMs: Math.round(performance.now() - locked),
    }
    console.info('[abele e2e] reload witness', JSON.stringify({ before, ...outcome, timing }))
    if (!onPhone()) evalRaw(nodeFixtureRegistrationGuard())
  } catch (error) {
    failure = error
    throw error
  } finally {
    try {
      // Even a failed readiness gate must not leave phone emulation shared with other windows.
      if (owner) {
        const cleaned = rendererControl<string>(
          `(() => {
            const owner = app.vault.getName() + ':' + require('@electron/remote').getCurrentWindow().id
            if (owner !== ${JSON.stringify(owner)}) return 'foreign-owner-not-touched'
            localStorage.removeItem('${MOBILE_KEY}')
            if (sessionStorage.getItem('${RELOAD_REQUEST}') === ${JSON.stringify(requestId)}) sessionStorage.removeItem('${RELOAD_REQUEST}')
            return 'ok'
          })()`,
          TARGET_VAULT,
          30_000,
          true
        )
        if (cleaned.includes('foreign-owner-not-touched'))
          cleanupFailure = new Error('Reload cleanup refused a foreign window')
      }
    } catch (cleanupError) {
      // A later read failure cannot replace the primary uncertain-reload diagnosis.
      cleanupFailure = cleanupError
      if (failure)
        console.warn('[abele e2e] reload cleanup failed after primary error', cleanupError)
    } finally {
      unlinkSync(join(RELOAD_LOCK, String(process.pid)))
      rmdirSync(RELOAD_LOCK)
    }
  }
  if (cleanupFailure) throw cleanupFailure
  setBackgroundThrottling(false)
  wakeWindow()
}

/**
 * A reload on a phone: it is a phone already, so `emulateMobile(true|false)` is just a reload —
 * a desktop is not something a phone can become. Waits for the plugin, then puts back the page
 * side of the phone harness, which the reload took with it (`installPhoneHost`).
 */
async function reloadPhone(): Promise<void> {
  const key = 'abele-e2e-phone-reload'
  const requestId = 'reload-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  const read = () =>
    evalJsonIdempotent<ReloadWitness>(
      `({ owner: app.vault.getName(), generation: performance.timeOrigin,
      requestId: sessionStorage.getItem('${key}'), mobile: !!app.isMobile,
      apiReady: !!window.__abeleTest, layoutReady: !!app.workspace.layoutReady })`,
      10_000
    )
  const before = read()
  try {
    await confirmReload(
      before,
      requestId,
      true,
      {
        request: () =>
          evalRaw(
            `(() => {
      (${phoneLifecycle.toString()})(window, 'harness reload requested');
      sessionStorage.setItem('${key}', ${JSON.stringify(requestId)})
      setTimeout(() => location.reload(), 50)
      return ${JSON.stringify(requestId)}
    })()`,
            30_000
          ),
        read,
        now: Date.now,
        pause: pauseAsync,
      },
      90_000
    )
  } catch (reloadError) {
    // A native crash prompt has no app object to answer the witness. Restore the vault for
    // the next file, but keep this file's reload failure: its page state was lost.
    let hasApp = false
    try {
      hasApp = evalRawIdempotent('!!window.app', 10_000) === 'true'
    } catch {
      // The chooser has no page to evaluate.
    }
    if (!hasApp) {
      try {
        const opened = await driverAsync(['open-vault', PHONE_VAULT, '--timeout', '60'], 90_000)
        const deadline = Date.now() + 60_000
        let ready = false
        do {
          try {
            const state = read()
            if (
              state.owner === PHONE_VAULT &&
              state.generation !== before.generation &&
              state.mobile &&
              state.apiReady &&
              state.layoutReady
            ) {
              ready = true
              break
            }
          } catch {
            // The reopened page may still be loading.
          }
          if (Date.now() >= deadline) break
          await pauseAsync(Math.min(250, deadline - Date.now()))
        } while (Date.now() <= deadline)
        if (!ready) throw new Error('reopened vault did not become ready')
        installPhoneHost()
        console.warn(
          '[abele e2e] phone: vault did not finish opening after reload; recovered via open-vault',
          opened
        )
      } catch (recoveryError) {
        console.warn('[abele e2e] phone: vault recovery failed after reload', recoveryError)
      }
    }
    throw reloadError
  }
  installPhoneHost()
}
