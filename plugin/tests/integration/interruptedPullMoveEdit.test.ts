import { expect, it, vi } from 'vitest'
import { sha256 } from '@abele/sync-sdk/core'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { offloadConnections } from '../helpers/offloadConnections'

it.each([true, false])(
  'keeps both attachment versions after a changed rename (desktop=%s)',
  async (desktop) => {
    const original = 'Files/sample.bin'
    const target = 'Files/renamed.bin'
    const incoming = 'Incoming attachment'
    const local = 'An offline attachment edit'
    const fixture = await offloadConnections([{ path: original, content: 'Starting attachment' }], {
      everyStep: true,
      desktop,
    })
    try {
      const { id, server } = await fixture.add('sample', '/')
      const [base] = server.items.values()
      const bytes = new TextEncoder().encode(incoming)
      const sha = await sha256(bytes)
      server.bytes.set(sha, bytes)
      server.rename(original, target, { sha, size: bytes.length, mtime: base.mtime + 1000 })
      const before = server.commits.length
      fixture.killAt(
        (step) =>
          step.startsWith('saving pull intent ') &&
          JSON.parse(step.slice('saving pull intent '.length)).moveCompleted === true
      )
      await fixture.ui.sync(id).catch(() => {})
      expect(fixture.killed).toMatch(/^saving pull intent /)
      await fixture.restart(async () => {
        expect(await fixture.app.vault.adapter.read(target)).toBe('Starting attachment')
        expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
        await fixture.app.vault.adapter.writeBinary(target, new TextEncoder().encode(local).buffer)
      })
      await fixture.running(id)
      await fixture.ui.sync(id)
      const { files } = await fixture.app.vault.adapter.list('Files')
      const contents = await Promise.all(files.map((path) => fixture.app.vault.adapter.read(path)))
      expect(contents.sort()).toEqual([incoming, local].sort())
      expect(server.commits.slice(before).filter(({ op }) => op === 'delete')).toEqual([])
      await fixture.withLedger(id, async (store) => {
        expect(await store.metadataKeys('pull-write:')).toEqual([])
        expect(await store.metadataKeys('pull-held:')).toEqual([])
      })
    } finally {
      await fixture.close()
    }
  },
  30000
)

it.each([
  [true, false],
  [false, false],
  [true, true],
  [false, true],
] as const)(
  'uploads an offline edit after an interrupted pull move (desktop=%s, second cut=%s)',
  async (desktop, secondCut) => {
    const original = 'Notes/start.md'
    const target = 'Notes/moved.md'
    const edited = desktop && secondCut ? 'A longer edit' + ' after the move' : 'Changed text!'
    const fixture = await offloadConnections([{ path: original, content: 'Starting text' }], {
      everyStep: true,
      desktop,
    })
    try {
      const { id, server } = await fixture.add('sample', '/')
      server.rename(original, target)
      const before = server.commits.length
      let evidence:
        | { sourceIdentity?: string; moveCompleted?: true; base: { size: number; mtime: number } }
        | undefined
      fixture.killAt((step) => {
        if (step.startsWith('saving pull intent ')) {
          evidence = JSON.parse(step.slice('saving pull intent '.length))
          return !desktop && evidence?.moveCompleted === true
        }
        return desktop && step.startsWith('link ') && step.endsWith('/' + target)
      })
      await fixture.ui.sync(id).catch(() => {})
      expect(fixture.killed).toMatch(desktop ? /^link / : /^saving pull intent /)
      expect(evidence).toMatchObject(
        desktop ? { sourceIdentity: expect.any(String) } : { moveCompleted: true }
      )
      await fixture.restart(async () => {
        expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
        expect(await fixture.app.vault.adapter.read(target)).toBe('Starting text')
        const { mtime, size } = (await fixture.app.vault.adapter.stat(target))!
        if (!desktop) expect(evidence?.base).toMatchObject({ size, mtime })
        await fixture.app.vault.adapter.writeBinary(
          target,
          new TextEncoder().encode(edited).buffer,
          {
            mtime,
          }
        )
        if (secondCut) {
          fixture.killAt((step) =>
            desktop
              ? step.startsWith('link ') && step.endsWith('/' + original)
              : step.startsWith('rename ') && step.endsWith(' to ' + original)
          )
        }
      })
      if (secondCut) {
        await vi.waitFor(
          () => expect(fixture.killed).toMatch(desktop ? /^link / : /^rename /),
          5000
        )
        await fixture.restart(async () => {
          expect(await fixture.app.vault.adapter.read(original)).toBe(edited)
          expect(await fixture.app.vault.adapter.exists(target)).toBe(false)
        })
      }
      await fixture.running(id)
      await fixture.ui.sync(id)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toEqual([])
      expect(server.contents()).toEqual({ [target]: edited })
      expect(
        await fixture.withLedger(id, (store) => store.metadataKeys('recovered-move-edit:'))
      ).toEqual([])
      expect(fixture.app.vault.getFiles().map((file) => file.path)).toEqual([target])

      await fixture.app.vault.adapter.remove(target)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toHaveLength(1)
      expect(server.contents()).toEqual({})
    } finally {
      await fixture.close()
    }
  },
  30000
)

