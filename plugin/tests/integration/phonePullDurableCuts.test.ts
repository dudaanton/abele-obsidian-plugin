// @vitest-environment node
import { expect, it } from 'vitest'
import {
  MemoryStateStore,
  peerEffectQueue,
  selectiveDefaults,
  sha256,
  SyncCancelled,
  SyncEngine,
  V2EngineClient,
} from '@abele/sync-sdk/core'
import { encodeAccessToken } from '@abele/sync-sdk/protocol'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { coordinatedFileSystem, PathCoordinator } from '@/sync/pathCoordinator'
import { engineRemovalFileSystem } from '@/sync/privateRemovalFileSystem'
import { peerPublications } from '@/sync/peerPublications'
import { WriteJournal } from '@/sync/writeJournal'
import { buildFakeVault } from '../helpers/fakeVault'
import { SampleServer } from '../helpers/offloadConnections'
import { withDesktopFs } from '../helpers/fakeDesktopFs'

const effects = ['new', 'replace', 'move', 'changed move', 'case', 'changed case'] as const
type Effect = (typeof effects)[number]

async function trial(
  effect: Effect,
  cut: number,
  edited = false,
  recreateSource = false,
  peerStart?: 'before' | 'after'
) {
  const source = 'Files/sample.bin'
  const target = effect.endsWith('case')
    ? 'Files/SAMPLE.bin'
    : effect.endsWith('move')
      ? 'Files/moved.bin'
      : source
  const baseline = 'Sample baseline'
  const incoming = effect === 'move' || effect === 'case' ? baseline : 'Incoming version'
  const local = 'A locally edited attachment'
  const scope = { kind: 'folder' as const, id: 'sample', path: '/' }
  const address = 'https://sample.example'
  const key = 'a'.repeat(43)
  const server = new SampleServer(address, scope)
  server.access.set(key, scope)
  const app = buildFakeVault([], { appendBinary: true, movesFolders: true })
  const adapter = app.vault.adapter
  const state = new MemoryStateStore()
  const peerState = peerStart === undefined ? undefined : new MemoryStateStore()
  const placement = new PathCoordinator()
  const peerTurn = peerEffectQueue()
  const peerScope = { kind: 'folder' as const, id: 'attachments', path: 'Files' }
  const peerKey = 'b'.repeat(43)
  const peerToken = encodeAccessToken({ v: 1, address, key: peerKey, scope: peerScope })
  if (peerState) server.access.set(peerKey, peerScope)
  await adapter.mkdir('Files')
  if (effect !== 'new') {
    await server.create(source, baseline)
    const [item] = server.items.values()
    await adapter.writeBinary(source, new TextEncoder().encode(baseline).buffer, {
      mtime: item.mtime,
    })
    await state.put({
      path: source,
      wirePath: source,
      fileId: item.file_id,
      versionId: item.version_id,
      sha: item.sha,
      size: item.size,
      mtime: item.mtime,
    })
    await state.setCursor(2)
  } else await state.setCursor(1)
  if (peerState) {
    for await (const row of state.all()) await peerState.put(row)
    await peerState.setCursor(await state.getCursor())
  }

  if (effect === 'new') await server.create(target, incoming)
  else if (effect === 'replace') await server.edit(target, incoming)
  else {
    const bytes = new TextEncoder().encode(incoming)
    const sha = await sha256(bytes)
    server.bytes.set(sha, bytes)
    server.rename(source, target, { sha, size: bytes.length, mtime: 2000 })
  }

  let recording = true
  let killed = false
  let receiving = false
  let cancelRun: (() => void) | undefined
  const steps: string[] = []
  const uploaded = new Set<string>()
  let duplicateUpload = false
  const respond = async (url: URL, init?: RequestInit) => {
    const response = await server.respond(url, init)
    if (init?.method === 'PUT' && url.pathname.startsWith('/v2/uploads/') && response.ok) {
      duplicateUpload ||= uploaded.has(url.pathname)
      uploaded.add(url.pathname)
    }
    return response
  }
  const alive = () => {
    if (killed) throw new SyncCancelled()
  }
  const step = (label: string) => {
    receiving ||= label === 'pull-write' || state.metadataKeys('pull-write:').length > 0
    if (!recording || !receiving) return
    steps.push(label)
    if (steps.length === cut) {
      killed = true
      cancelRun?.()
    }
    alive()
  }

  const save = app.saveLocalStorage.bind(app)
  app.saveLocalStorage = (name, value) => {
    alive()
    const changed = JSON.stringify(app.loadLocalStorage(name)) !== JSON.stringify(value)
    save(name, value)
    if (changed) step('host journal')
  }
  for (const name of [
    'write',
    'writeBinary',
    'appendBinary',
    'rename',
    'remove',
    'mkdir',
  ] as const) {
    const effect = Reflect.get(adapter, name) as (...args: unknown[]) => Promise<void>
    if (!effect) continue
    Reflect.set(adapter, name, async (...args: unknown[]) => {
      alive()
      await effect.apply(adapter, args)
      const path = String(args[0])
      const role = path.startsWith('.')
        ? path
            .split('/')
            .at(-1)
            ?.replace(/^[a-f0-9-]{36}/, 'id')
        : path
      step(name + ' ' + role)
    })
  }
  const revision = () => Reflect.get(state, 'revision')
  Reflect.set(state, 'publicationFence', () => alive)
  for (const name of [
    'setMeta',
    'put',
    'delete',
    'setCursor',
    'setJournal',
    'transaction',
  ] as const) {
    const effect = state[name] as (...args: never[]) => Promise<unknown>
    Reflect.set(state, name, async (...args: never[]) => {
      alive()
      const before = revision()
      const result = await effect.apply(state, args)
      if (before !== revision()) step(name === 'setMeta' ? String(args[0]).split(':')[0] : name)
      return result
    })
  }

  const token = encodeAccessToken({ v: 1, address, key, scope })
  const client = new V2EngineClient(token, {
    fetch: async (input, init) => {
      const url = new URL(String(input))
      if (killed) return new Response(null, { status: 404 })
      if (url.pathname.endsWith('/content')) receiving = true
      const response = await respond(url, init)
      if (init?.method === 'POST' || init?.method === 'PUT') step('server ' + init.method)
      return response
    },
  })
  const run = async (desktop = false) => {
    const ledger = desktop ? peerState! : state
    const other = desktop ? state : peerState
    const phoneAdapter = app.vault.adapter
    if (desktop) {
      app.vault.adapter = { ...phoneAdapter }
      withDesktopFs(app)
    }
    const disk = new ObsidianFileSystem(app as never, {
      journalOwner: desktop ? 'desktop' : 'sample',
    })
    expect(disk.fileIdentity !== undefined).toBe(desktop)
    const peers =
      other &&
      peerPublications({
        state: ledger,
        physical: (path) => path,
        local: (path) => path,
        hasPeers: () => true,
        overlaps: () => true,
        readPeers: async (read) => [await read(other)],
        indexed: (path) => disk.peerIndexedFile(path),
      })
    const engine = new SyncEngine({
      fs: coordinatedFileSystem(engineRemovalFileSystem(disk), placement),
      state: ledger,
      client: desktop
        ? new V2EngineClient(peerToken, {
            fetch: (input, init) => respond(new URL(String(input)), init),
          })
        : client,
      peerPublications: peers && {
        ...peers,
        reconciliationOwner: desktop ? 'desktop' : 'phone',
        withEffectTurn: peerTurn,
      },
      selective: selectiveDefaults(),
      log: () => {},
    })
    cancelRun = () => engine.pause()
    try {
      await disk.recover()
      await engine.sync()
      return (await engine.waitingFiles()).length + (await engine.heldDeletes()).length
    } finally {
      await engine.stop()
      cancelRun = undefined
      app.vault.adapter = phoneAdapter
    }
  }

  try {
    await run()
  } catch (error) {
    if (!killed) throw error
  }
  if (!Number.isFinite(cut)) return { steps, issues: [] }
  expect(killed).toBe(true)
  killed = false
  recording = false
  if (edited) {
    const { files } = await adapter.list('Files')
    if (recreateSource) {
      expect(files).toContain(target)
      expect(files).not.toContain(source)
    }
    const path =
      !recreateSource && files.includes(target) ? target : effect === 'new' ? target : source
    await adapter.writeBinary(path, new TextEncoder().encode(local).buffer, { mtime: 3000 })
  }
  let waiting = 0
  let peerWaiting = 0
  let restartError: unknown = null
  if (peerStart === 'before') peerWaiting = await run(true)
  for (let start = 0; start < 3; start++) {
    app.vault.adapter = new Proxy(adapter, {})
    try {
      waiting = await run()
      if (peerState && (peerStart === 'after' || start > 0)) peerWaiting = await run(true)
      restartError = null
    } catch (error) {
      restartError = error
      continue
    }
    if (
      !waiting &&
      !peerWaiting &&
      !state.metadataKeys('pull-write:').length &&
      !state.metadataKeys('pull-held:').length &&
      (await state.getCursor()) >= (await client.state()).head_seq &&
      (!peerState || (await peerState.getCursor()) >= (await client.state()).head_seq)
    )
      break
  }
  const { files } = await adapter.list('Files')
  const visible = await Promise.all(
    files.map(async (path) => new TextDecoder().decode(await adapter.readBinary(path)))
  )
  for (const { backup } of await new WriteJournal(
    app as never,
    undefined,
    'sample'
  ).currentRecovered()) {
    if (await adapter.exists(backup))
      visible.push(new TextDecoder().decode(await adapter.readBinary(backup)))
  }
  for (const path of (await adapter.list('')).files)
    visible.push(new TextDecoder().decode(await adapter.readBinary(path)))
  const issues: string[] = []
  if (restartError) issues.push('restart failed: ' + String(restartError))
  if (
    waiting ||
    state.metadataKeys('pull-write:').length ||
    state.metadataKeys('pull-held:').length
  )
    issues.push('held')
  if (server.commits.some(({ op }) => op === 'delete')) issues.push('delete')
  if (peerState) {
    if (
      peerWaiting ||
      peerState.metadataKeys('pull-write:').length ||
      peerState.metadataKeys('pull-held:').length
    )
      issues.push('peer held')
    const sentVersions = server.commits.flatMap(({ sha, file_id, path }) =>
      sha ? [JSON.stringify([file_id ?? path, sha])] : []
    )
    if (duplicateUpload || new Set(sentVersions).size !== sentVersions.length)
      issues.push('duplicate upload')
    const head = (await client.state()).head_seq
    for (const [label, ledger] of [
      ['phone', state],
      ['desktop', peerState],
    ] as const) {
      if ((await ledger.getCursor()) < head) issues.push(label + ' cursor behind server head')
      for await (const row of ledger.all()) {
        if (!server.items.has(row.fileId)) issues.push(label + ' retains an obsolete ledger entry')
      }
      for (const item of server.items.values()) {
        const row = await ledger.byFileId(item.file_id)
        if (
          row?.versionId !== item.version_id ||
          row.sha !== item.sha ||
          row.path !== item.path ||
          !(await adapter.exists(row.path)) ||
          (await sha256(new Uint8Array(await adapter.readBinary(row.path)))) !== row.sha
        )
          issues.push(label + ' ledger disagrees with disk')
      }
    }
  }
  if (edited && !visible.includes(local)) issues.push('edit missing')
  if (!edited && (!files.includes(target) || !visible.includes(incoming)))
    issues.push('pull incomplete')
  if (
    recreateSource &&
    (!files.includes(source) || !files.includes(target) || !visible.includes(incoming))
  )
    issues.push('recreated source not separated from the move')
  return { steps, issues }
}

