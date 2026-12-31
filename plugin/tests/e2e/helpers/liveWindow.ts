import { phoneWorkspaceBoundary } from './phoneFixtureWorkspace'
import { noteColumnPhoneFailure } from './columnFlightEvidence'
/**
 * Runs around every e2e file: the window is made to behave as if it were in front and focused, with its
 * menus drawn in the page — and the file refused if it is not drawn at all, the screen locked — and
 * handed back without a stray settings window, and with every note tab in the editor rather than in
 * reading view, so no file depends on the mode the one before left a tab in. See
 * `setBackgroundThrottling`, `useDomMenus`, `closeStrayWindows` and `notesInEditor`.
 *
 * Per file rather than once for the run: `emulateMobile` reloads the app, and a file that
 * crashes half way is exactly the one that leaves a settings window behind.
 */
import { beforeAll, afterAll, beforeEach, onTestFailed } from 'vitest'
import {
  assertWindowDrawn,
  cliCost,
  closeStrayWindows,
  evalLong,
  insideCoveredPhone,
  isObsidianRunning,
  notesInEditor,
  setBackgroundThrottling,
  setFocusEmulation,
  useDomMenus,
  waitForLinkIndex,
} from './obsidianCli'
import { EmulationCoveredError, onPhone, skipReason } from './target'
import { driver, installPhoneHost, PHONE_VAULT } from './phone'
import { assertPhoneHostTransport } from './phoneHost'
import { dismissObstructingSystemAlert } from './nativeSheetCleanup'
import { phoneSyncNeedsReset } from './phoneSyncBoundary'
import { RESTORE_PHONE_SCRIPT } from './phoneState'
import { assertNoLeakedRootViews, snapshotRootViews, type RootView } from './rootViews'
import { dismissBoundaryNotices } from './fixtureBoundary'
import { desktopWindowStateScript } from './desktopWindowState'

import {
  assertNoLeakedSavedRootViews,
  snapshotSavedRootViews,
  type SavedRootViews,
} from './savedRootViews'

/** Failures that mean "not checked here", reported as skips: see `target.ts`. */
const SKIPS = ['DesktopOnlyError', 'EmulationCoveredError']

let rootViews: RootView[] | undefined
let savedRootViews: SavedRootViews | undefined
let phoneWorkspace: string | undefined
const restorePhoneWorkspace = async () => {
  if (!onPhone() || !phoneWorkspace) return
  try {
    await evalLong(`(${phoneWorkspaceBoundary.toString()})(window, ${phoneWorkspace})`, 30_000)
  } catch (error) {
    throw Error(`Phone workspace left by ${lastTest}: ${String(error)}`)
  }
}

let lastTest = 'current e2e file'

const cleanPhone = async () => {
  if (!onPhone()) return
  dismissObstructingSystemAlert((args) => driver(args, 10_000))
  const raw = await evalLong(RESTORE_PHONE_SCRIPT, 30_000)
  if (raw.startsWith('Error:')) throw new Error(raw)
  console.info('Phone boundary:', raw)
}

const cleanLeakedPhoneSync = async () => {
  if (!onPhone()) return
  dismissObstructingSystemAlert((args) => driver(args, 10_000))
  const raw = await evalLong(
    `(async()=>{const registry=app.loadLocalStorage('abele-sync-connections-v2');
      const journal=app.loadLocalStorage('abele-sync-test-pool-ledgers-v1');
      const svc=app.plugins.plugins.abele?.tokenEngines?.ui;
      const needsReset=(${phoneSyncNeedsReset.toString()})({records:registry?.records,
        cleanup:registry?.cleanup,liveRecords:svc?.registry.records(),rows:svc?.rows.value,
        candidates:svc?.candidates.value,questions:svc?.questions.value,journal});
      if(needsReset)await window.__abeleTest.resetSyncTokenState({vault:${JSON.stringify(PHONE_VAULT)},confirm:'reset-sync-token-state'});
      return JSON.stringify({reset:needsReset})})()`,
    90_000
  )
  if (raw.startsWith('Error:')) throw new Error(raw)
  console.info('Phone sync boundary:', raw)
}

const available = isObsidianRunning()

