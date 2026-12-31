import { phoneMenu } from './nativeMenu'
/**
 * The machine side of a phone run, started once by `globalSetup`: the phone taken for the run
 * (a lock other users of the phone respect), a small HTTP server the page reaches through a
 * reversed port for screenshots and real touches (`installPhoneHost`), and the plugin build
 * installed in the phone's vault. See docs/Testing.md.
 */
import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { confirmReload, type ReloadWitness } from './reloadWitness'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { dismissObstructingSystemAlertAsync } from './nativeSheetCleanup'
import { shotPath } from './shots'
import { rebindFixtureListener } from './fixtureRebind'
import {
  DRIVER,
  PHONE_VAULT,
  driver,
  driverAsync,
  exposeToPhone,
  installPhoneHost,
  phoneEval,
  swipeDriverArgs,
} from './phone'

/**
 * The phone is one device: a run holds it from start to end, through the driver's lock
 * (`take`/`drop`), which everything else that drives the phone respects too — the driver waits
 * while someone else holds it. The lock is held under a name, `IPHONE_LOCK_OWNER`: every driver
 * command this run and its test files make carries it, and that is what makes the phone theirs.
 * A name set by whoever started the run (a batch or a session holding the phone already) is used
 * as it is, and the lock stays theirs: the run gives back only a lock it took itself. This
 * process's pid goes with the take, so a run that dies leaves the lock stale for the next user.
 */
let tookPhone = false

export function takePhone(who: string, waitMs = 30 * 60_000): void {
  const name = (process.env.IPHONE_LOCK_OWNER ||= `${who}-${process.pid}`.replace(/\s+/g, '-'))
  let verdict: string
  try {
    verdict = driver(['take', name, '--wait', '--pid', String(process.pid)], waitMs)
  } catch {
    throw new Error(
      `the phone stayed taken for ${waitMs / 60_000} minutes (${DRIVER} doctor says by whom)`
    )
  }
  tookPhone = verdict.split('\n').pop() === 'taken'
}

/** Gives the phone back, only when this run took it: a lock it found under its name is left. */
export function dropPhone(): void {
  if (!tookPhone) return
  tookPhone = false
  try {
    driver(['drop', process.env.IPHONE_LOCK_OWNER ?? ''])
  } catch {
    // Not ours any more (taken away as stale): nothing to give back.
  }
}

/** Stops the run with the driver's own report when any part the tier needs is down. */
export function assertPhoneReady(): void {
  const doctor = (): { out: string; ok: boolean } => {
    try {
      return {
        out: driver(['doctor'], 120_000),
        ok: true,
      }
    } catch (error) {
      return { out: String((error as { stdout?: string }).stdout ?? error), ok: false }
    }
  }
  let result = doctor()
  const failures = result.out.split('\n').filter((line) => line.startsWith('FAIL'))
  if (failures.length && failures.every((line) => /^FAIL\s+(?:vault|abele)\b/.test(line))) {
    const opened = driver(['open-vault', PHONE_VAULT, '--timeout', '60'], 90_000)
    console.info('[abele e2e] phone: open-vault recovery', opened)
    result = doctor()
  }
  // The plugin's own line is what the run is about to fix by installing its build.
  const failing = result.out
    .split('\n')
    .filter((line) => line.startsWith('FAIL') && !/^FAIL\s+abele\b/.test(line))
  if (failing.length || (!result.ok && !result.out.includes('FAIL')))
    throw new Error(`The phone is not ready (${DRIVER} doctor, run ${process.pid}):\n${result.out}`)
}

/**
 * Builds the plugin the way `build:test` does (the test API included) into a scratch
 * directory and installs it in the phone's vault; `ABELE_PHONE_BUILD` names a build directory
 * to install instead. Then reloads Obsidian and waits for exactly that version.
 */
