import { expect, it, vi } from 'vitest'
import {
  adapterPathGate,
  adapterEngineReceiver,
  ungatedAdapterMethod,
  checkedVaultPort,
  vaultInstallationEpoch,
  nativeOf,
  folderMutations,
  guardedVaultAdapter,
  vaultPathKey,
} from '@/sync/vaultPathLinks'
import { ChangeTracker } from '@/ai/rewind/ChangeTracker'
import { applyRestore, planRestore } from '@/ai/rewind/restore'
import { VaultFs } from '@/ai/rewind/vaultFs'
import type { App } from 'obsidian'
import { buildFakeVault } from '../helpers/fakeVault'
import { queueBinaryAdapter } from '../helpers/queuedBinaryAdapter'
import { deferred } from '../helpers/deferred'

const bytes = new TextEncoder().encode('saved').buffer

it.each(['second write', 'first write', 'append'])(
  'keeps one recording when the final state comes from the %s',
  async (ending) => {
    const path = 'Sample.md'
    const app = buildFakeVault([{ path, content: 'original' }])
    const entered = deferred()
    const finish = deferred()
    const modify = app.vault.modify
    app.vault.modify = async function (file, content) {
      if (content === 'first' && ending === 'first write') {
        entered.resolve()
        await finish.promise
      }
      await modify.call(this, file, content)
      if (content === 'first' && ending !== 'first write') {
        entered.resolve()
        await finish.promise
      }
    }
    const tracker = ChangeTracker.install(app as never)
    const record = vi.fn()
    const scope = tracker.scope({ record })
    const file = app.vault.getFileByPath(path)!
    const writing = scope.app.vault.modify(file, 'first')
    await entered.promise
    try {
      if (ending === 'append') await scope.app.vault.append(file, ' appended')
      else await scope.app.vault.modify(file, 'second')
    } finally {
      finish.resolve()
      await writing
      scope.close()
      tracker.uninstall()
    }
    expect(await app.vault.read(file)).toBe(
      ending === 'append' ? 'first appended' : ending === 'first write' ? 'first' : 'second'
    )
    expect(record).toHaveBeenCalledOnce()
    expect(record.mock.calls[0][1][0].uncertain).toBeUndefined()
  }
)

it('marks a paused append uncertain across a swap of excluded folders', async () => {
  const path = 'Sample.abchat/Note.md'
  const app = buildFakeVault([
    { path, content: 'original' },
    { path: 'Replacement.abchat/Note.md', content: 'foreign' },
  ])
  const entered = deferred()
  const finish = deferred()
  const append = app.vault.append
  app.vault.append = async function (...args) {
    await append.apply(this, args)
    entered.resolve()
    await finish.promise
  }
  const tracker = ChangeTracker.install(app as never)
  const record = vi.fn()
  const scope = tracker.scope({ record })
  const writing = scope.app.vault.append(app.vault.getFileByPath(path)!, ' agent')
  await entered.promise
  try {
    await app.vault.rename(app.vault.getAbstractFileByPath('Sample.abchat')!, '.trash/Old')
    await app.vault.rename(app.vault.getAbstractFileByPath('Replacement.abchat')!, 'Sample.abchat')
  } finally {
    finish.resolve()
    await writing
    scope.close()
    tracker.uninstall()
  }
  expect(await app.vault.adapter.read(path)).toBe('foreign')
  expect(record.mock.calls[0][1]).toEqual([expect.objectContaining({ path, uncertain: true })])
})

it('does no pairwise path comparisons among concurrent unowned writes', async () => {
  const paths = Array.from({ length: 24 }, (_, i) => `sample-op-${i}.md`)
  const app = buildFakeVault(paths.map((path) => ({ path, content: 'original' })))
  const release = deferred()
  app.vault.modify = () => release.promise
  const tracker = ChangeTracker.install(app as never)
  let comparisons = 0
  const startsWith = String.prototype.startsWith
  const inspect = vi.spyOn(String.prototype, 'startsWith').mockImplementation(function (
    this: string,
    prefix,
    position
  ) {
    if (/^sample-op-\d+\.md\/$/.test(prefix)) comparisons++
    return startsWith.call(this, prefix, position)
  })
  const writes = paths.map((path) => app.vault.modify(app.vault.getFileByPath(path)!, 'host'))
  try {
    expect(comparisons).toBe(0)
  } finally {
    inspect.mockRestore()
    release.resolve()
    await Promise.all(writes)
    tracker.uninstall()
  }
})

