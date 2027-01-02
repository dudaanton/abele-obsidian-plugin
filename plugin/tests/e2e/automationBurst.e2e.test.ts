import { expect, it } from 'vitest'
import { evalLong } from './helpers/obsidianCli'
import {
  acquirePerformanceMetrics,
  releasePerformanceMetrics,
} from './helpers/performanceMetricsLease'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { SCRIPT_FIXTURE } from './helpers/scriptFixture'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')

const scripts = {
  'read.js':
    "// @name Sample burst reader\nctx.log((await ctx.read(event.path)).length + ' characters read')",
  'write.js': `// @name Sample burst writer
if (event.changed.includes('labels')) {
  await ctx.edit(event.path, 'sample-hook: pending', 'sample-hook: written')
  ctx.notice('Sample hook finished', 500)
}`,
}

const probe = String.raw`
const T = window.__abeleTest
const config = T.AbeleConfig.getInstance()
let service = T.AutomationService.getInstance()
const runs = T.ScriptRuns.getInstance(), chats = T.ChatService.getInstance()
const fs = require('node:fs/promises'), path = require('node:path')
const root = 'Sample automation ' + crypto.randomUUID(), folder = root + '/Tasks'
const scriptsFolder = root + '/Scripts', group = root + '/Sample group.md'
const scratch = root + '/Sample workload.md', workloadTask = root + '/Sample workload task.md'
const notes = Array.from({ length: 150 }, (_, i) => folder + '/Sample task ' + i + '.md')
const file = name => app.vault.getAbstractFileByPath(name)
const fm = name => file(name) && app.metadataCache.getFileCache(file(name))?.frontmatter
// The first line repeats the file name: a task is renamed after its first line otherwise.
const body = (label, name) => "---\ntype: task\nlabels:\n  - " + label +
  "\ngroups:\n  - '[[" + group.slice(0, -3) + "]]'\nsample-hook: pending\n---\n" + name.split('/').pop().slice(0, -3) + "\n"
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const wait = async (label, condition, ms = 15000) => {
  const end = performance.now() + ms
  do {
    evalSignal.throwIfAborted()
    if (condition()) return
    await sleep(50)
  } while (performance.now() < end)
  throw Error('Timed out waiting for ' + label)
}
const phases = [], bursts = [], cleanup = []
let profile = null, failure, active = 0, lastRun = performance.now(), calls = [], failures = 0
const names = ['Sample burst reader', 'Sample burst writer']
const methods = () => [app.vault.modify, app.vault.create, app.vault.process, app.vault.adapter.write]
const saveRules = async rules => {
  config.automations = rules
  config.version.value++
  service.refresh()
  await config.saveSettings()
}
const eventCounts = host => {
  const key = 'sample-burst-probe'
  const ref = host.on(key, () => {})
  let table
  try {
    table = Object.values(host).find(value => Array.isArray(value?.[key]) && value[key].length === 1)
  } finally { host.offref(ref) }
  if (!table) throw Error('Cannot locate Obsidian event refs')
  return Object.fromEntries(Object.entries(table)
    .filter(([name, refs]) => name !== key && Array.isArray(refs) && refs.length)
    .map(([name, refs]) => [name, refs.length]))
}
const open = async (leaf, name, mode) => {
  await leaf.setViewState({ type: 'markdown', state: { file: name, mode, source: false }, active: true })
  await wait('mounted ' + mode + ' note', () => leaf.view.file?.path === name && leaf.view.getMode() === mode)
}
try {
  // Count pending renderer timers registered with a plugin frame after installation.
  const pending = new Map()
  const bundle = /[\\/]plugins[\\/]abele[\\/]main\.js|plugin:abele(?=[:/\s])/
  for (const [set, clear, repeating] of [
    ['setTimeout', 'clearTimeout', false], ['setInterval', 'clearInterval', true]
  ]) {
    const schedule = window[set], cancel = window[clear]
    window[set] = function(callback, delay, ...args) {
      if (typeof callback !== 'function' || !bundle.test(Error().stack ?? ''))
        return schedule.call(this, callback, delay, ...args)
      const id = schedule.call(this, function(...values) {
        if (!repeating) pending.delete(id)
        return callback.apply(this, values)
      }, delay, ...args)
      pending.set(id, set)
      return id
    }
    window[clear] = function(id) { pending.delete(id); return cancel.call(this, id) }
    cleanup.push(() => { window[set] = schedule; window[clear] = cancel })
  }
  const snapshot = await saveScriptFixture()
  const oldRules = config.automations
  cleanup.push(() => saveRules(oldRules))
  cleanup.push(() => restoreScriptFixture(snapshot))
  await saveRules([])
  await app.vault.createFolder(root)
  cleanup.push(async () => { if (file(root)) await app.vault.delete(file(root), true) })
  await app.vault.createFolder(folder)
  await prepareScriptFixtureFolder(scriptsFolder, sources)
  for (const [name, source] of Object.entries(sources))
    await app.vault.create(scriptsFolder + '/' + name, source)
  await enableScriptFixture(scriptsFolder)
  await T.ScriptService.getInstance().refreshForReview()
  // Turning scripts on starts automations only after the script index is ready.
  await wait('automation service start', () => T.AutomationService.getInstance().app === app)
  service = T.AutomationService.getInstance()
  for (const [name, source] of Object.entries(sources))
    await approveScriptFixture(scriptsFolder + '/' + name, source)

  await app.vault.create(group, '# Sample group\n')
  await app.vault.create(scratch, 'Sample workload\n')
  await app.vault.create(workloadTask, body('sample-work-a', workloadTask))
  for (const name of notes) {
    evalSignal.throwIfAborted()
    await app.vault.create(name, body('sample-base', name))
  }
  await wait('task frontmatter', () => notes.every(name => fm(name)?.labels?.[0] === 'sample-base'))
  const oldLeaf = app.workspace.activeLeaf
  const leaves = []
  cleanup.push(() => {
    for (const leaf of leaves) leaf.detach()
    if (oldLeaf) app.workspace.setActiveLeaf(oldLeaf)
  })
  const split = () => {
    const leaf = createLeaf(app.workspace, 'split')
    leaves.push(leaf)
    return leaf
  }
  const groupLeaf = split()
  await open(groupLeaf, group, 'source')
  await open(split(), notes[0], 'preview')
  const editorLeaf = split()
  await open(editorLeaf, notes[1], 'source')
  await wait('task rows in group footer', () =>
    [...groupLeaf.view.containerEl.querySelectorAll('[data-footer-id]')]
      .some(footer => footer.textContent.includes('Sample task')))
  const oldTab = chats.activeTabId.value, collapsed = app.workspace.rightSplit.collapsed
  if (!chats.canCreateTab) throw Error('No chat tab available')
  const tab = chats.createTab()
  if (!tab || tab === oldTab) throw Error('Chat fixture did not acquire its own tab')
  cleanup.push(async () => {
    await chats.closeTab(tab)
    if (oldTab) chats.switchTab(oldTab)
    if (collapsed) app.workspace.rightSplit.collapse()
  })
  await chats.revealSidebar({ focus: false })
  await wait('visible chat', () => [...document.querySelectorAll('.abele-chat-input')]
    .some(element => element.getClientRects().length))

  const previousRuns = [...runs.runs.value]
  const deps = service.engine.deps, run = deps.run, fail = runs.fail
  deps.run = async function(rule, event, chain) {
    if (!names.includes(rule.scriptName)) return run.call(this, rule, event, chain)
    active++
    calls.push({ name: rule.scriptName, path: event.path, origin: event.origin, changed: event.changed })
    try { return await run.call(this, rule, event, chain) }
    finally { active--; lastRun = performance.now() }
  }
  runs.fail = function(id, message) {
    if (names.includes(runs.runs.value.find(row => row.id === id)?.name)) failures++
    return fail.call(this, id, message)
  }
  cleanup.push(() => { deps.run = run; delete runs.fail; runs.runs.value = previousRuns })
  const original = methods()
  cleanup.push(() => saveRules([]))
  await saveRules(names.map((name, i) => ({
    id: root + i, name, enabled: true, event: 'task.changed', noteTypes: [],
    folders: [folder], property: 'labels', value: '', scriptName: name,
    params: {}, throttleSeconds: 0, includeExternal: true
  })))
  await wait('automation listener', () => service.listening)
  const installed = methods()

  const debug = require('@electron/remote').getCurrentWebContents().debugger
  if (!debug.isAttached()) {
    debug.attach('1.3')
    cleanup.push(() => debug.detach())
  }
  await acquire(debug)
  cleanup.push(() => release(debug))
  const command = (name, args) => debug.sendCommand(name, args)
  const metrics = async () => Object.fromEntries((await command('Performance.getMetrics')).metrics
    .map(({ name, value }) => [name, value]))
  const inventory = async () => {
    const gc = await command('HeapProfiler.collectGarbage').then(() => true, () => false)
    const { nodes } = await command('Memory.getDOMCounters')
    const apps = new Set()
    for (const element of document.querySelectorAll('*')) if (element.__vue_app__) apps.add(element.__vue_app__)
    return {
      heapAfterGc: gc ? (await metrics()).JSHeapUsedSize : null,
      domNodes: nodes, mountedVueApps: apps.size, vueWatchers: null,
      refs: Object.fromEntries(['vault', 'metadataCache', 'workspace'].map(name => [name, eventCounts(app[name])])),
      timers: [...pending.values()].filter(kind => kind === 'setTimeout').length,
      intervals: [...pending.values()].filter(kind => kind === 'setInterval').length,
      scriptRuns: runs.runs.value.length,
      wrapperInstalled: installed.map((method, i) => method !== original[i]),
      stableMethods: methods().map((method, i) => method === installed[i])
    }
  }
  const measure = async work => {
    const longTasks = [], lag = []
    const record = entries => longTasks.push(...entries.map(entry => ({ at: entry.startTime, ms: entry.duration })))
    const observer = new PerformanceObserver(list => record(list.getEntries()))
    observer.observe({ type: 'longtask' })
    let last = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      lag.push(Math.max(0, now - last - 25))
      last = now
    }, 25)
    try {
      const before = await metrics(), start = performance.now()
      await work()
      await sleep(0)
      const elapsedMs = performance.now() - start
      const after = await metrics()
      record(observer.takeRecords())
      if (!Number.isFinite(before.TaskDuration) || !Number.isFinite(after.TaskDuration))
        throw Error('CDP TaskDuration unavailable')
      return { elapsedMs, busyMs: (after.TaskDuration - before.TaskDuration) * 1000,
        longTasks, maxLagMs: Math.max(0, ...lag), lagSamplesMs: lag }
    } finally { clearInterval(timer); observer.disconnect() }
  }
  const workload = async () => {
    const leaf = createLeaf(app.workspace)
    try {
      await open(leaf, scratch, 'source')
      const editor = leaf.view.editor, before = editor.getValue()
      editor.focus()
      editor.setCursor(editor.lastLine(), editor.getLine(editor.lastLine()).length)
      for (let i = 0; i < 6; i++) await command('Input.insertText', { text: 'sampletext' })
      if (editor.getValue() !== before + 'sampletext'.repeat(6)) throw Error('60 characters did not reach editor')
      editor.setValue(before)
    } finally { leaf.detach() }
    for (const name of notes.slice(2, 7)) {
      const leaf = createLeaf(app.workspace)
      try { await open(leaf, name, 'preview') }
      finally { leaf.detach() }
    }
    const label = fm(workloadTask)?.labels?.[0] === 'sample-work-a' ? 'sample-work-b' : 'sample-work-a'
    await app.fileManager.processFrontMatter(file(workloadTask), values => { values.labels = [label] })
    await wait('workload label indexed', () => fm(workloadTask)?.labels?.[0] === label, 5000)
    app.workspace.setActiveLeaf(editorLeaf)
  }
  const settled = () => !active && !service.engine.pendingRuns && performance.now() - lastRun >= 1000
  const phase = async (name, profiling = false) => {
    await wait('quiet hook queue', settled)
    if (profiling) await command('Profiler.enable')
    try {
      if (profiling) await command('Profiler.start')
      let quiet
      try { quiet = await measure(() => sleep(5000)) }
      finally { if (profiling) profile = (await command('Profiler.stop')).profile }
      const state = await inventory()
      phases.push({ name, quiet, state, workload: await measure(workload) })
    } finally { if (profiling) await command('Profiler.disable') }
  }
  await phase('baseline')
  const base = app.vault.adapter.getBasePath()
  for (let number = 1; number <= 3; number++) {
    const label = 'sample-burst-' + number, start = performance.now()
    calls = []; failures = 0; lastRun = start
    const writes = await Promise.allSettled(notes.map(name => fs.writeFile(path.join(base, name), body(label, name))))
    const writeMs = performance.now() - start
    const rejected = writes.filter(result => result.status === 'rejected')
    if (rejected.length) throw new AggregateError(rejected.map(result => result.reason), 'External task writes')
    await wait('external labels indexed', () => notes.every(name => fm(name)?.labels?.[0] === label))
    await wait('automation dispatch settled', settled)
    const written = () => notes.filter(name => fm(name)?.['sample-hook'] === 'written').length
    bursts.push({ calls, failures, writeMs, settledMs: performance.now() - start,
      paused: service.engine.paused.size > 0, written: written() })
    await wait('all hook writes indexed', () => {
      bursts[bursts.length - 1].written = written()
      return bursts[bursts.length - 1].written === notes.length
    })
    await phase(label, number === 3)
  }
} catch (error) {
  failure = String(error?.stack ?? error)
} finally {
  const cleanupErrors = []
  for (const undo of cleanup.reverse()) {
    try { await undo() } catch (error) { cleanupErrors.push(String(error?.stack ?? error)) }
  }
  await fs.writeFile(path.join(directory, 'automation-burst.json'),
    JSON.stringify({ phases, bursts, profile, failure, cleanupErrors }, null, 2))
  if (failure || cleanupErrors.length) throw Error([failure, ...cleanupErrors].filter(Boolean).join('\n'))
}
return JSON.stringify({ phases, bursts })
`