export async function installBuild(pluginDir: string): Promise<string> {
  const manifestPath = resolve(pluginDir, '..', 'manifest.json')
  const version = (JSON.parse(readFileSync(manifestPath, 'utf8')) as { version: string }).version
  let dir = process.env.ABELE_PHONE_BUILD
  let scratch = ''
  if (!dir) {
    scratch = dir = mkdtempSync(join(tmpdir(), 'abele-phone-build-'))
    execFileSync(
      'npx',
      ['vite', 'build', '--mode', 'development', '--outDir', dir, '--emptyOutDir'],
      {
        cwd: pluginDir,
        stdio: 'ignore',
        timeout: 10 * 60_000,
      }
    )
  }
  const hashes = Object.fromEntries(
    [
      ['main.js', join(dir, 'main.js')],
      ['styles.css', join(dir, existsSync(join(dir, 'main.css')) ? 'main.css' : 'styles.css')],
      ['manifest.json', manifestPath],
    ].map(([name, path]) => [name, createHash('sha256').update(readFileSync(path)).digest('hex')])
  )
  try {
    // Version alone cannot identify a development build. Require both installed bytes and
    // the API object of the generation that loaded these bytes on this very vault.
    let matches = false
    try {
      matches =
        phoneEval(
          `(async () => {
        if (app.vault.getName() !== ${JSON.stringify(PHONE_VAULT)} || !window.__abeleTest || app.plugins?.loadingPluginId) return false
        const hashes = ${JSON.stringify(hashes)}
        const loaded = window.__e2eInstalledBuild
        if (!loaded || loaded.apiRef?.deref() !== window.__abeleTest || loaded.generation !== (window.__e2ePageGeneration ??= performance.timeOrigin) ||
          JSON.stringify(loaded.hashes) !== JSON.stringify(hashes)) return false
        for (const [name, expected] of Object.entries(hashes)) {
          const bytes = await app.vault.adapter.readBinary(app.vault.configDir + '/plugins/abele/' + name)
          const digest = await crypto.subtle.digest('SHA-256', bytes)
          const hash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
          if (hash !== expected) return false
        }
        // A timed-out worker may have left a live page job. Reload rather than let it
        // continue writing or driving the UI alongside the retry session.
        return loaded.apiRef?.deref() === window.__abeleTest && loaded.generation === (window.__e2ePageGeneration ??= performance.timeOrigin) &&
          !window.__abeleRendererDirty && !Object.values(window.__e2eJobs || {}).some(job => !job.done)
      })()`,
          30_000
        ) === '=> true'
    } catch {
      // Unreadable files or an unavailable hash API are not evidence of an installed build.
    }
    if (matches) return version
    driver(['push-plugin', dir, manifestPath, PHONE_VAULT], 10 * 60_000)
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  }
  // The native driver can reopen a vault from a chooser or crash prompt, when no page exists.
  const opened = driver(['open-vault', PHONE_VAULT, '--timeout', '60'], 90_000)
  console.info('[abele e2e] phone: opened test vault', opened)
  const key = 'abele-e2e-install-request'
  const requestId = 'install-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  type InstallState = ReloadWitness & {
    version: string
    loadingPluginId: string | null
    screen: { text: string; readyState: string; visibilityState: string }
  }
  let last: InstallState | undefined
  let readError: string | undefined
  const read = (): InstallState => {
    try {
      last = JSON.parse(
        phoneEval(
          `(() => {
        const a = window.app, plugins = a?.plugins
        const version = plugins?.plugins?.abele?.manifest?.version || ''
        const loadingPluginId = plugins?.loadingPluginId || null
        return JSON.stringify({ owner: a?.vault?.getName() || '', generation: (window.__e2ePageGeneration ??= performance.timeOrigin),
          requestId: sessionStorage.getItem('${key}'), mobile: !!a?.isMobile,
          apiReady: !!window.__abeleTest && version === ${JSON.stringify(version)} && !loadingPluginId,
          layoutReady: !!a?.workspace?.layoutReady, version, loadingPluginId,
          screen: { text: (document.body?.innerText || '').slice(0, 1000),
            readyState: document.readyState, visibilityState: document.visibilityState } })
      })()`,
          10_000
        ).replace(/^=> /, '')
      ) as InstallState
      readError = undefined
      return last
    } catch (error) {
      readError = String(error)
      throw error
    }
  }
  const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
  const primaryDeadline = Date.now() + 120_000
  try {
    let before: InstallState | undefined
    do {
      try {
        before = read()
      } catch {
        /* The page may still be starting. */
      }
      if (before || Date.now() >= primaryDeadline) break
      await pause(Math.min(250, primaryDeadline - Date.now()))
    } while (Date.now() <= primaryDeadline)
    if (!before) throw new Error(`Reload unconfirmed: ${readError}`)
    await confirmReload(
      before,
      requestId,
      true,
      {
        request: () =>
          phoneEval(
            `(async () => {
        sessionStorage.setItem('${key}', ${JSON.stringify(requestId)})
        // Restore a plugin unloaded by a fallback probe, but never contend with a busy loader.
        const plugins = app.plugins
        if (plugins && !plugins.plugins?.abele && !plugins.loadingPluginId)
          await plugins.enablePlugin('abele')
        setTimeout(() => location.reload(), 50)
        return ${JSON.stringify(requestId)}
      })()`,
            30_000
          ).replace(/^=> /, ''),
        read,
        now: Date.now,
        pause,
      },
      Math.max(0, primaryDeadline - Date.now())
    )
  } catch (reloadError) {
    // A reload keeps the native app/bridge alive. A stuck loader gets one fresh process,
    // not repeated installs, disabled plugins or changes to the vault's sync/settings state.
    const previousGeneration = last?.generation
    let launchError: string | undefined
    try {
      driver(['launch', 'md.obsidian', '--fresh'])
    } catch (error) {
      launchError = String(error)
    } // A lost acknowledgment must not replay launch.
    const deadline = Date.now() + 120_000
    let recovered = false
    do {
      try {
        const state = read()
        if (
          state.owner === PHONE_VAULT &&
          state.generation !== previousGeneration &&
          state.mobile &&
          state.apiReady &&
          state.layoutReady &&
          state.version === version &&
          !state.loadingPluginId
        ) {
          recovered = true
          break
        }
      } catch {
        /* The fresh process may not have a readable page yet. */
      }
      if (Date.now() >= deadline) break
      await pause(Math.min(250, deadline - Date.now()))
    } while (Date.now() <= deadline)
    if (!recovered) {
      let nativeAlert: string
      try {
        nativeAlert = driver(['alert'], 10_000)
      } catch (error) {
        nativeAlert = String(error)
      }
      throw new Error(
        `Phone install did not become ready as ${version} after one fresh launch: ${JSON.stringify({
          loadingPluginId: last?.loadingPluginId ?? 'unavailable',
          screen: last?.screen ?? 'unavailable',
          lastObserved: last,
          nativeAlert,
          readError,
          launchError,
          reloadError: String(reloadError),
        })}`
      )
    }
  }
  phoneEval(
    `(() => {
    // Snapshot once: a quantized time-origin getter can differ on a later read.
    window.__e2eInstalledBuild = { hashes: ${JSON.stringify(hashes)},
      generation: (window.__e2ePageGeneration ??= performance.timeOrigin), apiRef: new WeakRef(window.__abeleTest) }
    sessionStorage.removeItem('${key}')
    return 'ready'
  })()`,
    30_000
  )
  return version
}

