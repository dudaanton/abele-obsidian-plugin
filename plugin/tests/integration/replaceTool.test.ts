import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TFile, type App } from 'obsidian'
import { useVault } from '../helpers/testEnv'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { contentHash } from '@/ai/readGuard'
import { createReplaceTool } from '@/ai/tools/ReplaceTool'

const path = 'Notes/sample.md'
let app: App

beforeEach(() => {
  app = useVault([
    { path, frontmatter: { status: 'draft' }, content: 'Sample body\n' },
  ]) as unknown as App
  ScopeResolver.getInstance().setFullVaultAccess(true)
})

const file = () => app.vault.getAbstractFileByPath(path) as TFile
const replace = (...actions: Record<string, string>[]) =>
  createReplaceTool().execute('call', { path, actions })

describe('replace in a note that is open', () => {
  it('leaves words the editor has not saved yet alone', async () => {
    const editor = { getValue: () => 'Sample body and unsaved words', setValue: vi.fn() }
    vi.spyOn(app.workspace, 'getLeavesOfType').mockReturnValue([
      { view: { file: file(), editor } },
    ] as never)

    await replace(
      { type: 'set-property', property: 'status', value: 'done' },
      { type: 'replace-in-content', old_value: 'Sample', value: 'Example' }
    )

    expect(editor.setValue).not.toHaveBeenCalled()
    expect(await app.vault.read(file())).toContain('Example body')
  })
})

describe('replace in a note that is saved while it works', () => {
  const both = [
    { type: 'set-property', property: 'status', value: 'done' },
    { type: 'replace-in-content', old_value: 'Sample', value: 'Example' },
  ]
  /** Runs `save` just before the call writes its properties. */
  const beforeProperties = (save: (raw: string) => string) => {
    const original = app.fileManager.processFrontMatter.bind(app.fileManager)
    let calls = 0
    vi.spyOn(app.fileManager, 'processFrontMatter').mockImplementation(async (note, change) => {
      if (++calls === 2) await app.vault.modify(note, save(await app.vault.read(note)))
      return original(note, change)
    })
  }

  it('keeps the words saved before the text is written', async () => {
    beforeProperties((raw) => raw + 'typed words\n')
    const result = await replace(...both)
    const text = await app.vault.read(file())
    expect(text).toContain('status: done')
    expect(text).toContain('Example body\ntyped words\n')
    // The agent has not seen those words, so its next change has to read the note first.
    expect(result.seen).toBeUndefined()
  })

  it('keeps the words saved between its own read and write of the text', async () => {
    const original = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (note, change) => {
      await app.vault.modify(note, (await app.vault.read(note)) + 'typed words\n')
      return original(note, change)
    })
    const result = await replace(both[1])
    expect(await app.vault.read(file())).toContain('Example body\ntyped words\n')
    expect(result.content[0].text).toBe('content updated')
    expect(result.seen).toBeUndefined()
  })

  it('keeps a property added before the properties are written', async () => {
    beforeProperties((raw) => raw.replace('status: draft', 'status: draft\nadded: sample'))
    const result = await replace(both[0])
    const text = await app.vault.read(file())
    expect(text).toContain('added: sample')
    expect(text).toContain('status: done')
    expect(result.seen).toBeUndefined()
  })

  it('knows the text it left when nobody else wrote', async () => {
    const result = await replace(...both)
    expect(result.seen).toEqual({ path, hash: contentHash(await app.vault.read(file())) })
  })

  it('stops, leaving the text alone, when the note never stays still', async () => {
    const original = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementation(async (note, change) => {
      await app.vault.modify(note, (await app.vault.read(note)) + 'more\n')
      return original(note, change)
    })
    await expect(replace(both[1])).rejects.toThrow('keeps changing')
    expect(await app.vault.read(file())).toContain('Sample body\nmore\n')
  })
})

describe('replace that finds nothing', () => {
  it('writes nothing and says so', async () => {
    const modify = vi.spyOn(app.vault, 'modify')
    const process = vi.spyOn(app.vault, 'process')
    const result = await replace({
      type: 'replace-in-content',
      old_value: 'absent words',
      value: 'new words',
    })

    expect(result.content[0].text).toBe('no changes')
    expect(result.details).toBeUndefined()
    expect(result.seen).toBeUndefined()
    expect(modify).not.toHaveBeenCalled()
    expect(process).not.toHaveBeenCalled()
  })

  it('refuses a pattern that is not a regular expression before changing anything', async () => {
    const before = await app.vault.read(file())
    await expect(
      replace(
        { type: 'set-property', property: 'status', value: 'done' },
        { type: 'replace-in-content', old_value: '/[/', value: 'new' }
      )
    ).rejects.toThrow('Not a regular expression: /[/')
    expect(await app.vault.read(file())).toBe(before)
  })

  it('still writes the property when only the text is missing', async () => {
    const result = await replace(
      { type: 'set-property', property: 'status', value: 'done' },
      { type: 'replace-in-content', old_value: 'absent words', value: 'new words' }
    )
    expect(result.content[0].text).toBe('frontmatter updated')
    expect(await app.vault.read(file())).toContain('status: done')
  })
})

describe('replace that also moves the note', () => {
  const done = { type: 'set-property', property: 'status', value: 'done' }
  const moveTo = (directory: string) => ({ type: 'move', directory })
  const scoped = () => {
    const scope = new ScopeResolver()
    scope.addFile(path)
    return { scope, interactive: true }
  }

  it.each([
    ['a note of that name is there', { path: 'Archive/sample.md', content: 'other' }, 'Archive'],
    ['a file stands where the folder should be', { path: 'Archive', content: 'x' }, 'Archive/2026'],
  ])('changes nothing when %s', async (_why, taken, directory) => {
    app = useVault([
      { path, frontmatter: { status: 'draft' }, content: 'Sample body\n' },
      taken,
    ]) as unknown as App
    const before = await app.vault.read(file())
    await expect(replace(done, moveTo(directory))).rejects.toThrow(/exists|is a file/)
    expect(await app.vault.read(file())).toBe(before)
  })

  it('makes the missing folder and keeps the note in the chat’s scope', async () => {
    const ctx = scoped()
    const result = await createReplaceTool().execute(
      'call',
      { path, actions: [done, moveTo('Archive/2026')] },
      undefined,
      ctx
    )
    const moved = 'Archive/2026/sample.md'
    expect(result.content[0].text).toBe(`frontmatter updated, moved to ${moved}`)
    expect(app.vault.getAbstractFileByPath('Archive/2026')).not.toBeNull()
    expect(ctx.scope.isInScope(moved)).toBe(true)
  })

  it('says what was saved when the move itself fails', async () => {
    vi.spyOn(app.fileManager, 'renameFile').mockRejectedValue(new Error('disk refused'))
    await expect(replace(done, moveTo('Archive'))).rejects.toThrow(
      `The changes to ${path} were saved, but it was not moved to Archive/sample.md: disk refused`
    )
    expect(await app.vault.read(file())).toContain('status: done')
  })
})