beforeAll(async () => {
  if (!available) return
  // The preceding worker may have been killed while holding a native gesture lease.
  // Its finally cannot run, but the renderer still holds the saved window geometry.
  if (!onPhone()) {
    const restored = await evalLong(desktopWindowStateScript('restore'), 30_000)
    if (restored.startsWith('Error:')) throw new Error(restored)
  }
  // The page side of the phone harness: the file before may have reloaded it away.
  if (onPhone()) {
    await assertPhoneHostTransport()
    installPhoneHost()
  }
  await cleanLeakedPhoneSync()
  // Each helper owns its bounded idempotent retry. An outer retry would multiply attempts
  // and could block the worker past its reporting ceiling after a helper exhausted its budget.
  closeStrayWindows()
  notesInEditor()
  await cleanPhone()
  // Dismiss only inherited notices, never notices produced by the file's own assertions.
  const dismissed = await evalLong(
    `(async () => JSON.stringify(await (${dismissBoundaryNotices.toString()})(document,
    () => new Promise(resolve => setTimeout(resolve, 100)))))()`,
    30_000
  )
  console.info('Notice boundary:', dismissed)
  setBackgroundThrottling(false)
  setFocusEmulation(true)
  // Menus a test can open and pick from: see `useDomMenus`.
  useDomMenus()
  // The file before may have ended with an app reload; its link index is still filling in.
  waitForLinkIndex()
  // Nothing measured in a window that is not drawn means anything.
  assertWindowDrawn()
  rootViews = snapshotRootViews()
  savedRootViews = await snapshotSavedRootViews()
  if (onPhone()) {
    const raw = await evalLong(`(${phoneWorkspaceBoundary.toString()})(window)`, 30_000)
    phoneWorkspace = JSON.stringify(JSON.parse(raw))
    const { mainLeaf, focusedLeaf, focus, activeDocument } = JSON.parse(raw)
    console.info(
      'Phone workspace:',
      JSON.stringify({ mainLeaf, focusedLeaf, focus, activeDocument })
    )
  }
}, 150_000)

// Stack hook ordering keeps this boundary outside every file's fixture teardown.
// Each cleanup is attempted even after another failed; no finally masks its diagnosis.
afterAll(async () => {
  if (!available) return
  const failures: unknown[] = []
  // What the CLI cost this file, read before the boundary's own calls add to it.
  if (!onPhone()) console.info('[abele e2e] cli cost', JSON.stringify(cliCost()))
  try {
    closeStrayWindows()
    notesInEditor()
  } catch (error) {
    failures.push(error)
  }
  try {
    if (rootViews) assertNoLeakedRootViews(rootViews)
  } catch (error) {
    failures.push(error)
  }
  try {
    if (savedRootViews) await assertNoLeakedSavedRootViews(savedRootViews, lastTest)
  } catch (error) {
    failures.push(error)
  }
  try {
    await cleanPhone()
  } catch (error) {
    failures.push(error)
  }
  try {
    await cleanLeakedPhoneSync()
  } catch (error) {
    failures.push(error)
  }
  try {
    await restorePhoneWorkspace()
  } catch (error) {
    failures.push(error)
  }
  if (failures.length) throw new AggregateError(failures, failures.map(String).join('\n'))
}, 150_000)

/**
 * A test that failed only because it asked for something a phone does not have (see
 * `DesktopOnlyError`) is reported as skipped, with what it needed, rather than as failed. So is
 * every case after the file asked for a phone the real one covers, until it leaves that phone
 * (`insideCoveredPhone`): it was written for a layout this window never entered.
 */
beforeEach((context) => {
  lastTest = `${context.task.file.filepath.split('/').pop()} > ${context.task.name}`
  if (insideCoveredPhone()) {
    const reason = new EmulationCoveredError().message
    skipReason(context.task, reason)
    context.skip(reason)
  }
  onTestFailed(({ task }) => {
    const errors = task.result?.errors ?? []
    if (onPhone())
      noteColumnPhoneFailure(
        task.file.filepath,
        task.name,
        errors.map((error) => error.message ?? String(error))
      )
    if (!errors.length || !errors.every((e) => SKIPS.includes(e?.name ?? ''))) return
    // The runner reports a result in this state as skipped, `note` as the reason.
    const result = task.result as NonNullable<typeof task.result> & { note?: string }
    result.state = 'skip'
    result.note = errors[0].message
    result.errors = undefined
    skipReason(task, errors[0].message)
  })
})
