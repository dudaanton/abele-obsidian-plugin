/**
 * Telling a change made on this device from one that arrived.
 *
 * Obsidian raises the same `modify` for a note saved here and for one Obsidian Sync or
 * Syncthing rewrote on disk. What differs is the road: everything written here goes through
 * the vault's own methods, and a file changed underneath Obsidian does not. So the vault's
 * write methods are wrapped to mark the path, and a change nobody marked came from elsewhere.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { TFile } from 'obsidian'
import { LocalWrites } from '@/automations/LocalWrites'
import { buildFakeVault, type FakeApp } from '../helpers/fakeVault'

let app: FakeApp
let writes: LocalWrites
let uninstall: () => void

beforeEach(() => {
  vi.useFakeTimers()
  app = buildFakeVault([{ path: 'Notes/a.md', frontmatter: { type: 'note' } }])
  writes = new LocalWrites(5000)
  uninstall = writes.install(app as never)
})

afterEach(() => {
  uninstall()
  vi.useRealTimers()
})

const vault = () => app.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
const a = () => app.vault.getAbstractFileByPath('Notes/a.md') as TFile

describe('a change made here', () => {
  it('through modify, process, append and create is local', async () => {
    await vault().modify(a(), 'x')
    expect(writes.originOf('Notes/a.md').origin).toBe('local')

    await vault().create('Notes/b.md', 'y')
    expect(writes.originOf('Notes/b.md').origin).toBe('local')
  })

  it('stays local only for the window after the write', async () => {
    await vault().process(a(), (s: string) => s + '!')
    vi.advanceTimersByTime(6000)

    expect(writes.originOf('Notes/a.md').origin).toBe('external')
  })

  it('still reaches the vault, with what the method returns', async () => {
    const file = await vault().create('Notes/c.md', 'body')

    expect((file as TFile).path).toBe('Notes/c.md')
    expect(await app.vault.read(file as TFile)).toBe('body')
  })
})

describe('a change nobody here made', () => {
  it('is external', () => {
    expect(writes.originOf('Notes/a.md').origin).toBe('external')
  })
})

describe('the automations behind a write', () => {
  it('recognizes two delayed callbacks and distinguishes a later personal edit', async () => {
    const path = a().path
    for (const [chain, text] of [
      ['first', 'sample first'],
      ['second', 'sample second'],
    ]) {
      writes.markChain(path, [chain])
      await vault().modify(a(), text)
    }
    await vault().modify(a(), 'sample personal')
    vi.advanceTimersByTime(6000)
    expect(writes.originOf(path, a().stat, 'sample first').chain).toEqual(['first'])
    expect(writes.originOf(path, a().stat, 'sample second').chain).toEqual(['second'])
    expect(writes.originOf(path, a().stat, 'sample personal').chain).toEqual([])
  })

  it('does not stamp a process that returned the existing content', async () => {
    const path = a().path
    await vault().modify(a(), 'sample personal')
    writes.markChain(path, ['hook'])
    await vault().process(a(), (current: string) => current)
    expect(writes.originOf(path, a().stat, 'sample personal').chain).toEqual([])
  })

  it('attributes changed frontmatter and leaves a no-op property callback unattributed', async () => {
    const path = a().path
    writes.markChain(path, ['hook'])
    await app.fileManager.processFrontMatter(a(), (properties) => {
      properties.sample = 'written'
    })
    writes.markChain(path, ['noop'])
    await app.fileManager.processFrontMatter(a(), () => {})
    expect(
      writes.originOf(path, { ...a().stat, mtime: a().stat.mtime + 1 }, 'sample data', {
        before: { type: 'note' },
        after: { type: 'note', sample: 'written' },
        bodyChanged: false,
      }).chain
    ).toEqual(['hook'])
  })

  it('expires an unindexed script write', async () => {
    const path = a().path
    writes.markChain(path, ['hook'])
    await vault().modify(a(), 'sample unindexed')
    vi.advanceTimersByTime(121_000)
    expect(writes.originOf(path, a().stat, 'sample unindexed').chain).toEqual([])
  })
  it('attributes delayed indexing to the actual write, then recognizes a later edit', async () => {
    const path = a().path
    writes.markChain(path, ['r1'])
    await vault().modify(a(), 'hook change')
    vi.advanceTimersByTime(6000)

    expect(writes.originOf(path, a().stat)).toEqual({ origin: 'local', chain: ['r1'] })
    await vault().modify(a(), 'person change')
    expect(writes.originOf(path, a().stat)).toEqual({ origin: 'local', chain: [] })
  })

  it('does not attribute a later file version to an unindexed hook write', async () => {
    const path = a().path
    writes.markChain(path, ['r1'])
    await vault().modify(a(), 'hook change')
    expect(writes.originOf(path, { ...a().stat, mtime: a().stat.mtime + 1 })).toEqual({
      origin: 'external',
      chain: [],
    })
  })
  it('are kept against the path, for the window', () => {
    writes.markChain('Notes/a.md', ['r1'])
    writes.markChain('Notes/a.md', ['r1', 'r2'])

    expect(writes.originOf('Notes/a.md')).toEqual({ origin: 'local', chain: ['r1', 'r2'] })
    vi.advanceTimersByTime(6000)
    expect(writes.originOf('Notes/a.md').chain).toEqual([])
  })

  it('are not kept alive by a person who goes on editing the note', async () => {
    writes.markChain('Notes/a.md', ['r1'])
    for (let i = 0; i < 2; i++) {
      await vault().modify(a(), `typed ${i}`)
      expect(writes.originOf('Notes/a.md').chain).toEqual(i === 0 ? ['r1'] : [])
      vi.advanceTimersByTime(2000)
    }
    for (let i = 2; i < 5; i++) {
      vi.advanceTimersByTime(2000)
      await vault().modify(a(), `typed ${i}`)
    }

    expect(writes.originOf('Notes/a.md')).toEqual({ origin: 'local', chain: [] })
  })

  it('start afresh once the old ones have ended', async () => {
    writes.markChain('Notes/a.md', ['r1'])
    vi.advanceTimersByTime(4000)
    await vault().modify(a(), 'typed')
    vi.advanceTimersByTime(4000)
    writes.markChain('Notes/a.md', ['r2'])

    expect(writes.originOf('Notes/a.md').chain).toEqual(['r2'])
  })
})

describe('uninstalled', () => {
  it('puts the vault methods back', () => {
    const wrapped = vault().modify
    uninstall()

    expect(vault().modify).not.toBe(wrapped)
    uninstall = () => {}
  })

  it('leaves a later wrapper in place, and stops marking', async () => {
    const ours = vault().modify
    const theirs = (...args: unknown[]) => ours(...args)
    vault().modify = theirs
    uninstall()
    uninstall = () => {}

    expect(vault().modify).toBe(theirs)
    await vault().modify(a(), 'z')
    expect(writes.originOf('Notes/a.md').origin).toBe('external')
  })
})
