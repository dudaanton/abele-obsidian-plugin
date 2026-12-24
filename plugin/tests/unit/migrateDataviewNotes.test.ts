/** What the Dataview migration writes: the note's own properties and code stay as they were. */
import { describe, expect, it, vi } from 'vitest'
import { migrateDataviewFields } from '@/commands/migrateDataviewFields'
import { useVault } from '../helpers/testEnv'
import { loadCalendarYaml } from '@/helpers/yamlDates'

async function migrated(content: string) {
  const app = useVault([{ path: 'Notes/sample.md', content }])
  const result = await migrateDataviewFields()
  const file = app.vault.getFileByPath('Notes/sample.md')!
  return { text: await app.vault.read(file), result }
}

describe('migrating a note', () => {
  it('leaves the properties already there exactly as written', async () => {
    const own = 'date: 2024-03-01 # planned\nat: 2024-03-01 10:00:00\ntags: [one, two]'
    const { text } = await migrated(`---\n${own}\n---\n[status:: done]\nBody\n`)
    expect(text).toBe(`---\n${own}\nstatus: done\n---\n\nBody\n`)
  })

  it('keeps a calendar date when the properties have to be written anew', async () => {
    const { text } = await migrated('---\n{date: 2024-03-01}\n---\n[status:: done]\n')
    expect(text).toContain('date: 2024-03-01\nstatus: done\n---')
  })

  it('gives a note without properties a block of its own', async () => {
    const { text } = await migrated('First line [status:: done]\n')
    expect(text).toBe('---\nstatus: done\n---\nFirst line \n')
  })

  it('leaves code alone, its fields and its blank lines both', async () => {
    const code = '```\n[inside:: 1]\n\n\n\nend\n  \n```\nand `[span:: 2]`'
    const { text } = await migrated(`---\na: 1\n---\n[status:: done]\n${code}\n\n\n\nTail`)
    expect(text).toBe(`---\na: 1\nstatus: done\n---\n\n${code}\n\nTail`)
  })

  it('does not count a field shown in code as a second one', async () => {
    const { result } = await migrated('[status:: done]\n\n`[status:: open]`\n')
    expect(result.migratedPaths).toEqual(['Notes/sample.md'])
  })

  it('keeps an edit made between the read and the write', async () => {
    const app = useVault([{ path: 'Notes/sample.md', content: '[status:: done]\n' }])
    const file = app.vault.getFileByPath('Notes/sample.md')!
    const read = app.vault.read.bind(app.vault)
    vi.spyOn(app.vault, 'read').mockImplementationOnce(async (target) => {
      const before = await read(target)
      await app.vault.modify(file, '[status:: done]\nAdded meanwhile\n')
      return before
    })
    await migrateDataviewFields()
    expect(await read(file)).toBe('---\nstatus: done\n---\n\nAdded meanwhile\n')
  })

  it('goes on past a note that cannot be written, and reports it as skipped', async () => {
    const app = useVault([
      { path: 'Notes/locked.md', content: '[status:: done]\n' },
      { path: 'Notes/sample.md', content: '[status:: done]\n' },
    ])
    const process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementation(async (file, change) => {
      if (file.path === 'Notes/locked.md') throw new Error('locked')
      return process(file, change)
    })
    const text = (path: string) => app.vault.read(app.vault.getFileByPath(path)!)
    const result = await migrateDataviewFields()
    expect(result).toEqual({
      migratedPaths: ['Notes/sample.md'],
      skippedPaths: ['Notes/locked.md'],
    })
    expect(await text('Notes/locked.md')).toBe('[status:: done]\n')
    expect(await text('Notes/sample.md')).toContain('status: done')
    expect(await text('dataview-migration-report.md')).toContain('## Skipped (1)')
  })
})

describe('a value that looks like a number', () => {
  const value = async (raw: string) => {
    const { text } = await migrated(`[sample:: ${raw}]\n`)
    return (loadCalendarYaml(text.split('---')[1]) as { sample: unknown }).sample
  }

  it.each([
    '0306406152',
    '1.50',
    '12345678901234567890',
    '+5',
    '1e5',
    '0x1F',
    '1_000',
    '-0',
    'Infinity',
  ])('keeps %s as it is written', async (raw) => {
    expect(await value(raw)).toBe(raw)
  })

  it.each(['12', '-3', '0', '1.5'])('makes %s a number', async (raw) => {
    expect(await value(raw)).toBe(Number(raw))
  })
})
