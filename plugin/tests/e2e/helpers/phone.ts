import { rendererReloadError } from './rendererError'
/**
 * The real phone, for `E2E_TARGET=phone`. Everything goes through a phone driver: a command
 * on the machine running the tier, named by `ABELE_PHONE_DRIVER` (default `iphone`), which
 * this repository does not ship. docs/Testing.md lists what it has to answer:
 *
 * - `eval --envelope --timeout S <code>` — evaluate in Obsidian's page, print
 *   `{"type","value"}` or `{"thrown"}` as JSON;
 * - `tap X Y`, `swipe X1 Y1 X2 Y2`, `longpress X Y`, `type TEXT`, `pinch SCALE`,
 *   `alert [BUTTON]` — real touches on the screen, in the page's CSS pixels (the page fills the
 *   screen); `call /swipe JSON` accepts the same coordinates plus velocity for a measured pan;
 *   `orientation landscape|portrait` — the phone turned;
 * - `shot PATH` — a screenshot to a PNG file;
 * - `reverse PORT` — while it runs, 127.0.0.1:PORT on the phone reaches the same port here;
 * - `doctor` — one line per part, `OK`/`FAIL`, exit 0 when ready;
 * - `launch BUNDLE [--fresh]` — bring the app forward; `--fresh` starts a new process;
 * - `kill BUNDLE` — advertised in `--help`; terminate and confirm `{ok:true,state:1}`;
 *   `call /state {"bundle":"..."}` reads native foreground/background/process state;
 * - `press home` — send the foreground app to the real Home screen;
 * - `push-plugin DIR MANIFEST VAULT` — install a build into that vault on the phone.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { keyboardReady, typeWithEcho } from './keyboardReady'
import { phoneGestureDelivery, phonePages, phoneSurfaces } from './phoneGestureDelivery'
import { phoneLifecycle } from './phoneLifecycle'
import { dismissObstructingSystemAlert } from './nativeSheetCleanup'

export const DRIVER = process.env.ABELE_PHONE_DRIVER ?? 'iphone'

/** The vault on the phone the tier runs in: a copy of the fixture vault, never a real one. */
export const PHONE_VAULT = process.env.ABELE_PHONE_VAULT ?? 'abele-e2e'

export function driver(args: string[], timeoutMs = 60_000): string {
  if (
    ['tap', 'longpress', 'swipe', 'pinch'].includes(args[0] ?? '') ||
    (args[0] === 'call' && args[1] === '/swipe')
  )
    dismissObstructingSystemAlert((alertArgs) => rawDriver(alertArgs, 10_000))
  return rawDriver(args, timeoutMs)
}

function rawDriver(args: string[], timeoutMs: number): string {
  return execFileSync(DRIVER, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

/** A long native action must leave the test worker free to report progress. */
export function driverAsync(args: string[], timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      DRIVER,
      args,
      { encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr || error.message)))
        else resolve(stdout.trim())
      }
    )
  })
}
export function phoneHome(): void {
  driver(['press', 'home'], 30000)
}

/**
 * Evaluates `code` in Obsidian's page on the phone and prints the result the way the desktop
 * CLI's `eval` does, so `evalRaw` and everything built on it read both alike: a string as it
 * is, anything else as JSON, `undefined` as `(no output)`, a throw as `Error: <message>`.
 */
import { wasReloaded, type LoadIdentity as PhoneLoadIdentity } from './loadIdentity'
let caseIdentity: PhoneLoadIdentity | undefined
let recoveringPage = false
let caseReload: Error | undefined
const loadIdentity = `window.__abelePhoneLoadIdentity ||= {timeOrigin:performance.timeOrigin,loadId:Math.random().toString(36).slice(2)}`