/** Where the phone's pictures go; the shot handler creates it only when needed. */
export const SHOTS = process.env.ABELE_PHONE_SHOTS ?? shotPath('abele-iphone')

let server: Server | undefined
let unexpose: (() => Promise<void>) | undefined

/** Check the actual page-to-host path; reverse status only counts parked Mac connections. */
export async function assertPhoneHostTransport(): Promise<void> {
  const port = process.env.ABELE_PHONE_HOST_PORT
  if (!port) throw new Error('Phone host infrastructure: host port is missing')
  // The HTTP listener lives in this process. A synchronous eval would block it
  // while the page waits for its response, making every healthy port time out.
  const result = await driverAsync(
    [
      'eval',
      '--envelope',
      '--timeout',
      '5',
      `(async () => { let timer; try {
      const r = await Promise.race([
        requestUrl({url:'http://127.0.0.1:${port}/health', throw:false, headers:{'Connection':'close'}}),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 3000) })
      ]);
      if (!r) return 'HTTP deadline';
      return r.status === 200 && r.json?.ok === true ? 'ready' : 'unreachable'
    } catch { return 'unreachable' } finally { clearTimeout(timer) } })()`,
    ],
    10_000
  )
  const envelope = JSON.parse(result) as { type?: string; value?: unknown }
  if (envelope.type !== 'string' || envelope.value !== 'ready')
    throw new Error(
      `Phone host infrastructure: page cannot reach the host through its reverse port ${port}: ${JSON.stringify(envelope)}`
    )
}

/**
 * Every request the page makes of the host, when it arrived and how the driver answered, one
 * line each: a picture or a touch that never came back can then be told apart — never arrived
 * (lost in the reversed port) or arrived and the driver took that long.
 */
const HOST_LOG = process.env.ABELE_PHONE_HOST_LOG ?? join(tmpdir(), 'abele-phone-host.log')
const hostLog = (line: string): void => {
  try {
    appendFileSync(HOST_LOG, `${new Date().toISOString()} ${process.pid} ${line}\n`)
  } catch {
    // a log that cannot be written must not fail the run
  }
}