it('still protects a recording started after a competing unowned write begins', async () => {
  const path = 'Sample.md'
  const app = buildFakeVault([{ path, content: 'original' }])
  const file = app.vault.getFileByPath(path)!
  const entered = deferred()
  const release = deferred()
  const modify = app.vault.modify
  app.vault.modify = async function (file, content) {
    await modify.call(this, file, content)
    if (content === 'host edit') {
      entered.resolve()
      await release.promise
    }
  }
  const tracker = ChangeTracker.install(app as never)
  const writing = app.vault.modify(file, 'host edit')
  await entered.promise
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record })
    await scope.app.vault.modify(file, 'agent edit')
    scope.close()
    expect(record.mock.calls[0][1]).toEqual([expect.objectContaining({ path, uncertain: true })])
  } finally {
    release.resolve()
    await writing
    tracker.uninstall()
  }
})

it('keeps a write unowned if its scope starts accepting during a nested adapter call', async () => {
  const path = 'Sample.md'
  const app = buildFakeVault([{ path, content: 'original' }])
  const file = app.vault.getFileByPath(path)!
  let accepting = false
  app.vault.modify = async function (file, content) {
    accepting = true
    await this.adapter.write(file.path, content)
  }
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record, accepts: () => accepting })
    await scope.app.vault.modify(file, 'unowned')
    expect(record).not.toHaveBeenCalled()
    await scope.app.vault.modify(file, 'owned')
    expect(record).toHaveBeenCalledOnce()
    scope.close()
  } finally {
    tracker.uninstall()
  }
})

it('can install and open a rewind scope on a vault whose root cannot be probed', async () => {
  const app = buildFakeVault([{ path: 'Sample.md', content: 'original' }])
  const base = vi.fn(() => '/sample-vault')
  Object.assign(app.vault.adapter, { getBasePath: base })
  const probe = vi.fn(() => {
    throw Error('Sample root is read-only')
  })
  vi.stubGlobal(
    'require',
    vi.fn(() => ({ mkdtempSync: probe }))
  )
  try {
    const tracker = ChangeTracker.install(app as never)
    const record = vi.fn()
    const scope = tracker.scope({ record })
    await scope.app.vault.modify(app.vault.getFileByPath('Sample.md')!, 'changed')
    scope.close()
    expect(record).toHaveBeenCalledOnce()
    expect(base).not.toHaveBeenCalled()
    expect(probe).not.toHaveBeenCalled()
    expect(() => vaultPathKey(app.vault as never)).toThrow('Sample root is read-only')
  } finally {
    ChangeTracker.get()?.uninstall()
    vi.unstubAllGlobals()
  }
})

it.each(['public parent', 'native parent', 'native empty'] as const)(
  'keeps a child edit certain during %s mkdir',
  async (kind) => {
    const path = 'Sample/Note.md'
    const app = buildFakeVault([{ path, content: 'original' }])
    const mkdir = vi.fn(async () => {})
    if (kind.startsWith('native')) {
      Object.assign(app.vault.adapter, {
        getFullPath: (local: string) => (local ? '/sample-vault/' + local : '/sample-vault'),
        fsPromises: {
          realpath: async (path: string) => path,
          lstat: async () => ({
            dev: 1,
            ino: 1,
            isDirectory: () => true,
            isSymbolicLink: () => false,
          }),
          open: async () => {
            throw Error('mkdir should not open a file')
          },
          mkdir,
        },
      })
    }
    const entered = deferred()
    const release = deferred()
    const modify = app.vault.modify
    app.vault.modify = async function (...args) {
      await modify.apply(this, args)
      entered.resolve()
      await release.promise
    }
    const tracker = ChangeTracker.install(app as never)
    try {
      const record = vi.fn()
      const scope = tracker.scope({ record })
      const editing = scope.app.vault.modify(app.vault.getFileByPath(path)!, 'agent edit')
      await entered.promise
      try {
        const adapter = app.vault.adapter
        if (kind === 'public parent') await adapter.mkdir('Sample')
        else await guardedVaultAdapter(adapter).mkdir(kind === 'native empty' ? '' : 'Sample')
      } finally {
        release.resolve()
        await editing
        scope.close()
      }
      expect(mkdir).not.toHaveBeenCalled()
      expect(record.mock.calls[0][1][0].uncertain).toBeUndefined()
    } finally {
      tracker.uninstall()
    }
  }
)

it('keeps the folder recording protected when another caller creates that same folder', async () => {
  const app = buildFakeVault([])
  const entered = deferred()
  const release = deferred()
  const create = app.vault.createFolder
  app.vault.createFolder = async function (...args) {
    const folder = await create.apply(this, args)
    entered.resolve()
    await release.promise
    return folder
  }
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record })
    const creating = scope.app.vault.createFolder('Sample')
    await entered.promise
    try {
      await app.vault.adapter.mkdir('Sample')
    } finally {
      release.resolve()
      await creating
      scope.close()
    }
    expect(record.mock.calls[0][1]).toEqual([
      expect.objectContaining({ path: 'Sample', uncertain: true }),
    ])
  } finally {
    tracker.uninstall()
  }
})

