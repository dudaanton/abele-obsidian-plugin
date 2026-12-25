import { expect, it } from 'vitest'
import { sha256 } from '@abele/sync-sdk/core'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { offloadConnections } from '../helpers/offloadConnections'

it.each([true, false])(
  'uploads an offline edit after an interrupted pull move, then a real deletion (desktop=%s)',
  async (desktop) => {
    const original = 'Notes/start.md'
    const target = 'Notes/moved.md'
    const edited = 'Changed text!'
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
      })
      await fixture.running(id)
      await fixture.ui.sync(id)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toEqual([])
      expect(server.contents()).toEqual({ [target]: edited })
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
  'sends exactly one deletion after a crash following an acknowledged move (desktop=%s)',
  async (desktop) => {
    const original = 'Notes/start.md'
    const target = 'Notes/moved.md'
    const fixture = await offloadConnections([{ path: original, content: 'Tracked text' }], {
      everyStep: true,
      desktop,
    })
    try {
      const { id, server } = await fixture.add('sample', '/')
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
        expect(await fixture.app.vault.adapter.exists(original)).toBe(false)
        expect(await fixture.app.vault.adapter.read(target)).toBe('Tracked text')
        await fixture.app.vault.adapter.remove(target)
      })
      await fixture.running(id)
      await fixture.ui.sync(id)
      await fixture.ui.sync(id)
      expect(server.commits.slice(before).filter((op) => op.op === 'delete')).toHaveLength(1)
      expect(server.contents()).toEqual({})
      expect(fixture.app.vault.getFiles()).toEqual([])
      expect(await fixture.ui.runtimes.get(id)?.heldDeletes?.()).toEqual([])
      await fixture.withLedger(id, async (store) => {
        expect(await store.metadataKeys('pull-write:')).toEqual([])
        expect(await store.metadataKeys('pull-held:')).toEqual([])
        expect(await store.metadataKeys('completed-move-delete:')).toEqual([])
      })
    } finally {
      await fixture.close()
    }
  },
  30000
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