/** A case owns one WebView load. Explicit fixture cleanup ends this ownership. */
export function beginPhoneCase(): void {
  if (caseReload) throw caseReload
  caseIdentity = undefined
  caseIdentity = JSON.parse(
    rawPhoneEval(
      `(()=>{(${phoneLifecycle.toString()})(window,'case-start');return (${loadIdentity})})()`,
      10000
    ).slice(3)
  ) as PhoneLoadIdentity
  console.debug('[phone-webview]', { event: 'case-start', ...caseIdentity, at: Date.now() })
}
export function endPhoneCase(): void {
  caseIdentity = undefined
  const verdict = caseReload
  caseReload = undefined
  if (verdict) throw verdict
}

export function phoneEval(
  code: string,
  timeoutMs: number,
  options: { idempotent?: boolean; step?: string; deadline?: number } = {}
): string {
  if (!caseIdentity) return rawPhoneEval(code, timeoutMs)
  const deadline = options.deadline ?? Date.now() + Math.min(timeoutMs, 45_000)
  const expected = caseIdentity
  const key = Math.random().toString(36).slice(2)
  // Cache the promise before running the action. A lost reply retries this same
  // job, never a second gesture/write, and a replacement page executes nothing.
  const wrapped = `(async()=>{
    const identity=${loadIdentity},expected=${JSON.stringify(expected)},key=${JSON.stringify(key)};
    const lifecycle=(${phoneLifecycle.toString()})(window);
    if((${wasReloaded.toString()})(expected,identity))return {identity,lifecycle:lifecycle.snapshot()};
    if(window.__abelePhoneEvalReply?.key!==key)window.__abelePhoneEvalReply={key,promise:Promise.resolve().then(async()=>{
      try{const value=await eval(${JSON.stringify(code)});return {type:typeof value,value}}
      catch(error){return {thrown:String(error?.message||error)}}
    })};
    return {identity,answer:await window.__abelePhoneEvalReply.promise};
  })()`
  let packet:
    | {
        identity: PhoneLoadIdentity
        lifecycle?: ReturnType<ReturnType<typeof phoneLifecycle>['snapshot']>
        answer?: { type?: string; value?: unknown; thrown?: string }
      }
    | undefined
  let failure: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      failure ??= new Error(`phone eval deadline expired during ${options.step ?? 'eval'}`)
      break
    }
    try {
      // Both synchronous attempts together stay below the worker heartbeat limit.
      const raw = rawPhoneEval(wrapped, Math.min(remaining, attempt ? 5_000 : 20_000), 0)
      if (!raw.startsWith('=> ')) throw new Error('phone driver transport: missing eval reply')
      packet = JSON.parse(raw.slice(3)) as typeof packet
      if (!packet?.identity) throw new Error('phone driver transport: missing load identity')
      break
    } catch (error) {
      failure = error
      if (attempt) break
      console.debug('[phone-webview]', { event: 'eval-retry', ...expected, at: Date.now() })
    }
  }
  if (!packet || wasReloaded(expected, packet.identity)) {
    const evidence = packet
      ? { before: expected, after: packet.identity, lifecycle: packet.lifecycle }
      : { before: expected, transport: String(failure) }
    const firstReload = !caseReload
    if (packet && firstReload)
      caseReload = rendererReloadError(
        `page reloaded during ${options.step ?? 'eval'}: ${JSON.stringify(evidence)}`
      )
    console.debug('[phone-webview]', {
      event: 'page-lost',
      step: options.step ?? 'eval',
      ...evidence,
      at: Date.now(),
    })
    if (recoveringPage)
      throw rendererReloadError(
        `page reloaded during host bridge installation: ${JSON.stringify(evidence)}`
      )
    // The replacement load may still be starting. Never send the action to it until
    // identity and the host bridge have both been established.
    if (process.env.ABELE_PHONE_HOST_PORT) {
      const replacement = waitForReplacement(expected, deadline)
      if (replacement) {
        if (firstReload)
          caseReload = rendererReloadError(
            `page reloaded during ${options.step ?? 'eval'}: ${JSON.stringify({
              before: expected,
              after: replacement.identity,
              lifecycle: replacement.lifecycle,
              memory: replacement.memory,
            })}`
          )
        recoveringPage = true
        try {
          caseIdentity = replacement.identity
          installPhoneHost(deadline)
        } finally {
          recoveringPage = false
        }
        console.debug('[phone-webview]', {
          event: 'page-recovered',
          step: options.step ?? 'eval',
          before: expected,
          after: replacement.identity,
          lifecycle: replacement.lifecycle,
          memory: replacement.memory,
          at: Date.now(),
        })
        if (options.idempotent) return phoneEval(code, timeoutMs, { step: options.step, deadline })
        throw caseReload
      }
    }
    if (!packet) throw failure
    throw rendererReloadError('Obsidian was reloaded during the case: ' + JSON.stringify(evidence))
  }
  const answer = packet!.answer
  if (!answer) throw new Error('phone driver transport: missing eval answer')
  if (answer.thrown !== undefined) {
    assertPhoneTransport(answer.thrown)
    return `Error: ${answer.thrown.replace(/^\w*Error: /, '')}`
  }
  if (answer.type === 'undefined') return '(no output)'
  return typeof answer.value === 'string'
    ? `=> ${answer.value}`
    : `=> ${JSON.stringify(answer.value, null, 2)}`
}