it('holds the folder barrier when a delete starts between watches', async () => {
  const first = 'Sample/First.md'
  const second = 'Sample/Second.md'
  const app = buildFakeVault([
    { path: first, content: 'first' },
    { path: second, content: 'second' },
  ])
  const folder = app.vault.getAbstractFileByPath('Sample')!
  const entered = deferred()
  const release = deferred()
  const remove = app.vault.delete
  app.vault.delete = async function (file) {
    const child = app.vault.getFileByPath(first)!
    await remove.call(this, child)
    app.emit('vault', 'delete', child)
    entered.resolve()
    await release.promise
    await remove.call(this, app.vault.getFileByPath(second)!)
    await remove.call(this, file)
  }
  const tracker = ChangeTracker.install(app as never)
  const scope = tracker.scope({ record: vi.fn() })
  const mutations = folderMutations(app.vault as never)
  const notify = vi.fn()
  mutations.watch(notify)()
  const deleting = scope.app.vault.delete(folder)
  await entered.promise
  const stop = mutations.watch(notify)
  try {
    expect(app.vault.getFileByPath(first)).toBeNull()
    expect(app.vault.getFileByPath(second)).not.toBeNull()
    let settled = false
    const scan = mutations.settled().then(() => {
      settled = true
    })
    await tick()
    expect(settled).toBe(false)
    expect(notify).not.toHaveBeenCalled()
    release.resolve()
    await Promise.all([deleting, scan])
    expect(app.vault.getFileByPath(second)).toBeNull()
  } finally {
    release.resolve()
    await deleting
    stop()
    scope.close()
    tracker.uninstall()
  }
})

it('refuses a move when another scope restores a trash file into its source', async () => {
  const app = buildFakeVault([
    { path: 'Sample.md', content: 'original' },
    { path: '.trash/Other.md', content: 'recovered' },
  ])
  const entered = deferred()
  const finish = deferred()
  const rename = app.vault.rename
  app.vault.rename = async function (...args) {
    await rename.apply(this, args)
    entered.resolve()
    await finish.promise
  }
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const otherRecord = vi.fn()
    const scope = tracker.scope({ record })
    const other = tracker.scope({ record: otherRecord })
    const moving = scope.app.vault.rename(app.vault.getFileByPath('Sample.md')!, 'Moved.md')
    await entered.promise
    try {
      await other.app.vault.adapter.rename('.trash/Other.md', 'Sample.md')
    } finally {
      finish.resolve()
      await moving
      scope.close()
      other.close()
    }
    expect(otherRecord).not.toHaveBeenCalled()
    const [op, changes] = record.mock.calls[0]
    expect(changes).toContainEqual(expect.objectContaining({ path: 'Sample.md', uncertain: true }))
    const fs = new VaultFs(app as unknown as App, (expected) => tracker.checkedApp(expected))
    const plan = await planRestore(
      [{ id: 'entry', chat: 'chat', turn: 'turn', at: 0, op, changes }],
      fs
    )
    expect((await applyRestore(plan, {}, fs, async () => null)).restored).toEqual([])
    expect(await app.vault.adapter.read('Sample.md')).toBe('recovered')
    expect(await app.vault.adapter.read('Moved.md')).toBe('original')
  } finally {
    tracker.uninstall()
  }
})

it('does not journal a direct move into an excluded path', async () => {
  const app = buildFakeVault([{ path: 'sample.md', content: 'original' }])
  await app.vault.adapter.mkdir('.trash')
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record })
    await scope.app.vault.adapter.rename('sample.md', '.trash/sample.md')
    scope.close()
    expect(record).not.toHaveBeenCalled()
    expect(await app.vault.adapter.read('.trash/sample.md')).toBe('original')
  } finally {
    tracker.uninstall()
  }
})