it.each([true, false])(
  'uploads an edit as the next version of a recovered attachment rename (desktop=%s)',
  async (desktop) => {
    const original = 'Files/sample.bin'
    const target = 'Files/renamed.bin'
    const fixture = await offloadConnections([{ path: original, content: 'Starting bytes' }], {
      everyStep: true,
      desktop,
    })
    try {
      const { id, server } = await fixture.add('sample', '/')
      const fileId = [...server.items.keys()][0]
      server.rename(original, target)
      const before = server.commits.length
      fixture.killAt(
        (step) =>
          step.startsWith('saving pull intent ') &&
          JSON.parse(step.slice('saving pull intent '.length)).moveCompleted === true
      )
      await fixture.ui.sync(id).catch(() => {})
      expect(fixture.killed).toMatch(/^saving pull intent /)
      await fixture.restart(async () => {
        expect(await fixture.app.vault.adapter.read(target)).toBe('Starting bytes')
        expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
        await fixture.app.vault.adapter.writeBinary(
          target,
          new TextEncoder().encode('Edited attachment bytes').buffer
        )
      })
      await fixture.running(id)
      await fixture.ui.sync(id)
      expect(server.contents()).toEqual({ [target]: 'Edited attachment bytes' })
      expect([...server.items.keys()]).toEqual([fileId])
      expect(
        server.commits
          .slice(before)
          .filter(({ op }) => op !== 'mkdir')
          .map(({ op }) => op)
      ).toEqual(['modify'])
      expect(fixture.app.vault.getFiles().map(({ path }) => path)).toEqual([target])
      await fixture.withLedger(id, async (store) => {
        expect(await store.metadataKeys('pull-write:')).toEqual([])
        expect(await store.metadataKeys('pull-held:')).toEqual([])
      })

      const commits = server.commits.length
      const downloads = server.downloads.length
      const read = vi.spyOn(fixture.app.vault.adapter, 'readBinary')
      const write = vi.spyOn(fixture.app.vault.adapter, 'writeBinary')
      const native = Reflect.get(fixture.app.vault.adapter, 'fsPromises') as
        | { open(path: string, flags: number): Promise<unknown> }
        | undefined
      const open = native && vi.spyOn(native, 'open')
      for (let start = 0; start < 3; start++) {
        await fixture.restart()
        await fixture.running(id)
        await fixture.ui.sync(id)
      }
      expect(server.downloads).toHaveLength(downloads)
      expect(read.mock.calls.filter(([path]) => path === target)).toEqual([])
      expect(write.mock.calls.filter(([path]) => path === target)).toEqual([])
      expect(open?.mock.calls.filter(([path]) => path.endsWith('/' + target)) ?? []).toEqual([])
      expect(server.commits).toHaveLength(commits)
    } finally {
      await fixture.close()
    }
  },
  30000
)