function waitForReplacement(
  expected: PhoneLoadIdentity,
  overallDeadline: number
):
  | {
      identity: PhoneLoadIdentity
      lifecycle?: unknown
      memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number }
    }
  | undefined {
  const deadline = Math.min(overallDeadline, Date.now() + 5_000)
  do {
    try {
      const remaining = deadline - Date.now()
      if (remaining <= 0) return undefined
      const raw = rawPhoneEval(
        `(()=>({identity:${loadIdentity},lifecycle:(${phoneLifecycle.toString()})(window).snapshot(),memory:performance.memory&&{usedJSHeapSize:performance.memory.usedJSHeapSize,totalJSHeapSize:performance.memory.totalJSHeapSize}}))()`,
        Math.min(2_000, remaining),
        0
      )
      if (raw.startsWith('=> ')) {
        const page = JSON.parse(raw.slice(3)) as ReturnType<typeof waitForReplacement> & {
          identity: PhoneLoadIdentity
        }
        if (page.identity && wasReloaded(expected, page.identity)) return page
      }
    } catch {
      // A new WebView has no eval endpoint until its page is ready.
    }
    const pause = Math.min(200, deadline - Date.now())
    if (pause > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause)
  } while (Date.now() < deadline)
  return undefined
}

export class PhoneEvalTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`the phone gave no answer in ${timeoutMs} ms`)
  }
}

function rawPhoneEval(code: string, timeoutMs: number, graceMs = 15000): string {
  let out: string
  try {
    out = driver(
      ['eval', '--envelope', '--timeout', String(Math.ceil(timeoutMs / 1000)), code],
      timeoutMs + graceMs
    )
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string; signal?: string }
    // Exit 3 is a throw in the page, reported on stdout; anything else is the transport.
    if (err.status === 3 && err.stdout) out = err.stdout.trim()
    else if (err.signal === 'SIGKILL') throw new PhoneEvalTimeoutError(timeoutMs)
    else throw new Error(`the phone driver failed: ${(err.stderr || err.stdout || '').trim()}`)
  }
  let r: { type?: string; value?: unknown; thrown?: string }
  try {
    r = JSON.parse(out)
  } catch {
    throw new Error(`phone driver transport: invalid eval envelope: ${out.slice(0, 400)}`)
  }
  if (r.thrown !== undefined) {
    assertPhoneTransport(r.thrown)
    return `Error: ${r.thrown.replace(/^\w*Error: /, '')}`
  }
  if (r.type === 'undefined') return '(no output)'
  if (typeof r.value === 'string') return `=> ${r.value}`
  return `=> ${JSON.stringify(r.value, null, 2)}`
}