it.each([
  ['vault', 'modify', false],
  ['vault', 'modifyBinary', true],
  ['vault', 'create', false],
  ['vault', 'createBinary', true],
  ['vault', 'process', false],
  ['adapter', 'write', false],
  ['adapter', 'writeBinary', true],
  ['adapter', 'process', false],
] as const)('refuses foreign bytes after %s.%s', async (layer, method, binary) => {
  const path = binary ? 'sample.bin' : 'sample.md'
  const creating = method.startsWith('create')
  const app = buildFakeVault(creating ? [] : [{ path, content: 'original' }])
  const rawWrite = app.vault.adapter.writeBinary.bind(app.vault.adapter)
  const target = layer === 'vault' ? app.vault : app.vault.adapter
  if (layer === 'adapter' && method === 'process') {
    Reflect.set(target, method, async (path: string, update: (text: string) => string) => {
      const text = update(await app.vault.adapter.read(path))
      await rawWrite(path, new TextEncoder().encode(text).buffer)
      return text
    })
  }
  const original = Reflect.get(target, method)
  Reflect.set(target, method, async function (this: unknown, ...args: unknown[]) {
    const result = await original.apply(this, args)
    await rawWrite(path, new TextEncoder().encode('external editor').buffer)
    return result
  })
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record })
    const receiver = layer === 'vault' ? scope.app.vault : scope.app.vault.adapter
    const file = layer === 'vault' && !creating ? app.vault.getFileByPath(path) : path
    const input = binary ? bytes : method === 'process' ? () => 'agent edit' : 'agent edit'
    await Reflect.get(receiver, method).call(receiver, file, input)
    scope.close()
    expect(await app.vault.adapter.read(path)).toBe('external editor')
    await refusesRestore(app as unknown as App, tracker, record)
  } finally {
    tracker.uninstall()
  }
})

it('accepts a whole-text write with CRLF and an initial BOM hidden by the text reader', async () => {
  const path = 'sample.md'
  const app = buildFakeVault([{ path, content: 'original' }])
  const read = app.vault.read.bind(app.vault)
  app.vault.read = async (file) => (await read(file)).replace(/^\uFEFF/, '')
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record })
    const content = '\uFEFFfirst\r\nsecond\r\n'
    const file = app.vault.getFileByPath(path)!
    await scope.app.vault.modify(file, content)
    scope.close()
    expect(await app.vault.readBinary(file)).toEqual(new TextEncoder().encode(content).buffer)
    expect(record.mock.calls[0][1][0].uncertain).toBeUndefined()
  } finally {
    tracker.uninstall()
  }
})

it('retains the gate, epochs and live folder dispatcher across tracker removal and reload', async () => {
  const path = '.sample/log.bin'
  const app = buildFakeVault(
    [
      { path, content: 'original' },
      { path: 'Sample/Note.md', content: 'original' },
    ],
    { appendBinary: true }
  )
  const adapter = app.vault.adapter
  const prototype = Object.create(Object.getPrototypeOf(adapter), {
    appendBinary: { value: adapter.appendBinary, configurable: true, writable: true },
  })
  delete adapter.appendBinary
  Object.setPrototypeOf(adapter, prototype)
  expect(app.vault.getAbstractFileByPath(path)).toBeNull()
  const first = ChangeTracker.install(app as never)
  const epoch = vaultInstallationEpoch(app.vault as never)
  const gate = adapterPathGate(adapter)
  const notify = vi.fn()
  const stop = folderMutations(app.vault as never).watch(notify)
  first.uninstall()
  const before = epoch(path)
  try {
    const entered = deferred()
    const release = deferred()
    const held = gate.run([path], async () => {
      entered.resolve()
      await release.promise
    })
    await entered.promise
    let written = false
    const pending = adapter.appendBinary!(path, bytes).then(() => {
      written = true
    })
    await tick()
    const wroteUnderLease = written
    release.resolve()
    await Promise.all([held, pending])
    expect.soft(wroteUnderLease).toBe(false)
    expect.soft(epoch(path)).not.toBe(before)

    ChangeTracker.install(app as never)
    const afterReload = epoch(path)
    await adapter.appendBinary!(path, bytes)
    expect.soft(epoch(path)).not.toBe(afterReload)
    await app.vault.rename(app.vault.getAbstractFileByPath('Sample')!, 'Moved')
    expect(notify.mock.calls).toEqual([['Sample', 'Moved']])
  } finally {
    stop()
    ChangeTracker.get()?.uninstall()
  }
})

it('keeps an existing scope behind a later lease and inside the later folder watch', async () => {
  const app = buildFakeVault([{ path: 'Sample/Note.md', content: 'original' }])
  const folder = app.vault.getAbstractFileByPath('Sample')!
  const path = 'Sample/Note.md'
  const tracker = ChangeTracker.install(app as never)
  const scope = tracker.scope({ record: vi.fn() })
  const notify = vi.fn()
  const stop = folderMutations(app.vault as never).watch(notify)
  try {
    const epoch = vaultInstallationEpoch(app.vault as never)
    const before = epoch(path)
    const gate = adapterPathGate(app.vault.adapter)
    const entered = deferred()
    const release = deferred()
    const held = gate.run([path], async () => {
      entered.resolve()
      await release.promise
    })
    await entered.promise
    let written = false
    const writing = scope.app.vault.adapter.writeBinary(path, bytes).then(() => {
      written = true
    })
    await tick()
    const wroteUnderLease = written
    release.resolve()
    await Promise.all([held, writing])
    await scope.app.vault.rename(folder, 'Moved')
    expect.soft(wroteUnderLease).toBe(false)
    expect.soft(epoch(path)).not.toBe(before)
    expect(notify.mock.calls).toEqual([['Sample', 'Moved']])
  } finally {
    scope.close()
    stop()
    tracker.uninstall()
  }
})