interface Phase {
  name: string
  quiet: { busyMs: number; longTasks: unknown[]; maxLagMs: number }
  workload: { elapsedMs: number }
  state: {
    domNodes: number
    heapAfterGc: number | null
    timers: number
    intervals: number
    scriptRuns: number
    refs: Record<string, Record<string, number>>
    stableMethods: boolean[]
  }
}

interface Burst {
  calls: { name: string; path: string; origin: string; changed: string[] }[]
  paused: boolean
  failures: number
  written: number
}

it('keeps the renderer responsive across three external task bursts', async () => {
  const { phases, bursts } = JSON.parse(
    await evalLong(
      `(async () => {
        ${SCRIPT_FIXTURE}
        const createLeaf = ${createFixtureTab.toString()}
        const directory = ${JSON.stringify(shotDir('abele-automation-burst'))}, sources = ${JSON.stringify(scripts)}
        const acquire = ${acquirePerformanceMetrics.toString()}
        const release = ${releasePerformanceMetrics.toString()}
        ${probe}
      })()`,
      155_000
    )
  ) as { phases: Phase[]; bursts: Burst[] }
  console.table(
    phases.map(({ name, quiet, workload, state }, i) => ({
      phase: name,
      hooks: bursts[i - 1]?.calls.length ?? 0,
      paused: bursts[i - 1]?.paused ?? false,
      busyMs: Math.round(quiet.busyMs),
      longTasks: quiet.longTasks.length,
      lagMs: Math.round(quiet.maxLagMs),
      workloadMs: Math.round(workload.elapsedMs),
      nodes: state.domNodes,
      timers: state.timers,
      intervals: state.intervals,
      runs: state.scriptRuns,
    }))
  )
  expect(phases).toHaveLength(4)
  expect(bursts).toHaveLength(3)
  const [base, ...after] = phases
  for (const [index, phase] of after.entries()) {
    expect.soft(phase.quiet.busyMs, phase.name).toBeLessThanOrEqual(base.quiet.busyMs * 1.5 + 50)
    expect
      .soft(phase.workload.elapsedMs, phase.name)
      .toBeLessThanOrEqual(base.workload.elapsedMs * 1.25 + 50)
    // The label controls mount a row once the group has status choices.
    expect.soft(phase.state.domNodes, phase.name).toBeLessThanOrEqual(base.state.domNodes + 150)
    if (index > 0) {
      expect
        .soft(phase.state.domNodes, phase.name)
        .toBeLessThanOrEqual(after[index - 1].state.domNodes + 30)
    }
    if (base.state.heapAfterGc !== null) {
      expect.soft(phase.state.heapAfterGc, phase.name).toBeTypeOf('number')
      expect
        .soft(phase.state.heapAfterGc, phase.name)
        .toBeLessThan(base.state.heapAfterGc + 15_000_000)
    }
    expect.soft(phase.state.timers, phase.name).toBeLessThanOrEqual(base.state.timers + 2)
    expect.soft(phase.state.intervals, phase.name).toBeLessThanOrEqual(base.state.intervals)
    expect.soft(phase.state.stableMethods, phase.name).toEqual([true, true, true, true])
    expect.soft(phase.state.scriptRuns, phase.name).toBeLessThanOrEqual(50)
    for (const [host, events] of Object.entries(phase.state.refs))
      for (const [event, total] of Object.entries(events))
        expect
          .soft(total, `${phase.name} ${host}.${event}`)
          .toBeLessThanOrEqual(base.state.refs[host][event] ?? 0)
  }
  for (const [index, burst] of bursts.entries()) {
    const label = `Burst ${index + 1}`
    expect.soft(burst.failures, label).toBe(0)
    expect.soft(burst.paused, label).toBe(false)
    for (const name of ['Sample burst reader', 'Sample burst writer']) {
      const externalPaths = new Set(
        burst.calls
          .filter(
            (call) =>
              call.name === name && call.origin === 'external' && call.changed.includes('labels')
          )
          .map((call) => call.path)
      )
      expect
        .soft(externalPaths.size, `${label}: ${name}, loop guard paused=${burst.paused}`)
        .toBe(150)
    }
    expect.soft(burst.written, label).toBe(150)
  }
}, 175_000)