const checkHostAlert = async (): Promise<boolean> => {
  try {
    return await dismissObstructingSystemAlertAsync((args) => driverAsync(args, 10_000))
  } catch (cause) {
    throw new Error('Phone native alert check failed: ' + String(cause), { cause })
  }
}

const run = async (args: string[]): Promise<string> => {
  if (
    ['tap', 'longpress', 'swipe', 'pinch'].includes(args[0] ?? '') ||
    (args[0] === 'call' && args[1] === '/swipe')
  )
    await checkHostAlert()
  return driverAsync(args)
}

/** The server the page's `__e2eHost` talks to; see `installPhoneHost`. */
export async function startHost(): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    server = createServer((req, res) => {
      if (req.url === '/health') {
        res
          .writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
          .end('{"ok":true}')
        return
      }
      let body = ''
      req.on('data', (c: Buffer) => (body += c.toString()))
      req.on('end', () => {
        const b = (body ? JSON.parse(body) : {}) as Record<string, string | number>
        const n = (k: string) => String(Math.round(Number(b[k])))
        const what = (req.url ?? '').slice(1)
        let args: string[]
        let answer = '{"ok":true}'
        if (what === 'alert-check') {
          void checkHostAlert().then(
            (dismissed) =>
              res
                .writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
                .end(JSON.stringify({ dismissed })),
            (error) => res.writeHead(500, { Connection: 'close' }).end(String(error))
          )
          return
        }
        if (what === 'shot') {
          // Beside the desktop's pictures, not among them: both tiers name theirs alike.
          const path = join(SHOTS, basename(String(b.path)))
          mkdirSync(SHOTS, { recursive: true })
          args = ['shot', path]
          answer = JSON.stringify({ path })
        } else if (what === 'tap') args = ['tap', n('x'), n('y')]
        else if (what === 'tap-label' && typeof b.label === 'string' && b.label.trim())
          args = ['tap', '--label', b.label]
        else if (what === 'longpress') args = ['longpress', n('x'), n('y')]
        else if (what === 'swipe')
          args = swipeDriverArgs(
            Number(n('x1')),
            Number(n('y1')),
            Number(n('x2')),
            Number(n('y2')),
            b.velocity === undefined ? undefined : Number(b.velocity),
            b.hold === undefined ? undefined : Number(b.hold)
          )
        else if (what === 'type')
          args = ['type', String(b.text), ...(b.via ? ['--via', String(b.via)] : [])]
        else if (what === 'pinch') args = ['pinch', String(Number(b.scale))]
        else if (what === 'orientation') args = ['orientation', String(b.value)]
        else {
          res.writeHead(404, { Connection: 'close' }).end('unknown')
          return
        }
        const started = Date.now()
        hostLog(`${what} arrived`)
        const input =
          what === 'tap-label'
            ? phoneMenu(run)
                .choose(
                  args[2],
                  Array.isArray(b.menuLabels)
                    ? b.menuLabels.filter((label): label is string => typeof label === 'string')
                    : undefined
                )
                .then(() => 'ok')
            : run(args)
        input.then(
          // No keep-alive: a connection the phone kept for its next request was one the reversed
          // port had already closed, and that request timed out.
          (out) => {
            hostLog(
              `${what} ok ${Date.now() - started} ms${what === 'type' ? ' ' + out.trim() : ''}`
            )
            res
              .writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
              .end(answer)
          },
          (e: Error) => {
            hostLog(`${what} failed ${Date.now() - started} ms: ${e.message.split('\n')[0]}`)
            res.writeHead(500, { Connection: 'close' }).end(e.message)
          }
        )
      })
    })
    try {
      await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
      let port = (server.address() as AddressInfo).port
      process.env.ABELE_PHONE_HOST_PORT = String(port)
      const excluded = new Set([port])
      unexpose = await exposeToPhone(port, 20000, true, async () => {
        port = await rebindFixtureListener(server!, excluded)
        process.env.ABELE_PHONE_HOST_PORT = String(port)
        return port
      })
      await assertPhoneHostTransport()
      installPhoneHost()
      return
    } catch {
      hostLog(`host port attempt ${attempt + 1} failed`)
      await stopHost()
    }
  }
  throw new Error('Phone host infrastructure: no reachable host port after three attempts')
}

export async function stopHost(): Promise<void> {
  await unexpose?.()
  unexpose = undefined
  if (server) await new Promise<void>((done) => server!.close(() => done()))
  server = undefined
  delete process.env.ABELE_PHONE_HOST_PORT
}