it('notifies a restarted folder watcher once when the tracker outlives the first watch', async () => {
  const app = buildFakeVault([{ path: 'Sample/Note.md', content: 'original' }])
  const folder = app.vault.getAbstractFileByPath('Sample')!
  const dispatcher = folderMutations(app.vault as never)
  const retired = vi.fn()
  const stop = dispatcher.watch(retired)
  const tracker = ChangeTracker.install(app as never)
  stop()
  const current = vi.fn()
  const close = dispatcher.watch(current)
  try {
    const scope = tracker.scope({ record: vi.fn() })
    try {
      await scope.app.vault.rename(folder, 'Moved')
    } finally {
      scope.close()
    }
    expect(retired).not.toHaveBeenCalled()
    expect(current.mock.calls).toEqual([['Sample', 'Moved']])
  } finally {
    close()
    tracker.uninstall()
  }
})

async function refusesRestore(app: App, tracker: ChangeTracker, record: ReturnType<typeof vi.fn>) {
  const [op, changes, blobs] = record.mock.calls[0]
  const fs = new VaultFs(app, (expected, folders) => tracker.checkedApp(expected, folders))
  const plan = await planRestore(
    [{ id: 'entry', chat: 'chat', turn: 'turn', at: 0, op, changes }],
    fs
  )
  expect(plan.items).toMatchObject([{ conflict: true }])
  const result = await applyRestore(plan, {}, fs, async (hash) => blobs.get(hash) ?? null)
  expect(result.skipped).toEqual([changes[0].path])
}

it('still restores a binary edit owned by the invocation with sync observation active', async () => {
  const app = buildFakeVault([])
  const path = 'sample.bin'
  const file = await app.vault.createBinary(path, bytes)
  queueBinaryAdapter(app.vault.adapter)
  const tracker = ChangeTracker.install(app as never)
  try {
    const record = vi.fn()
    const scope = tracker.scope({ record })
    try {
      await scope.app.vault.modifyBinary(file, new Uint8Array([1, 2]).buffer)
    } finally {
      scope.close()
    }
    const [op, changes, blobs] = record.mock.calls[0]
    const fs = new VaultFs(app as unknown as App, (expected) => tracker.checkedApp(expected))
    const plan = await planRestore(
      [{ id: 'entry', chat: 'chat', turn: 'turn', at: 0, op, changes }],
      fs
    )
    expect(plan.items).toMatchObject([{ conflict: false }])
    expect(
      (await applyRestore(plan, {}, fs, async (hash) => blobs.get(hash) ?? null)).restored
    ).toEqual([path])
    expect(await app.vault.readBinary(file)).toEqual(bytes)
  } finally {
    tracker.uninstall()
  }
})

it('marks a direct binary append after the scoped adapter lease as uncertain', async () => {
  const app = buildFakeVault([], { appendBinary: true })
  const path = 'sample.bin'
  const file = await app.vault.createBinary(path, bytes)
  const entered = deferred()
  const finish = deferred()
  const modify = app.vault.modifyBinary
  app.vault.modifyBinary = async function (...args) {
    await modify.apply(this, args)
    entered.resolve()
    await finish.promise
  }
  const tracker = ChangeTracker.install(app as never)
  try {
    vaultInstallationEpoch(app.vault as never)
    adapterPathGate(app.vault.adapter)
    const record = vi.fn()
    const scope = tracker.scope({ record })
    const writing = scope.app.vault.modifyBinary(file, new Uint8Array([1]).buffer)
    await entered.promise
    try {
      await app.vault.adapter.appendBinary!(path, new Uint8Array([2]).buffer)
    } finally {
      finish.resolve()
      await writing
      scope.close()
    }
    expect(new Uint8Array(await app.vault.readBinary(file))).toEqual(new Uint8Array([1, 2]))
    expect(record.mock.calls[0][1]).toEqual([expect.objectContaining({ path, uncertain: true })])
    await refusesRestore(app as unknown as App, tracker, record)
    expect(new Uint8Array(await app.vault.readBinary(file))).toEqual(new Uint8Array([1, 2]))
  } finally {
    tracker.uninstall()
  }
})