/** Check a raw probe error before a feature's JSON parser, including polled job results. */
export function assertPhoneTransport(raw: string): void {
  if (/^(?:Error: )?Phone host transport \(/.test(raw)) throw new Error(raw.replace(/^Error: /, ''))
}

/** Default gestures stay unchanged; an explicit speed avoids inertia in displacement probes. */
export function swipeDriverArgs(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  velocity?: number,
  hold?: number
): string[] {
  return velocity === undefined && hold === undefined
    ? ['swipe', String(x1), String(y1), String(x2), String(y2)]
    : [
        'call',
        '/swipe',
        JSON.stringify({ x1, y1, x2, y2, velocity, ...(hold === undefined ? {} : { hold }) }),
      ]
}

/** Real touches, in CSS pixels of the page (which fills the phone's screen). */
export const tap = (x: number, y: number): void => void driver(['tap', String(x), String(y)])
export const longPress = (x: number, y: number): void =>
  void driver(['longpress', String(x), String(y)])
export const swipe = (x1: number, y1: number, x2: number, y2: number): void =>
  void driver(['swipe', String(x1), String(y1), String(x2), String(y2)])
/**
 * Types on the system keyboard into the focused field, once the keyboard is proven to take
 * input (`keyboardReady`), and the way its probes proved: the driver's own choice first, the
 * keyboard's keys when that way's probes go nowhere. `via` fixes the way.
 */
export function typeText(text: string, via?: 'focus' | 'keys'): void {
  const ready = phoneEval(
    `window.__e2eHost.ready(${JSON.stringify(via ?? null)}).then((path) => 'ready ' + (path ?? ''))`,
    30_000
  )
  if (!ready.startsWith('=> ready')) throw new Error('The phone keyboard is not ready: ' + ready)
  const path = ready.slice('=> ready '.length)
  phoneEval(
    `window.__abelePhoneLifecycle?.mark(${JSON.stringify(path === 'focus' ? 'type-focus' : path === 'keys' ? 'type-keys' : 'type-driver')})`,
    10000
  )
  // Which way the driver typed (the field's focus or the keyboard's keys), for a loss to be read.
  console.debug('[phone-type]', driver(['type', text, ...(path ? ['--via', path] : [])]))
}

/** The system or app dialog on screen: its text and buttons, or null when there is none. */
export function dialog(): { text: string[]; buttons: string[] } | null {
  const r = JSON.parse(driver(['alert'])) as {
    alert?: unknown
    text?: string[]
    buttons?: string[]
  }
  return r.alert === null ? null : { text: r.text ?? [], buttons: r.buttons ?? [] }
}
export const answerDialog = (button: string): void => void driver(['alert', button])

/** A picture of the phone's screen to `path`, its directory made first: the driver only writes. */
export const screenshot = (path: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  driver(['shot', path])
}

/**
 * Makes 127.0.0.1:`port` on the phone lead to the same port here, for a server a test starts
 * (a fake GitHub, a calendar feed), so the URL the plugin is given works on both devices.
 * Returns the function that closes it again, after an HTTP exchange from the page succeeds.
 * Upgrade-only proxies opt out of HTTP readiness and verify their own WebSocket handshake.
 * A fixture can rebind after a failed readiness window: at most three new ports,
 * each checked with a fresh window after the preceding forward has fully stopped.
 */
const tunnels = new Map<number, { stop: () => Promise<void> }>()
class PhonePortNotReady extends Error {}
class PhoneReverseExited extends PhonePortNotReady {}
export async function exposeToPhone(
  port: number,
  timeoutMs = 20000,
  httpReady = true,
  rebind?: (oldPort: number) => Promise<number>
): Promise<() => Promise<void>> {
  const attempted = new Set<number>()
  for (let changes = 0; ; changes++) {
    attempted.add(port)
    try {
      return await exposePhonePort(port, timeoutMs, httpReady)
    } catch (error) {
      if (!(error instanceof PhonePortNotReady) || !rebind || changes === 3) throw error
      // An early driver exit otherwise consumes all replacement ports in one outage.
      if (error instanceof PhoneReverseExited)
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(timeoutMs, 1000 * 2 ** changes))
        )
      const oldPort = port
      port = await rebind(oldPort)
      if (attempted.has(port)) throw new Error('Phone fixture rebind reused a failed port')
      console.debug('[phone-reverse]', { event: 'rebind', oldPort, newPort: port, at: Date.now() })
    }
  }
}

