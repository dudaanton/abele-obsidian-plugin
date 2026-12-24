/**
 * Importing from Toggl more than once.
 *
 * A range is imported again after a partial failure, or overlaps the last one. What is in the
 * vault already stays the only copy: a second one would double the time tracked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import dayjs from 'dayjs'
import { load } from 'js-yaml'
import '@/stores/GlobalStore'
import { migrateFromToggl } from '@/commands/migrateFromToggl'
import { AbeleConfig, DEFAULT_SETTINGS } from '@/services/AbeleConfig'
import { getNoteRawFrontmatter } from '@/helpers/notesUtils'
import { useVault } from '../helpers/testEnv'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/helpers/http', async (original) => ({
  ...(await original<typeof import('@/helpers/http')>()),
  request,
}))

let app: ReturnType<typeof useVault>

const entry = (id: number, description: string, hour: number) => ({
  id,
  description,
  start: `2031-05-04T${hour}:00:00Z`,
  stop: `2031-05-04T${hour}:30:00Z`,
  duration: 1800,
  project_id: null,
  workspace_id: 1,
  tags: [],
})

const answer = (entries: unknown[]) =>
  request.mockImplementation(async ({ url }: { url: string }) => ({
    json: url.includes('/projects') ? [] : entries,
  }))

/** The import, and then the metadata cache catching up with the notes it made. */
async function run(edit: (fm: Record<string, unknown>) => void = () => {}) {
  const day = dayjs('2031-05-04')
  const result = await migrateFromToggl('sample-token', day, day)
  for (const file of app.vault.getMarkdownFiles()) {
    const raw = getNoteRawFrontmatter(await app.vault.read(file))
    if (!raw) continue
    const fm = load(raw) as Record<string, unknown>
    edit(fm)
    app.setFrontmatter(file.path, fm)
  }
  return result
}

const timeNotes = () =>
  app.vault.getMarkdownFiles().filter((file) => file.path.startsWith('Sample time/'))

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {})
  app = useVault([])
  AbeleConfig.getInstance().timeEntryPathTemplate =
    'Sample time/{{date:YYYY-MM-DD}} {{groups}} {{start}}'
})
afterEach(() => {
  AbeleConfig.getInstance().timeEntryPathTemplate = DEFAULT_SETTINGS.timeEntryPathTemplate
  vi.restoreAllMocks()
})

describe('a second import of the same entries', () => {
  it('creates nothing and says they were skipped', async () => {
    answer([entry(11, 'Sample reading', 10), entry(12, '', 12)])

    expect(await run()).toMatchObject({ entriesCreated: 2, skipped: 0, errors: [] })
    expect(await run()).toMatchObject({ entriesCreated: 0, skipped: 2, errors: [] })
    expect(timeNotes()).toHaveLength(2)
  })

  it('still brings in what is new, a different entry at the same minute included', async () => {
    answer([entry(11, 'Sample reading', 10)])
    await run()
    answer([entry(11, 'Sample reading', 10), entry(12, 'Sample reading', 10)])

    expect(await run()).toMatchObject({ entriesCreated: 1, skipped: 1, errors: [] })
    expect(timeNotes()).toHaveLength(2)
  })

  it('knows the entries imported before their id was kept', async () => {
    answer([entry(11, 'Sample reading', 10)])
    await run((fm) => delete fm.togglId)

    expect(await run()).toMatchObject({ entriesCreated: 0, skipped: 1 })
    expect(timeNotes()).toHaveLength(1)
  })

  it('knows them with neither a description nor a project too', async () => {
    answer([entry(12, '', 12)])
    await run((fm) => delete fm.togglId)

    expect(await run()).toMatchObject({ entriesCreated: 0, skipped: 1 })
    expect(timeNotes()).toHaveLength(1)
  })
})

describe('an entry whose note cannot be made under its name', () => {
  it('takes the next name when another note has just taken its own', async () => {
    answer([entry(12, '', 12)])
    const create = app.vault.create.bind(app.vault)
    let taken = ''
    vi.spyOn(app.vault, 'create').mockImplementationOnce(async (path) => {
      taken = path
      await create(path, 'Arrived first')
      throw new Error('File already exists.')
    })

    expect(await run()).toMatchObject({ entriesCreated: 1, skipped: 0, errors: [] })
    expect(await app.vault.read(app.vault.getFileByPath(taken)!)).toBe('Arrived first')
    const own = app.vault.getFileByPath(taken.replace('.md', ' (1).md'))!
    expect(await app.vault.read(own)).toContain('togglId: 12')
  })

  it('is told of as failed, not counted as imported, and the rest still come in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    answer([entry(12, '', 12), entry(13, '', 13)])
    vi.spyOn(app.vault, 'create').mockRejectedValueOnce(new Error('locked'))

    const result = await run()
    expect(result).toMatchObject({ entriesCreated: 1, skipped: 0 })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('locked')
    expect(timeNotes()).toHaveLength(1)
  })
})