it.each([
  [true, false, 0, false],
  [false, false, 0, false],
  [true, true, 0, false],
  [false, true, 0, false],
  [true, false, 9, false],
  [true, false, 9, true],
] as const)(
  'finishes a move with both names absent (desktop=%s, second cut=%s, other deletes=%s, uninterrupted control=%s)',
  async (desktop, secondCut, otherDeletes, control) => {
    const original = 'Notes/start.md'
    const target = 'Notes/moved.md'
    const others = otherDeletes
      ? Array.from({ length: 39 }, (_, i) => ({
          path: `Notes/other-${i}.md`,
          content: `Other text ${i}`,
        }))
      : []
    const fixture = await offloadConnections(
      [{ path: original, content: 'Tracked text' }, ...others],
      { everyStep: true, desktop }
    )
    try {
      const { id, server } = await fixture.add('sample', '/')
      server.rename(original, target)
      const before = server.commits.length
      if (!control) {
        fixture.killAt(
          (step) =>
            step.startsWith('saving pull intent ') &&
            JSON.parse(step.slice('saving pull intent '.length)).moveCompleted === true
        )
        await fixture.ui.sync(id).catch(() => {})
        expect(fixture.killed).toMatch(/^saving pull intent /)
      }
      await fixture.restart(async () => {
        if (!control) {
          expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
          expect(await fixture.app.vault.adapter.read(target)).toBe('Tracked text')
          await fixture.app.vault.adapter.remove(target)
        }
        for (const { path } of others.slice(0, otherDeletes))
          await fixture.app.vault.adapter.remove(path)
        if (secondCut) {
          fixture.killAt((step) =>
            desktop
              ? step.startsWith('link ') && step.endsWith('/' + target)
              : step.startsWith('rename ') && step.endsWith(' to ' + target)
          )
        }
      })
      if (secondCut) {
        await vi.waitFor(
          () => expect(fixture.killed).toMatch(desktop ? /^link / : /^rename /),
          5000
        )
        await fixture.restart()
      }
      await fixture.running(id)
      await fixture.ui.sync(id)
      await fixture.ui.sync(id)
      const deletes = server.commits.slice(before).filter((op) => op.op === 'delete')
      expect(deletes).toEqual([])
      expect(server.contents()).toEqual({
        [target]: 'Tracked text',
        ...Object.fromEntries(others.map(({ path, content }) => [path, content])),
      })
      expect(await fixture.app.vault.adapter.read(target)).toBe('Tracked text')
      expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
      const held = await fixture.ui.runtimes.get(id)!.heldDeletes?.()
      expect(held?.map(({ path }) => path).sort()).toEqual(
        others
          .slice(0, otherDeletes)
          .map(({ path }) => path)
          .sort()
      )
      await fixture.withLedger(id, async (store) => {
        expect(await store.metadataKeys('pull-write:')).toEqual([])
        expect(await store.metadataKeys('pull-held:')).toEqual([])
      })
      if (!otherDeletes) {
        await fixture.app.vault.adapter.remove(target)
        await fixture.ui.sync(id)
        expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toHaveLength(1)
        expect(server.contents()).toEqual({})
      }
    } finally {
      await fixture.close()
    }
  },
  60000
)

it.each([true, false])(
  'keeps an unrelated destination after a crash before the move (desktop=%s)',
  async (desktop) => {
    const original = 'Notes/original.md'
    const target = 'Notes/destination.md'
    const fixture = await offloadConnections([{ path: original, content: 'Tracked text' }], {
      everyStep: true,
      desktop,
    })
    try {
      const { id, server } = await fixture.add('sample', '/')
      server.rename(original, target)
      const before = server.commits.length
      fixture.killAt((step) => step.startsWith('saving pull intent '))
      await fixture.ui.sync(id).catch(() => {})
      expect(fixture.killed).toMatch(/^saving pull intent /)
      await fixture.restart(async () => {
        expect(await fixture.app.vault.adapter.read(original)).toBe('Tracked text')
        expect(await fixture.app.vault.adapter.exists(target)).toBe(false)
        await fixture.app.vault.adapter.write(target, 'Independent text')
      })
      await fixture.running(id)
      await fixture.ui.sync(id)
      expect(await fixture.app.vault.adapter.read(original)).toBe('Tracked text')
      expect(await fixture.app.vault.adapter.read(target)).toBe('Independent text')
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toEqual([])
      expect(server.contents()[target]).toBe('Tracked text')
    } finally {
      await fixture.close()
    }
  },
  30000
)

it.each([true, false])(
  'sends a deletion during a held in-place update (desktop=%s)',
  async (desktop) => {
    const path = 'Notes/held.md'
    const fixture = await offloadConnections([{ path, content: 'Tracked text' }], { desktop })
    try {
      const { id, server } = await fixture.add('sample', '/')
      const { intentKey, stageId } = await fixture.withLedger(id, async (store) => {
        const base = (await store.get(path))!
        const key = 'pull-write:' + base.fileId
        // Start from a durable refused update with its private stage still owned.
        const disk = new ObsidianFileSystem(fixture.app as never, { journalOwner: id })
        const stage = await disk.beginAtomicWrite(path, base.mtime, base)
        const bytes = new TextEncoder().encode('Incoming update')
        const incoming = { size: bytes.length, sha: await sha256(bytes) }
        await stage.append(0, bytes)
        await stage.seal(incoming)
        await store.setMeta(
          key,
          JSON.stringify({
            fileId: base.fileId,
            versionId: 'sample-incoming-version',
            wirePath: base.wirePath,
            target: base.path,
            from: null,
            base,
            ...incoming,
            mtime: base.mtime,
            stageId: stage.id,
            heldOrder: 1,
          })
        )
        return { intentKey: key, stageId: stage.id }
      })
      const before = server.commits.length
      await fixture.app.vault.adapter.remove(path)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toHaveLength(1)
      expect(server.contents()).toEqual({})
      expect(await fixture.withLedger(id, (store) => store.getMeta(intentKey))).toBeNull()
      expect(await fixture.app.vault.adapter.exists(stageId)).toBe(false)
    } finally {
      await fixture.close()
    }
  },
  30000
)