async function exposePhonePort(
  port: number,
  timeoutMs: number,
  httpReady: boolean
): Promise<() => Promise<void>> {
  while (tunnels.has(port)) await tunnels.get(port)!.stop()
  const child: ChildProcess = spawn(DRIVER, ['reverse', String(port)], { stdio: 'ignore' })
  console.debug('[phone-reverse]', { event: 'start', port, at: Date.now() })
  let stopping: Promise<void> | undefined
  const owner = {
    stop: (): Promise<void> => {
      if (stopping) return stopping
      stopping = new Promise<void>((resolve, reject) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve()
          return
        }
        const timer = setTimeout(() => reject(new Error('Phone reverse did not exit')), 10000)
        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
        child.kill()
      }).then(() => {
        if (tunnels.get(port) === owner) tunnels.delete(port)
        console.debug('[phone-reverse]', { event: 'stop', port, at: Date.now() })
      })
      return stopping
    },
  }
  tunnels.set(port, owner)
  const deadline = Date.now() + timeoutMs
  try {
    for (;;) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw new PhoneReverseExited('Phone reverse exited before readiness')
      const status = JSON.parse(driver(['status'])) as { reverse?: number[] }
      if (status.reverse?.includes(port)) {
        if (!httpReady) break
        // Registration only describes parked host sockets. Keep this process free to
        // serve the request too: some fixtures listen on the test worker's event loop.
        try {
          const result = JSON.parse(
            await driverAsync(
              [
                'eval',
                '--envelope',
                '--timeout',
                '5',
                `(async () => { let timer; try {
              const response = await Promise.race([
                requestUrl({url:'http://127.0.0.1:${port}/', throw:false, headers:{'Connection':'close','User-Agent':'sample-fixture'}}),
                new Promise(resolve => { timer = setTimeout(() => resolve(null), ${Math.max(1, Math.min(3000, deadline - Date.now() - 2000))}) })
              ])
              return !!response && response.status >= 100 && response.status <= 599
            } catch { return false } finally { clearTimeout(timer) } })()`,
              ],
              Math.max(1, Math.min(7000, deadline - Date.now()))
            )
          ) as { type?: string; value?: unknown }
          if (child.exitCode !== null || child.signalCode !== null)
            throw new PhoneReverseExited('Phone reverse exited before readiness')
          if (result.type === 'boolean' && result.value === true) {
            console.debug('[phone-reverse]', { event: 'ready', port, at: Date.now() })
            break
          }
        } catch (error) {
          if (error instanceof PhoneReverseExited) throw error
          // A route that cannot complete an HTTP exchange is not ready yet.
        }
      }
      if (Date.now() > deadline)
        throw new Error(`the phone did not open port ${port} back to this machine`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    return owner.stop
  } catch (error) {
    await owner.stop()
    if (error instanceof PhoneReverseExited) throw error
    throw new PhonePortNotReady(error instanceof Error ? error.message : 'Phone route failed')
  }
}