it.concurrent.each(effects)(
  'recovers every durable phone pull cut for %s',
  async (effect) => {
    const { steps } = await trial(effect, Infinity)
    expect(steps.length).toBeGreaterThan(0)
    const failures = []
    for (let cut = 1; cut <= steps.length; cut++) {
      for (const edited of [false, true]) {
        const result = await trial(effect, cut, edited)
        if (result.issues.length)
          failures.push({ cut, step: result.steps.at(-1), edited, issues: result.issues })
      }
    }
    console.debug('Phone pull cuts', JSON.stringify({ effect, cuts: steps.length, failures }))
    expect(failures).toEqual([])
  },
  55000
)

it.each([
  ['replace', 'before'],
  ['replace', 'after'],
  ['changed move', 'before'],
  ['changed move', 'after'],
] as const)(
  'recovers each interrupted phone %s with an overlapping desktop connection running %s restart',
  async (effect, order) => {
    const { steps } = await trial(effect, Infinity, false, false, order)
    expect(steps.length).toBeGreaterThan(0)
    const failures = []
    for (let cut = 1; cut <= steps.length; cut++) {
      const { issues } = await trial(effect, cut, true, false, order)
      if (issues.length) failures.push({ cut, step: steps[cut - 1], issues })
    }
    expect(failures).toEqual([])
  },
  25000
)

it.each(['move', 'changed move'] as const)(
  'leaves a recreated phone source beside a %s',
  async (effect) => {
    const { steps } = await trial(effect, Infinity)
    const moved = steps.indexOf('rename victim')
    expect(moved).toBeGreaterThanOrEqual(0)
    expect((await trial(effect, moved + 1, true, true)).issues).toEqual([])
  }
)