it.each(['install', 'capture'] as const)(
  'marks a native %s before the scoped fingerprint as uncertain',
  async (publication) => {
    const path = 'sample.md'
    const stage = 'stage.md'
    const app = buildFakeVault([
      { path, content: 'original' },
      { path: stage, content: 'remote' },
    ])
    const adapter = app.vault.adapter
    const rename = adapter.rename.bind(adapter)
    const read = adapter.readBinary.bind(adapter)
    const write = adapter.writeBinary.bind(adapter)
    const reconcile = vi.fn(async () => {})
    Object.assign(adapter, {
      getFullPath: (local: string) => local,
      reconcileInternalFile: reconcile,
      fsPromises: {
        rename,
        rmdir: adapter.rmdir.bind(adapter),
        link: async (from: string, to: string) => write(to, await read(from)),
      },
    })
    const entered = deferred()
    const finish = deferred()
    if (publication === 'install') {
      const deleteFile = app.vault.delete
      app.vault.delete = async function (...args) {
        await deleteFile.apply(this, args)
        entered.resolve()
        await finish.promise
      }
    } else {
      const modify = app.vault.modify
      app.vault.modify = async function (...args) {
        await modify.apply(this, args)
        entered.resolve()
        await finish.promise
      }
    }
    const tracker = ChangeTracker.install(app as never)
    try {
      vaultInstallationEpoch(app.vault as never)
      const gate = adapterPathGate(adapter)
      const native = nativeOf(adapter)
      const record = vi.fn()
      const scope = tracker.scope({ record })
      const file = app.vault.getFileByPath(path)!
      const writing =
        publication === 'install'
          ? scope.app.vault.delete(file)
          : scope.app.vault.modify(file, 'agent')
      await entered.promise
      try {
        await gate.run([path, stage], async () => {
          if (publication === 'capture') await native!.rename(path, 'captured.md')
          else await native!.installExclusive!(stage, path)
        })
      } finally {
        finish.resolve()
        await writing
        scope.close()
      }
      expect(reconcile).toHaveBeenCalledWith(path)
      expect(record.mock.calls[0][1]).toEqual([expect.objectContaining({ path, uncertain: true })])
      await refusesRestore(app as unknown as App, tracker, record)
      if (publication === 'capture') {
        expect(await adapter.exists(path)).toBe(false)
        expect(await adapter.read('captured.md')).toBe('agent')
      } else expect(await adapter.read(path)).toBe('remote')
    } finally {
      tracker.uninstall()
    }
  }
)

it('keeps invocation ownership when sync observes a tracked adapter before gating it', async () => {
  const app = buildFakeVault([])
  queueBinaryAdapter(app.vault.adapter)
  const tracker = ChangeTracker.install(app as never)
  try {
    const epoch = vaultInstallationEpoch(app.vault as never)
    const gate = adapterPathGate(app.vault.adapter)
    const record = vi.fn()
    const owned = tracker.scope({ record })
    const before = epoch('sample.md')
    await owned.app.vault.adapter.write('sample.md', 'owned')
    owned.close()
    expect(await app.vault.adapter.read('sample.md')).toBe('owned')
    expect(epoch('sample.md')).not.toBe(before)
    expect(adapterPathGate(app.vault.adapter)).toBe(gate)
    expect(record.mock.calls.map((call) => call[1])).toEqual([
      [{ path: 'sample.md', before: { t: 'missing' }, after: expect.any(String) }],
    ])
  } finally {
    tracker.uninstall()
  }
})

it('lets a checked chat append use its own lease through the observed adapter', async () => {
  const path = 'sample.abchat'
  const app = buildFakeVault([{ path, content: 'first\n' }])
  queueBinaryAdapter(app.vault.adapter)
  app.vault.append = async function (file, data) {
    await this.adapter.write(file.path, (await this.adapter.read(file.path)) + data)
  }
  const tracker = ChangeTracker.install(app as never)
  try {
    const epoch = vaultInstallationEpoch(app.vault as never)
    const gate = adapterPathGate(app.vault.adapter)
    const file = app.vault.getFileByPath(path)!
    const before = epoch(path)
    const receiver = Object.create(app.vault) as typeof app.vault
    receiver.adapter = adapterEngineReceiver(app.vault.adapter) as typeof receiver.adapter
    await gate.run([path], () => receiver.append(file, 'second\n'))
    expect(await app.vault.read(file)).toBe('first\nsecond\n')
    expect(epoch(path)).not.toBe(before)
  } finally {
    tracker.uninstall()
  }
})