/** Inspect only membership; never return the driver's full device status. */
export function phoneReverseStatus(port: number): 'listed' | 'absent' | 'unavailable' {
  try {
    const status = JSON.parse(driver(['status'], 2000)) as { reverse?: number[] }
    return Array.isArray(status.reverse)
      ? status.reverse.includes(port)
        ? 'listed'
        : 'absent'
      : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** Retry authenticated route readiness; never preserve tokens or device snapshots in errors. */
export async function waitForPhoneRoute(
  probe: () => Promise<unknown>,
  timeoutMs = 30000,
  repairUpgrade?: (remainingMs: number) => Promise<void>
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let detail = 'no answer'
  let repaired = false
  do {
    try {
      await probe()
      return
    } catch (error) {
      // Listing a reverse proves ownership, not a working socket. Repair only the
      // fixture-owned pre-authentication transport, once, without extending its deadline.
      if (
        repairUpgrade &&
        !repaired &&
        Date.now() < deadline &&
        error instanceof Error &&
        Reflect.get(error, 'phoneRouteUpgradeClosed') === true
      ) {
        repaired = true
        try {
          await repairUpgrade(deadline - Date.now())
        } catch {
          // Driver failures may contain raw status; the readiness error stays scalar.
          throw new Error('Phone authenticated route readiness failed: owned reverse repair failed')
        }
      }
      detail = String((error as Error)?.message ?? error)
        .split('; observed')[0]
        .replace(/https?:\/\/[^\s]+/gi, '[address]')
        .replace(/Bearer\s+\S+/gi, '[credential]')
        .replace(/[A-Za-z0-9_+/-]{24,}/g, '[redacted]')
        .slice(0, 240)
    }
    if (Date.now() >= deadline) break
    await new Promise((resolve) => setTimeout(resolve, 200))
  } while (Date.now() < deadline)
  throw new Error('Phone authenticated route readiness failed: ' + detail)
}

/**
 * The page side of the harness on a phone: `window.__e2eHost`, which a probe running inside
 * the page calls for what only this machine can do — `shot(path)` saves a screenshot here,
 * `tap(x, y)`, `swipe(x1, y1, x2, y2)`, `longPress(x, y)`, `type(text, { via })`, `pinch(scale)`
 * touch the screen for real (`type` first waits for the keyboard: `ready(via)`), and `orientation('landscape' | 'portrait')` turns the phone. Each is a request to the host server `phoneHost.ts` runs, through a reversed port. A
 * reload takes it away, so `reloadApp` puts it back. Absent on the desktop, which is how a
 * probe tells the two apart.
 */
export function installPhoneHost(deadline?: number): void {
  const port = process.env.ABELE_PHONE_HOST_PORT
  if (!port)
    throw new Error('ABELE_PHONE_HOST_PORT is not set: the phone run did not start its host')
  const script = `(() => {
      // A request lost in the reversed port answers only when the phone gives up on it, after
      // 60 s — as long as a whole probe may take. Each is given its own deadline instead, so the
      // probe fails, or the picture is skipped, in time. The host logs what did arrive.
      const within = (ms, what, p) => Promise.race([p, new Promise((_, no) =>
        setTimeout(() => no(new Error('no answer from the host for ' + what + ' in ' + ms + ' ms')), ms))])
      const ask = (what, body, ms) => within(ms, what, requestUrl({ url: 'http://127.0.0.1:${port}/' + what,
          method: 'POST', contentType: 'application/json', body: JSON.stringify(body), throw: false }))
      const call = async (what, body) => {
        // Pictures and orientation setters are idempotent when the reversed-port reply
        // is lost. Never retry a touch: a delivered gesture would happen twice.
        try {
          let r
          // The host checks for system alerts for up to 10 s before driving a physical gesture.
          const gesture = ['tap', 'swipe', 'longpress', 'pinch'].includes(what)
          const deadline = what === 'shot' ? 20000 : what === 'type' ? 45000 : gesture ? 25000 : 15000
          try { r = await ask(what, body, deadline) } catch (error) {
            if (what !== 'shot' && what !== 'orientation') throw error
            r = await ask(what, body, 20000)
          }
          if (r.status !== 200) throw new Error('status ' + r.status + ': ' + r.text)
          return r.json
        } catch (error) {
          throw new Error('Phone host transport (' + what + '): ' + String(error && error.message || error))
        }
      }
      const phonePages = ${phonePages.toString()}
      const typingPage = () => {
        const pages = phonePages().filter(doc => doc.visibilityState === 'visible' && (doc.activeElement?.matches('input,textarea') || doc.activeElement?.isContentEditable))
        return pages.find(doc => doc.hasFocus()) ?? pages[0] ?? document
      }
      const keyboardReady = ${keyboardReady.toString()}
      const typeWithEcho = ${typeWithEcho.toString()}
      const phoneGestureDelivery = ${phoneGestureDelivery.toString()}
      window.__e2eHost = {
        surfaces: (${phoneSurfaces.toString()})(phonePages, window.app),
        // Answers where the picture went: see SHOTS in phoneHost.ts. A picture that could not
        // be taken does not stop what is being measured: it answers why, in place of a path.
        shot: (path) => call('shot', { path }).then((r) => r.path, (e) => 'no picture: ' + String(e && e.message)),
        tapLabel: label => call('tap-label', { label, menuLabels: window.__e2eHost.surfaces.nativeMenuLabels(label) }),
        // Native search mirrors each edit. A rename alert only updates its field on Save.
        // Neither one exposes a focused HTML control for the ordinary keyboard probe.
        typeNativeField: async (input, text) => {
          const alert = input.closest('.mod-native-alert .mod-file-rename')
          const search = window.app.nativeChrome?.searchField
          const current = search?.searches?.at(-1)
          if (!alert && current?.inputEl !== input) return false
          const waitFor = async test => {
            for (let i = 0; i < 100; i++) {
              if (test()) return
              await new Promise(resolve => setTimeout(resolve, 80))
            }
            throw Error('Native field did not settle')
          }
          const save = alert?.querySelector('button.mod-cta')?.textContent?.trim()
          if (alert && !save) throw Error('Missing rename alert action')
          if (!alert) {
            search.focus(input, { select: true })
            await waitFor(() => current.hasFocus)
          }
          await call('type', { text, via: 'keys' })
          if (save) await call('tap-label', { label: save })
          await waitFor(() => input.value === text && (!alert || !input.isConnected))
          return true
        },
        tap: (x, y, options = {}) => phoneGestureDelivery('tap', x, y,
          dy => call('tap', { x, y: y + dy }), phonePages(), undefined, options.receipt === 'click' ? 'click' : undefined,
          () => call('alert-check', {}), phonePages),
        swipe: (x1, y1, x2, y2, options = {}) => phoneGestureDelivery('swipe', x1, y1,
          dy => call('swipe', { x1, y1: y1 + dy, x2, y2: y2 + dy, velocity: options.velocity, hold: options.hold }),
          phonePages(), undefined, undefined, () => call('alert-check', {})),
        longPress: (x, y) => phoneGestureDelivery('longpress', x, y, dy => call('longpress', { x, y: y + dy }),
          phonePages(), undefined, undefined, () => call('alert-check', {})),
        // Resolves to the way the probes got through: the driver's own choice (null) or 'keys'.
        ready: (via) => keyboardReady((text, path) => call('type', { text, via: path }), via ? [via] : [null, 'keys'], undefined, undefined, typingPage()),
        type: async (text, options = {}) => {
          const page = typingPage()
          const via = await keyboardReady((probe, path) => call('type', { text: probe, via: path }),
            options.via ? [options.via] : [null, 'keys'], undefined, undefined, page)
          return typeWithEcho(text, (part) => call('type', { text: part, via }), undefined, page)
        },
        pinch: (scale) => phoneGestureDelivery('pinch', innerWidth / 2, innerHeight / 2,
          () => call('pinch', { scale }), phonePages(), undefined, undefined,
          () => call('alert-check', {})),
        orientation: (value) => call('orientation', { value }),
      }
      return 'ok'
    })()`
  if (recoveringPage && deadline !== undefined && Date.now() >= deadline)
    throw new Error('phone host bridge installation exceeded the eval deadline')
  const result = recoveringPage
    ? rawPhoneEval(
        script,
        Math.min(5_000, Math.max(1, (deadline ?? Date.now() + 5_000) - Date.now())),
        0
      )
    : phoneEval(script, 30_000)
  if (result !== '=> ok') throw new Error(`Phone host bridge installation failed: ${result}`)
}