it.each([false, true])(
  'bounds acquisition behind an ordinary mutation (reentrant=%s)',
  async (reentrant) => {
    vi.useFakeTimers()
    const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
    const entered = deferred(),
      finish = deferred()
    const app = buildFakeVault([])
    const original = app.vault.adapter.writeBinary
    let acquiring: Promise<unknown>
    const port = checkedVaultPort(app.vault as never, app.vault.adapter as never, {
      ready() {},
      effect: (work) => work(),
    })
    app.vault.adapter.writeBinary = async function (...args) {
      entered.resolve()
      await finish.promise
      if (reentrant) await acquiring
      await original.apply(this, args)
    }
    adapterPathGate(app.vault.adapter)
    const saving = app.vault.adapter.writeBinary('sample.md', bytes)
    await entered.promise
    let result: unknown
    acquiring = port
      .acquire(['sample.md'])
      .then(
        (release) => {
          release()
          return 'acquired'
        },
        (error: unknown) => error
      )
      .then((answer) => {
        result = answer
        return answer
      })
    try {
      await vi.advanceTimersByTimeAsync(1999)
      expect(result).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      expect(result).toMatchObject({ leaseExpired: true })
      finish.resolve()
      await saving
      await acquiring
      expect(await app.vault.adapter.read('sample.md')).toBe('saved')
      expect(loud).toHaveBeenCalledOnce()
    } finally {
      finish.resolve()
      // Failed pre-fix assertions must not wait on the intentionally deadlocked wrapper.
      loud.mockRestore()
      vi.useRealTimers()
    }
  }
)

it('does not multiply the save deadline through queued checked leases', async () => {
  vi.useFakeTimers()
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = buildFakeVault([])
  const port = checkedVaultPort(app.vault as never, app.vault.adapter as never, {
    ready() {},
    effect: (work) => work(),
  })
  const first = await port.acquire(['sample.md'])
  const second = port.acquire(['sample.md']).then(
    (release) => ({ release }),
    (error: unknown) => ({ error })
  )
  let saved = false
  const pending = app.vault.adapter.writeBinary('sample.md', bytes).then(() => {
    saved = true
  })
  try {
    await vi.advanceTimersByTimeAsync(2000)
    expect(saved).toBe(true)
  } finally {
    first()
    const next = await second
    if ('release' in next) next.release()
    await pending
    loud.mockRestore()
    vi.useRealTimers()
  }
})

it('revokes an overdue checked lease without dropping the waiting save', async () => {
  vi.useFakeTimers()
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = buildFakeVault([])
  const port = checkedVaultPort(app.vault as never, app.vault.adapter as never, {
    ready() {},
    effect: (work) => work(),
  })
  const release = await port.acquire(['sample.md'])
  let saved = false
  const pending = app.vault.adapter.writeBinary('sample.md', bytes).then(() => {
    saved = true
  })
  try {
    await vi.advanceTimersByTimeAsync(1999)
    expect(saved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(saved).toBe(true)
    expect(() => Reflect.get(release, 'check')()).toThrow('lease')
    expect(loud).toHaveBeenCalledOnce()
  } finally {
    release()
    await pending
    loud.mockRestore()
    vi.useRealTimers()
  }
})
it('keeps a working checked lease until a save has waited two seconds for it', async () => {
  vi.useFakeTimers()
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = buildFakeVault([])
  const port = checkedVaultPort(app.vault as never, app.vault.adapter as never, {
    ready() {},
    effect: (work) => work(),
  })
  const release = await port.acquire(['sample.md'])
  let saved = false,
    pending: Promise<void> | undefined
  const work = async (steps: number) => {
    for (let step = 0; step < steps; step++) {
      await vi.advanceTimersByTimeAsync(500)
      release.check()
    }
  }
  try {
    await work(20)
    // Saves of other files never shorten it.
    await app.vault.adapter.writeBinary('other.md', bytes)
    await work(4)
    pending = app.vault.adapter.writeBinary('sample.md', bytes).then(() => {
      saved = true
    })
    // Progress no longer extends it: the save must not wait for a long operation.
    await work(3)
    await vi.advanceTimersByTimeAsync(499)
    expect(saved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(saved).toBe(true)
    expect(() => release.check()).toThrow('lease')
    expect(loud).toHaveBeenCalledOnce()
  } finally {
    release()
    await pending
    loud.mockRestore()
    vi.useRealTimers()
  }
})

it.each([260, 490])(
  'gives a step begun %i ms into a checked lease the whole time limit',
  async (progress) => {
    vi.useFakeTimers()
    const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = buildFakeVault([])
    const port = checkedVaultPort(app.vault as never, app.vault.adapter as never, {
      ready() {},
      effect: (work) => work(),
    })
    const release = await port.acquire(['sample.md'])
    try {
      await vi.advanceTimersByTimeAsync(progress)
      release.check()
      // Steps that each take most of the limit, none of them stuck.
      for (let step = 0; step < 5; step++) {
        await vi.advanceTimersByTimeAsync(1990)
        expect(() => release.check()).not.toThrow()
      }
      await vi.advanceTimersByTimeAsync(1999)
      expect(loud).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(loud).toHaveBeenCalledOnce()
      expect(() => release.check()).toThrow('lease')
    } finally {
      release()
      loud.mockRestore()
      vi.useRealTimers()
    }
  }
)

it('counts a save behind a queued checked lease from when the save began to wait', async () => {
  vi.useFakeTimers()
  const loud = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = buildFakeVault([])
  const port = checkedVaultPort(app.vault as never, app.vault.adapter as never, {
    ready() {},
    effect: (work) => work(),
  })
  const first = await port.acquire(['sample.md'])
  const queued = port.acquire(['sample.md'])
  let saved = false
  const pending = app.vault.adapter.writeBinary('sample.md', bytes).then(() => {
    saved = true
  })
  let second: Awaited<typeof queued> | undefined
  try {
    await vi.advanceTimersByTimeAsync(1000)
    first()
    second = await queued
    await vi.advanceTimersByTimeAsync(500)
    second.check()
    await vi.advanceTimersByTimeAsync(499)
    expect(saved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(saved).toBe(true)
  } finally {
    first()
    second?.()
    await pending
    loud.mockRestore()
    vi.useRealTimers()
  }
})
const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

it.each([
  'write',
  'writeBinary',
  'append',
  'appendBinary',
  'process',
  'rename',
  'copy',
  'remove',
  'rmdir',
  'trashSystem',
  'trashLocal',
])('serializes %s with an overlapping checked operation', async (name) => {
  let changed = false
  const adapter: Record<string, (...args: string[]) => Promise<void>> = {
    [name]: async () => {
      changed = true
    },
  }
  const gate = adapterPathGate(adapter)
  let release!: () => void
  const held = gate.run(
    ['folder/file.bin'],
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  const pending = adapter[name]('folder', 'other')
  await tick()
  expect(changed).toBe(false)
  release()
  await Promise.all([held, pending])
  expect(changed).toBe(true)
})

it('locks both move paths but lets unrelated saves proceed', async () => {
  const moved: string[] = []
  const adapter = {
    rename: async (_from: string, to: string) => {
      moved.push(to)
    },
    write: async (path: string) => {
      moved.push(path)
    },
  }
  const gate = adapterPathGate(adapter)
  let release!: () => void
  const held = gate.run(
    ['destination/file'],
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  const pending = adapter.rename('source', 'destination')
  await adapter.write('unrelated')
  expect(moved).toEqual(['unrelated'])
  release()
  await Promise.all([held, pending])
  expect(moved).toEqual(['unrelated', 'destination'])
})

it.each(['before', 'after'] as const)(
  'keeps nested adapter writes live with tracking installed %s the gate',
  async (when) => {
    const app = buildFakeVault([])
    let tracker: ChangeTracker | undefined
    try {
      if (when === 'before') tracker = ChangeTracker.install(app as never)
      const gate = adapterPathGate(app.vault.adapter)
      if (when === 'after') tracker = ChangeTracker.install(app as never)
      await gate.run(['sample.md'], async () => {
        const method = ungatedAdapterMethod(app.vault.adapter.write as never)
        await method.call(adapterEngineReceiver(app.vault.adapter), 'sample.md', 'saved')
      })
      expect(await app.vault.adapter.read('sample.md')).toBe('saved')
      tracker!.uninstall()
      let release!: () => void
      const held = gate.run(
        ['sample.md'],
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      let saved = false
      const pending = app.vault.adapter.writeBinary('sample.md', bytes).then(() => {
        saved = true
      })
      await tick()
      expect(saved).toBe(false)
      release()
      await Promise.all([held, pending])
      expect(saved).toBe(true)
    } finally {
      tracker?.uninstall()
    }
  }
)

it('releases exclusion after a rejected mutation', async () => {
  let fail = true
  const adapter = {
    write: async (_path: string) => {
      if (fail) throw new Error('cancelled')
    },
  }
  adapterPathGate(adapter)
  await expect(adapter.write('sample')).rejects.toThrow('cancelled')
  fail = false
  await adapter.write('sample')
})

it.each(['before', 'after'] as const)(
  'keeps owned writes certain with tracking installed %s the gate',
  async (when) => {
    const app = buildFakeVault([])
    queueBinaryAdapter(app.vault.adapter)
    let tracker: ChangeTracker | undefined
    try {
      if (when === 'before') tracker = ChangeTracker.install(app as never)
      adapterPathGate(app.vault.adapter)
      if (when === 'after') tracker = ChangeTracker.install(app as never)
      const record = vi.fn()
      const owned = tracker!.scope({ record })
      await owned.app.vault.adapter.write('sample.md', 'owned')
      owned.close()
      expect(record).toHaveBeenCalledOnce()
      expect(record.mock.calls[0][1]).toEqual([
        expect.objectContaining({ path: 'sample.md', after: expect.any(String) }),
      ])
      expect(record.mock.calls[0][1][0].uncertain).not.toBe(true)
    } finally {
      tracker?.uninstall()
    }
  }
)
