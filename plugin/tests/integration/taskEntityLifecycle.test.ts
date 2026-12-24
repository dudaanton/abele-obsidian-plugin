import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Task } from '@/entities/Task'
import { TaskHeader } from '@/entities/TaskHeader'
import { TaskNoteTemplate } from '@/templates/TaskNoteTemplate'
import { timestampTextSchema } from '@/helpers/yamlDates'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { gate, taskHarness, TASK_BODY, TASK_PATH } from '../helpers/taskHarness'
import { getBacklinksByPath } from '@/helpers/vaultUtils'
import { Notice } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { flushPromises } from '@vue/test-utils'
import { dump, load } from 'js-yaml'
import { templateHarness } from '../helpers/templateHarness'

const models: Task[] = []
const make = (wikilink = '[[Water seedlings|Alias]]', filePath?: string) => {
  const task = new Task({ id: 'card', wikilink, filePath })
  models.push(task)
  return task
}
beforeEach(() => {
  vi.stubEnv('TZ', 'Europe/Berlin')
  AbeleConfig.getInstance().taskLabelProperty = 'labels'
})
afterEach(() => {
  models.splice(0).forEach((task) => task.cleanup())
  VaultWatcherWrapper.destroy()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('file edits distinguished from metadata indexing', () => {
  it('indexes and re-indexes existing tasks, archived transactions and timers without changing them', async () => {
    const env = templateHarness([
      { path: 'Wallets/sample.md', raw: '---\ntype: account\ncurrency: EUR\n---\nSample wallet' },
      ...Array.from({ length: 30 }, (_, index) => [
        {
          path: `Archive/tasks/Custom ${index}.md`,
          raw: `---\ntype: task\n---\nSample task title ${index}`,
        },
        {
          path: `Archive/ledger/Recorded ${index}.md`,
          raw: `---\ntype: transaction\ndate: '2028-03-01'\ncurrency: USD\nfrom: '[[Wallets/sample]]'\n---\nSample purchase ${index}`,
        },
        {
          path: `Archive/timers/Logged ${index}.md`,
          raw: "---\ntype: time-entry\nstart: '2028-03-01T10:00:00'\n---\nSample recorded time",
        },
      ]).flat(),
    ])
    const files = env.app.vault.getMarkdownFiles()
    const originals = new Map(
      await Promise.all(
        files.map(async (file) => [file.path, await env.app.vault.read(file)] as const)
      )
    )
    const config = AbeleConfig.getInstance()
    const oldFolder = config.tasksFolder
    const oldTransactionTemplate = config.transactionPathTemplate
    const oldTimeTemplate = config.timeEntryPathTemplate
    config.tasksFolder = 'Tasks'
    config.transactionPathTemplate = 'Ledger/{{date}} {{title}}'
    config.timeEntryPathTemplate = 'Entries/{{date}} {{start}}'
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    store.initFinance()
    const rename = vi.spyOn(env.app.fileManager, 'renameFile')
    const writeProperties = vi.spyOn(env.app.fileManager, 'processFrontMatter')
    const publishMetadata = (file: (typeof files)[number]) => {
      const raw = originals.get(file.path)!
      env.app.setFrontmatter(file.path, load(raw.split('---')[1]) as Record<string, unknown>)
      env.app.emit('metadataCache', 'changed', file)
    }
    try {
      // The cache starts empty. The account becomes available before the transactions are indexed.
      expect(env.app.metadataCache.getFileCache(files[0])?.frontmatter).toBeUndefined()
      publishMetadata(files[0])
      env.app.emit('metadataCache', 'resolved')
      expect(store.accountsList.value?.accounts.get(files[0].path)?.currency).toBe('EUR')
      for (let pass = 0; pass < 2; pass++) {
        for (const file of files) publishMetadata(file)
        env.app.emit('metadataCache', 'resolved')
        await flushPromises()
        expect(rename).not.toHaveBeenCalled()
        expect(writeProperties).not.toHaveBeenCalled()
        expect(files.map((file) => file.path)).toEqual([...originals.keys()])
        for (const file of files)
          expect(await env.app.vault.read(file)).toBe(originals.get(file.path))
      }
    } finally {
      store.destroy()
      config.tasksFolder = oldFolder
      config.transactionPathTemplate = oldTransactionTemplate
      config.timeEntryPathTemplate = oldTimeTemplate
    }
  })

  it('does not mistake another file being indexed for metadata of a pending edit', async () => {
    const env = taskHarness({}, [
      { path: 'Archive/other.md', raw: '---\ntype: task\n---\nSample unrelated title' },
    ])
    const other = env.app.vault.getFileByPath('Archive/other.md')!
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    try {
      await env.app.vault.modify(env.file, '---\ntype: task\n---\nSample pending title')
      env.app.emit('vault', 'modify', env.file)
      env.app.setFrontmatter(other.path, { type: 'task' })
      env.app.emit('metadataCache', 'changed', other)
      await flushPromises()
      expect(other.path).toBe('Archive/other.md')
      expect(env.file.path).toBe(TASK_PATH)
      env.app.setFrontmatter(env.file.path, { type: 'task' })
      env.app.emit('metadataCache', 'changed', env.file)
      await flushPromises()
      expect(env.file.basename).toBe('Sample pending title')
    } finally {
      store.destroy()
    }
  })

  it('consumes an edit once and ignores later re-index notifications for the same file', async () => {
    const env = taskHarness()
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    try {
      await env.app.vault.modify(env.file, '---\ntype: task\n---\nSample changed title')
      env.app.emit('vault', 'modify', env.file)
      await flushPromises()
      expect(env.file.path).toBe(TASK_PATH)
      env.app.setFrontmatter(env.file.path, { type: 'task' })
      env.app.emit('metadataCache', 'changed', env.file)
      await flushPromises()
      expect(env.file.basename).toBe('Sample changed title')
      const read = vi.spyOn(env.app.vault, 'read')
      env.app.emit('metadataCache', 'changed', env.file)
      env.app.emit('metadataCache', 'changed', env.file)
      await flushPromises()
      expect(read).not.toHaveBeenCalled()
    } finally {
      store.destroy()
    }
  })
})

describe('metadata from overlapping saves of the same task', () => {
  it.each(
    ['editor', 'background', 'sync'].flatMap((source) =>
      [false, true].map((recurring) => [source, recurring] as const)
    )
  )('handles A/B saves from %s (recurring %s)', async (source, recurring) => {
    const env = taskHarness({ type: recurring ? 'task' : 'note' })
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    if (source === 'background') env.editor.setValue('')
    if (source === 'sync') env.close()
    const content = (type: string, due: string, title: string) =>
      `---\ntype: ${type}\n${recurring ? `recurrence: every day\ndue: '${due}'\n` : ''}---\n${title}`
    const first = content(recurring ? 'task' : 'note', '2028-03-02', 'Sample intermediate title')
    const final = content('task', '2028-03-09', 'Sample final title')
    const rename = vi.spyOn(env.app.fileManager, 'renameFile')
    const publish = (text: string) => {
      const frontmatter = load(text.split('---')[1]) as Record<string, unknown>
      env.app.setFrontmatter(env.file.path, frontmatter)
      env.app.emit('metadataCache', 'changed', env.file, text, { frontmatter })
    }
    try {
      for (const text of [first, final]) {
        if (source === 'editor') env.editor.setValue(text)
        await env.app.vault.modify(env.file, text)
        // Sync and editor writes both reach the plugin as vault modifications.
        env.app.emit('vault', 'modify', env.file)
      }
      publish(first)
      await flushPromises()
      expect(rename).not.toHaveBeenCalled()
      expect(env.file.path).toBe(TASK_PATH)
      publish(final)
      await flushPromises()
      expect(env.file.basename).toBe(`Sample final title${recurring ? ' 2028-03-09' : ''}`)
      expect(await env.app.vault.read(env.file)).toBe(final)
    } finally {
      store.destroy()
    }
  })

  it('handles coalesced metadata for the latest save without leaving an edit pending', async () => {
    const env = taskHarness({ type: 'note' })
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    const final = '---\ntype: task\n---\nSample coalesced title'
    try {
      for (const text of ['---\ntype: note\n---\nSample intermediate title', final]) {
        await env.app.vault.modify(env.file, text)
        env.app.emit('vault', 'modify', env.file)
      }
      env.app.setFrontmatter(env.file.path, { type: 'task' })
      env.app.emit('metadataCache', 'changed', env.file, final, { frontmatter: { type: 'task' } })
      await flushPromises()
      expect(env.file.basename).toBe('Sample coalesced title')
      const read = vi.spyOn(env.app.vault, 'read')
      env.app.emit('metadataCache', 'changed', env.file, final, { frontmatter: { type: 'task' } })
      await flushPromises()
      expect(read).not.toHaveBeenCalled()
    } finally {
      store.destroy()
    }
  })

  it('serializes a later notification while an earlier task rename is still in flight', async () => {
    const env = taskHarness()
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    const first = '---\ntype: task\n---\nSample intermediate title'
    const final = '---\ntype: task\n---\nSample final in-flight title'
    const renaming = gate()
    const resume = gate()
    const rename = env.app.fileManager.renameFile.bind(env.app.fileManager)
    vi.spyOn(env.app.fileManager, 'renameFile').mockImplementationOnce(async (file, path) => {
      renaming.release()
      await resume.promise
      return rename(file, path)
    })
    try {
      await env.app.vault.modify(env.file, first)
      env.app.emit('vault', 'modify', env.file)
      env.app.setFrontmatter(env.file.path, { type: 'task' })
      env.app.emit('metadataCache', 'changed', env.file, first, { frontmatter: { type: 'task' } })
      await renaming.promise
      await env.app.vault.modify(env.file, final)
      env.app.emit('vault', 'modify', env.file)
      env.app.emit('metadataCache', 'changed', env.file, final, { frontmatter: { type: 'task' } })
      resume.release()
      await flushPromises()
      expect(env.file.basename).toBe('Sample final in-flight title')
      expect(await env.app.vault.read(env.file)).toBe(final)
    } finally {
      resume.release()
      store.destroy()
    }
  })

  it('keeps a newer save pending when it arrives during the preceding metadata read', async () => {
    const env = taskHarness({ type: 'note' })
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    const first = '---\ntype: note\n---\nSample intermediate title'
    const final = '---\ntype: task\n---\nSample delayed-read title'
    const reading = gate()
    const resume = gate()
    try {
      await env.app.vault.modify(env.file, first)
      env.app.emit('vault', 'modify', env.file)
      env.app.setFrontmatter(env.file.path, { type: 'note' })
      const read = env.app.vault.read.bind(env.app.vault)
      vi.spyOn(env.app.vault, 'read').mockImplementationOnce(async (file) => {
        const snapshot = await read(file)
        reading.release()
        await resume.promise
        return snapshot
      })
      env.app.emit('metadataCache', 'changed', env.file, first, { frontmatter: { type: 'note' } })
      await reading.promise
      await env.app.vault.modify(env.file, final)
      env.app.emit('vault', 'modify', env.file)
      env.app.setFrontmatter(env.file.path, { type: 'task' })
      env.app.emit('metadataCache', 'changed', env.file, final, { frontmatter: { type: 'task' } })
      resume.release()
      await flushPromises()
      expect(env.file.basename).toBe('Sample delayed-read title')
    } finally {
      resume.release()
      store.destroy()
    }
  })
})

describe('naming when a note first becomes a typed entity', () => {
  // BUG: the vault modify event still sees the old type before metadata is parsed.
  it.each([
    ['task', 'Tasks/Sample renamed title.md'],
    ['transaction', 'Ledger/2028-03-01 Sample renamed title.md'],
  ])('handles the first edit assigning type %s', async (type, expectedPath) => {
    const env = taskHarness({ type: 'note' })
    const config = AbeleConfig.getInstance()
    const oldFolder = config.tasksFolder
    const oldTemplate = config.transactionPathTemplate
    config.tasksFolder = 'Tasks'
    config.transactionPathTemplate = 'Ledger/{{date}} {{title}}'
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(env.app)
    try {
      const saved = `---\ntype: ${type}\ndate: '2028-03-01'\n---\nSample renamed title\n`
      await env.app.vault.modify(env.file, saved)
      env.app.emit('vault', 'modify', env.file)
      await flushPromises()
      expect(env.file.path).toBe(TASK_PATH)
      env.app.setFrontmatter(env.file.path, { type, date: '2028-03-01' })
      env.app.emit('metadataCache', 'changed', env.file)
      await flushPromises()
      expect(env.file.path).toBe(expectedPath)
      expect(await env.app.vault.read(env.file)).toBe(saved)
      const off = vi.spyOn(env.app.metadataCache, 'offref')
      store.destroy()
      expect(off).toHaveBeenCalledOnce()
      env.app.resetStats()
      env.app.emit('metadataCache', 'changed', env.file)
      await flushPromises()
      expect(env.app.stats.read).toBe(0)
    } finally {
      store.destroy()
      config.tasksFolder = oldFolder
      config.transactionPathTemplate = oldTemplate
    }
  })
})

describe('Task load, lazy body and watcher lifecycle', () => {
  it('loads cache dates, times, labels and priority without reading the body', async () => {
    const env = taskHarness({
      date: '2028-01-31',
      dateTime: '08:45',
      due: '2028-02-01',
      dueTime: '17:30',
      completed: '2028-02-02',
      recurrence: 'every week',
      priority: 'HIGH',
      labels: ['garden', ' garden ', 'tools'],
      scheduled: '2028-03-01',
      start: '2028-04-01',
    })
    const task = make()
    await task.load()
    expect(task.loaded).toBe(true)
    expect(task.watcherInitialized).toBe(true)
    expect(task.taskNotFound).toBe(false)
    expect(task.taskPath).toBe(TASK_PATH)
    expect(task.taskName).toBe('Water seedlings')
    expect(task.taskFolder).toBe('Tasks')
    expect(task.title).toBe('')
    expect(env.app.stats.read).toBe(0)
    expect(task.date.format('YYYY-MM-DD HH:mm')).toBe('2028-01-31 08:45')
    expect(task.due.format('YYYY-MM-DD HH:mm')).toBe('2028-02-01 17:30')
    expect(task.createdAt.format('YYYY-MM-DD')).toBe('2028-01-01')
    expect(task.completedAt.format('YYYY-MM-DD')).toBe('2028-02-02')
    expect(task.priority).toBe('high')
    expect(task.labels).toEqual(['garden', 'tools'])
    expect(task.oldProps).toMatchObject({
      scheduled: '2028-03-01',
      start: '2028-04-01',
      content: undefined,
    })
    await task.loadContent()
    expect(task.title).toBe('Water seedlings')
    expect(task.description).toBe('- [x] Tray one\n- [X] Tray two\n- [ ] Tray three')
    expect(task.content).toBe(TASK_BODY)
    expect(task.toCreateDTO()).toMatchObject({
      title: task.title,
      description: task.description,
      date: task.date,
      dateTime: task.dateTime,
      due: task.due,
      dueTime: task.dueTime,
      createdAt: task.createdAt,
      completedAt: task.completedAt,
      recurrence: 'every week',
      content: TASK_BODY,
      oldProps: task.oldProps,
    })
  })

  it('uses configured labels immediately and preserves unrelated scheduling properties without interpreting them', async () => {
    taskHarness({
      labels: 'garden',
      tags: ['seedlings'],
      scheduled: '2028-02-01',
      start: '2028-01-30',
    })
    const task = make()
    await task.load()
    expect(task.labels).toEqual(['garden'])
    AbeleConfig.getInstance().taskLabelProperty = 'tags'
    expect(task.labels).toEqual(['seedlings'])
    AbeleConfig.getInstance().taskLabelProperty = ''
    expect(task.labels).toEqual(['garden'])
    expect(task.dates).toEqual([])
    expect(task.getTaskDate()?.format('YYYY-MM-DD')).toBe('2028-01-01')
  })

  it('skips repeated load, reloads when forced, and clears removed fields', async () => {
    const env = taskHarness({ due: '2028-02-01', priority: 'high' })
    const task = make()
    await task.load()
    env.app.setFrontmatter(TASK_PATH, {
      type: 'task',
      date: 'not-a-date',
      dueTime: '12:00',
      priority: 'unknown',
    })
    await task.load()
    expect(task.due).not.toBeNull()
    await task.load(true)
    expect(task.due).toBeNull()
    expect(task.dueTime).toBeNull()
    expect(task.createdAt).toBeNull()
    expect(task.date).toBeNull()
    expect(task.priority).toBeNull()
  })

  it('names a blank body New Task, preserving the original whitespace', async () => {
    const env = taskHarness()
    await env.app.vault.modify(env.file, '---\ntype: task\n---\n\n \n')
    const task = make()
    await task.loadContent()
    expect(task.title).toBe('New Task')
    expect(task.description).toBe('')
    expect(task.content).toBe('\n \n')
  })

  it('marks missing metadata or file as not found without throwing', async () => {
    taskHarness({}, [{ path: 'Plain.md', content: 'Plain body' }])
    const plain = make('[[Plain]]')
    await plain.load()
    expect(plain.taskNotFound).toBe(true)
    const missing = make('[[Missing]]')
    await missing.load()
    await missing.loadContent()
    expect(missing.loaded).toBe(true)
    expect(missing.taskNotFound).toBe(true)
    expect(missing.taskPath).toBe('Missing.md')
    expect(missing.taskFolder).toBe('')
  })

  it('follows a move and reloads subsequent edits at the new path', async () => {
    const env = taskHarness()
    const task = make()
    await task.load()
    const moved = 'Archive/Basil.md'
    await env.app.fileManager.renameFile(env.file, moved)
    env.app.emit('vault', 'rename', env.file, TASK_PATH)
    expect(task.taskPath).toBe(moved)
    expect(task.taskName).toBe('Basil')
    expect(task.taskFolder).toBe('Archive')
    env.app.setFrontmatter(moved, { type: 'task', due: '2028-02-10' })
    await env.app.vault.modify(env.file, '---\ntype: task\n---\nBasil\nFresh body')
    const loaded = vi.spyOn(task, 'loadContent')
    env.app.emit('vault', 'modify', env.file)
    await loaded.mock.results[0].value
    expect(task.title).toBe('Basil')
    expect(task.description).toBe('Fresh body')
    expect(task.due.format('YYYY-MM-DD')).toBe('2028-02-10')
  })

  // BUG: VaultWatcherWrapper dispatches delete without file, but FileWatcher requires a
  // TFile in that field. A deleted task's existing card never switches to "Task not found".
  it('marks a deleted task missing through its watcher', async () => {
    const env = taskHarness()
    const task = make()
    await task.load()
    await env.app.vault.delete(env.file)
    vi.spyOn(env.app.metadataCache, 'getFirstLinkpathDest').mockReturnValue(null)
    env.app.emit('vault', 'delete', env.file)
    expect(task.taskNotFound).toBe(true)
  })

  it('cleanup resets every field and prevents reloading', async () => {
    const env = taskHarness({ due: '2028-02-01', priority: 'high' })
    const task = make()
    await task.load()
    await task.loadContent()
    task.cleanup()
    task.cleanup()
    expect(task.toCreateDTO()).toEqual({
      title: '',
      description: '',
      createdAt: null,
      completedAt: null,
      date: null,
      dateTime: null,
      due: null,
      dueTime: null,
      recurrence: null,
      content: '',
      oldProps: {},
    })
    expect(task.priority).toBeNull()
    expect(task.watcherInitialized).toBe(false)
    env.app.resetStats()
    await task.load(true)
    expect(task.loaded).toBe(false)
    expect(env.app.stats.getFileCache).toBe(0)
  })

  // BUG: successful load/loadContent never resets taskNotFound. A missing link remains
  // "Task not found" after its note is created and the entity is explicitly refreshed.
  it('clears missing state when its body can be read again', async () => {
    const env = taskHarness()
    const task = make('[[sample-recovered]]')
    await task.loadContent()
    expect(task.taskNotFound).toBe(true)
    await env.app.vault.create('sample-recovered.md', 'Recovered body')
    await task.loadContent()
    expect(task.taskNotFound).toBe(false)
    expect(task.content).toBe('Recovered body')
  })

  it('recovers from a temporarily missing metadata cache', async () => {
    const env = taskHarness()
    const cache = vi.spyOn(env.app.metadataCache, 'getFileCache').mockReturnValueOnce(null)
    const task = make()
    await task.load()
    expect(task.taskNotFound).toBe(true)
    cache.mockRestore()
    await task.load(true)
    expect(task.taskNotFound).toBe(false)
  })
})

describe('changing a note that moved on since its card was drawn', () => {
  beforeEach(() => {
    AbeleConfig.getInstance().tasksFolder = 'Tasks'
  })

  /** The note as another device left it, with neither the file watcher nor the index told. */
  const overtake = async (env: ReturnType<typeof taskHarness>, raw: string) => {
    await env.app.vault.modify(env.file, raw)
  }

  it('ticks it off without bringing back the label and text the card still holds', async () => {
    const env = taskHarness({ labels: ['garden'] })
    const task = make()
    await task.load()
    await task.loadContent()
    await overtake(env, '---\ntype: task\nlabels:\n  - orchard\n---\nWater seedlings\n\nNew line\n')
    await task.toggle()
    const text = await env.read()
    expect(load(text.split('---')[1])).toMatchObject({
      labels: ['orchard'],
      completed: expect.any(String),
    })
    expect(text).toContain('New line')
    expect(text).not.toContain('Tray one')
  })

  it('moves its dates without bringing back anything else', async () => {
    const env = taskHarness({ due: '2028-02-01', labels: ['garden'] })
    const task = make()
    await task.load()
    await task.loadContent()
    await overtake(
      env,
      "---\ntype: task\ndate: '2028-02-01T08:15'\ndue: '2028-02-02'\ndueTime: '17:00'\nlabels:\n  - orchard\n---\nNew text\n"
    )
    await task.shiftDays(3)
    const text = await env.read()
    expect(load(text.split('---')[1])).toEqual({
      type: 'task',
      date: '2028-02-04T08:15',
      due: '2028-02-05',
      dueTime: '17:00',
      labels: ['orchard'],
    })
    expect(text).toContain('New text')
    expect(task.due.format('YYYY-MM-DD HH:mm')).toBe('2028-02-05 17:00')
  })

  it.each([
    ['2028-03-01T23:30:00Z', '2028-03-02T23:30:00Z'],
    ['2028-03-01T00:30:00+09:00', '2028-03-02T00:30:00+09:00'],
  ])('moves a date with a time zone (%s) by the days it was dragged', async (due, moved) => {
    const env = taskHarness({ due })
    await overtake(env, `---\ntype: task\ndue: ${due}\n---\nWater seedlings\n`)
    // As in Obsidian, a date reaches the change as the text it is written with, quoted or not.
    vi.spyOn(env.app.fileManager, 'processFrontMatter').mockImplementation(async (file, change) => {
      const [, props, body] = (await env.read(file)).split('---')
      const frontmatter = load(props, { schema: timestampTextSchema }) as Record<string, unknown>
      change(frontmatter)
      await env.app.vault.modify(file, `---\n${dump(frontmatter)}---${body}`)
    })
    const task = make()
    await task.load()
    const shown = task.due
    await task.shiftDays(1)
    expect(load((await env.read()).split('---')[1], { schema: timestampTextSchema })).toEqual({
      type: 'task',
      due: moved,
    })
    expect(task.due.diff(shown.startOf('day'), 'day')).toBe(1)
  })

  it('makes the next occurrence from the note, not from the text on the card', async () => {
    const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
    const task = make()
    await task.load()
    await task.loadContent()
    await overtake(
      env,
      "---\ntype: task\ndue: '2028-02-10'\nrecurrence: every week\n---\nWater trees\n"
    )
    await task.toggle()
    const next = env.app.vault.getMarkdownFiles().find((file) => file !== env.file)!
    expect(next.path).toContain('Water trees 2028-02-17')
    expect(await env.read(next)).toContain('Water trees')
  })

  it('takes a completion made elsewhere as it is, with no second next occurrence', async () => {
    const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
    const task = make()
    await task.load()
    const done =
      "---\ntype: task\ndue: '2028-02-01'\nrecurrence: every day\ncompleted: '2028-02-01'\n---\nWater\n"
    await overtake(env, done)
    await task.toggle()
    expect(task.completedAt?.format('YYYY-MM-DD')).toBe('2028-02-01')
    expect(await env.read()).toBe(done)
    expect(env.app.vault.getMarkdownFiles()).toHaveLength(1)
  })

  it.each(['2028-03-01T09:30', '2028-03-01T09:30:00'])(
    'keeps a time stored inside the date (%s) through a tick and into the next occurrence',
    async (due) => {
      const env = taskHarness({ due, recurrence: 'every day' })
      const task = make()
      await task.load()
      expect(task.dueTime.format('YYYY-MM-DD HH:mm')).toBe('2028-03-01 09:30')
      await task.toggle()
      expect(await env.read()).toContain(due)
      const next = env.app.vault.getMarkdownFiles().find((file) => file !== env.file)!
      expect(await env.read(next)).toMatch(/due: '2028-03-02'\n[\s\S]*dueTime: '09:30'/)
    }
  )

  it('shows what the note says when a tick could not be written', async () => {
    const env = taskHarness()
    const task = make()
    await task.load()
    vi.spyOn(env.app.fileManager, 'processFrontMatter').mockRejectedValue(new Error('disk full'))
    await expect(task.toggle()).rejects.toThrow('disk full')
    expect(task.completedAt).toBeNull()
    await expect(task.shiftDays(1)).rejects.toThrow('disk full')
  })

  describe('whose note was deleted meanwhile', () => {
    /** A card still on screen, its note gone with nobody told yet. */
    const orphan = async (body = true) => {
      const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
      const task = make()
      await task.load()
      if (body) await task.loadContent()
      Notice.shown.length = 0
      return { env, task, remove: () => env.app.vault.delete(env.file) }
    }

    it.each([true, false])('is not written anew by a tick (text loaded: %s)', async (body) => {
      const { env, task, remove } = await orphan(body)
      await remove()
      await expect(task.toggle()).rejects.toThrow()
      expect(env.app.vault.getMarkdownFiles()).toEqual([])
      expect(task.completedAt).toBeNull()
      expect(Notice.shown).toEqual(['Could not save the task: Task not found'])
    })

    it('is not written anew by a drag to another day', async () => {
      const { env, task, remove } = await orphan()
      await remove()
      await expect(task.shiftDays(1)).rejects.toThrow()
      expect(env.app.vault.getMarkdownFiles()).toEqual([])
      expect(task.due.format('YYYY-MM-DD')).toBe('2028-02-01')
    })

    it.each(['toggle', 'shiftDays'] as const)(
      'is not written anew when it goes between the read and the write of %s',
      async (change) => {
        const { env, task, remove } = await orphan()
        const read = task.readNote.bind(task)
        vi.spyOn(task, 'readNote').mockImplementationOnce(async () => {
          const note = await read()
          await remove()
          return note
        })
        await expect(change === 'toggle' ? task.toggle() : task.shiftDays(1)).rejects.toThrow()
        expect(env.app.vault.getFileByPath(TASK_PATH)).toBeNull()
        expect(env.app.vault.getMarkdownFiles()).toEqual([])
      }
    )

    it.each(['the look for an open occurrence', 'the look for a free name'])(
      'makes no next occurrence when it goes during %s',
      async (moment) => {
        const { env, task, remove } = await orphan()
        const next = 'Water seedlings 2028-02-02'
        if (moment === 'the look for a free name') {
          const exists = env.app.vault.adapter.exists.bind(env.app.vault.adapter)
          vi.spyOn(env.app.vault.adapter, 'exists').mockImplementation(async (path) => {
            if (path.includes(next) && env.app.vault.getFileByPath(TASK_PATH)) await remove()
            return exists(path)
          })
        } else {
          // A finished one of the same name, read to see whether it is still open.
          const folder = AbeleConfig.getInstance().tasksFolder
          const done = await env.app.vault.create(
            `${folder ? `${folder}/` : ''}${next}.md`,
            "---\ntype: task\ndue: '2028-02-02'\nrecurrence: every day\ncompleted: '2028-02-02'\n---\nWater seedlings\n"
          )
          env.app.setFrontmatter(done.path, {
            type: 'task',
            due: '2028-02-02',
            recurrence: 'every day',
            completed: '2028-02-02',
          })
          const read = env.app.vault.read.bind(env.app.vault)
          vi.spyOn(env.app.vault, 'read').mockImplementation(async (file) => {
            const text = await read(file)
            if (file.path === done.path && env.app.vault.getFileByPath(TASK_PATH)) await remove()
            return text
          })
        }
        const others = env.app.vault.getMarkdownFiles().filter((file) => file !== env.file)
        await expect(task.toggle()).rejects.toThrow('Task not found')
        expect(env.app.vault.getMarkdownFiles()).toEqual(others)
        expect(task.completedAt).toBeNull()
        expect(Notice.shown).toEqual(['Could not save the task: Task not found'])
      }
    )

    it('makes no next occurrence when it goes while the tasks folder is being made', async () => {
      const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
      const config = AbeleConfig.getInstance()
      const folder = config.tasksFolder
      config.tasksFolder = 'Sample/New'
      const task = make()
      try {
        await task.load()
        Notice.shown.length = 0
        const createFolder = env.app.vault.createFolder.bind(env.app.vault)
        vi.spyOn(env.app.vault, 'createFolder').mockImplementation(async (path) => {
          if (env.app.vault.getFileByPath(TASK_PATH)) await env.app.vault.delete(env.file)
          return createFolder(path)
        })
        await expect(task.toggle()).rejects.toThrow('Task not found')
        expect(env.app.vault.createFolder).toHaveBeenCalled()
        expect(env.app.vault.getMarkdownFiles()).toEqual([])
        expect(task.completedAt).toBeNull()
        expect(Notice.shown).toEqual(['Could not save the task: Task not found'])
      } finally {
        config.tasksFolder = folder
      }
    })

    describe('and another note was made under its name', () => {
      const OTHER = '---\nstatus: draft\n---\nSample shopping list\n'
      const replace = async (env: Awaited<ReturnType<typeof orphan>>['env']) => {
        await env.app.vault.delete(env.file)
        await env.app.vault.create(TASK_PATH, OTHER)
      }
      const expectOnlyOther = async (env: Awaited<ReturnType<typeof orphan>>['env']) => {
        expect(env.app.vault.getMarkdownFiles().map((file) => file.path)).toEqual([TASK_PATH])
        expect(await env.app.vault.read(env.app.vault.getFileByPath(TASK_PATH)!)).toBe(OTHER)
      }

      it('makes no next occurrence and leaves the other note as it is', async () => {
        const { env, task } = await orphan()
        const exists = env.app.vault.adapter.exists.bind(env.app.vault.adapter)
        vi.spyOn(env.app.vault.adapter, 'exists').mockImplementation(async (path) => {
          if (env.app.vault.getFileByPath(TASK_PATH) === env.file) await replace(env)
          return exists(path)
        })
        await expect(task.toggle()).rejects.toThrow('Task not found')
        await expectOnlyOther(env)
        expect(task.completedAt).toBeNull()
        expect(Notice.shown).toEqual(['Could not save the task: Task not found'])
      })

      it('does not complete the other note once the next occurrence is made', async () => {
        const { env, task } = await orphan()
        const create = env.app.vault.create.bind(env.app.vault)
        vi.spyOn(env.app.vault, 'create').mockImplementationOnce(async (path, text) => {
          const made = await create(path, text)
          await replace(env)
          return made
        })
        await expect(task.toggle()).rejects.toThrow('Task not found')
        expect(await env.app.vault.read(env.app.vault.getFileByPath(TASK_PATH)!)).toBe(OTHER)
        expect(task.completedAt).toBeNull()
      })

      it.each(['toggle', 'shiftDays'] as const)(
        'does not write %s into it after the read',
        async (change) => {
          const { env, task } = await orphan()
          const read = task.readNote.bind(task)
          vi.spyOn(task, 'readNote').mockImplementationOnce(async () => {
            const note = await read()
            await replace(env)
            return note
          })
          await expect(change === 'toggle' ? task.toggle() : task.shiftDays(1)).rejects.toThrow()
          await expectOnlyOther(env)
        }
      )

      it('does not complete it from the header of the note that went', async () => {
        const { env } = await orphan()
        const header = new TaskHeader({ id: 'header', filePath: TASK_PATH })
        await header.load()
        const before = env.text()
        const create = env.app.vault.create.bind(env.app.vault)
        vi.spyOn(env.app.vault, 'create').mockImplementationOnce(async (path, text) => {
          const made = await create(path, text)
          await replace(env)
          return made
        })
        try {
          await expect(header.toggle()).rejects.toThrow('Task not found')
          expect(env.text()).toBe(before)
          expect(header.completedAt).toBeNull()
        } finally {
          header.cleanup()
        }
      })
    })
  })

  it('answers two quick clicks in turn', async () => {
    const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
    const task = make()
    await task.load()
    const first = task.toggle()
    expect(task.completedAt).not.toBeNull()
    await Promise.all([first, task.toggle()])
    expect(task.completedAt).toBeNull()
    expect(await env.read()).not.toContain('completed:')
    expect(env.app.vault.getMarkdownFiles()).toHaveLength(2)
  })

  describe('indexed while a tick is being written', () => {
    /** Runs `during` while the next occurrence is being made. */
    const whileMaking = (during: () => void) => {
      const original = TaskNoteTemplate.prototype.createNoteWithTemplate
      vi.spyOn(TaskNoteTemplate.prototype, 'createNoteWithTemplate').mockImplementationOnce(
        async function (...args) {
          during()
          await flushPromises()
          return original.apply(this, args)
        }
      )
    }

    it('keeps the tick', async () => {
      const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
      const task = make()
      await task.load()
      whileMaking(() => env.app.emit('metadataCache', 'changed', env.file))
      await task.toggle()
      expect(task.completedAt).not.toBeNull()
      expect(await env.read()).toContain('completed:')
      expect(env.app.vault.getMarkdownFiles()).toHaveLength(2)
    })

    it('shows afterwards what else changed in the note meanwhile', async () => {
      const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
      const task = make()
      await task.load()
      whileMaking(() => {
        void env.app.fileManager.processFrontMatter(env.file, (fm) => {
          fm.due = '2028-02-09'
        })
        env.app.emit('metadataCache', 'changed', env.file)
      })
      await task.toggle()
      expect(task.due.format('YYYY-MM-DD')).toBe('2028-02-09')
      expect(task.completedAt).not.toBeNull()
    })

    it('still shows the note when the tick could not be written', async () => {
      const env = taskHarness({ due: '2028-02-01', recurrence: 'every day' })
      const task = make()
      await task.load()
      whileMaking(() => env.app.emit('metadataCache', 'changed', env.file))
      vi.spyOn(env.app.fileManager, 'processFrontMatter').mockRejectedValue(new Error('disk full'))
      await expect(task.toggle()).rejects.toThrow('disk full')
      expect(task.completedAt).toBeNull()
      expect(task.due.format('YYYY-MM-DD')).toBe('2028-02-01')
    })
  })

  it('shows properties indexed after its reload has already run', async () => {
    const env = taskHarness({ due: '2028-02-01' })
    const task = make()
    await task.load()
    env.app.emit('vault', 'modify', env.file)
    env.app.setFrontmatter(TASK_PATH, { type: 'task', due: '2028-02-09' })
    expect(task.due.format('YYYY-MM-DD')).toBe('2028-02-01')
    env.app.emit('metadataCache', 'changed', env.file)
    // Told once the pass is over, however many events it held.
    await Promise.resolve()
    expect(task.due.format('YYYY-MM-DD')).toBe('2028-02-09')
  })

  it('leaves "Task not found" once the note under its bare name is indexed', async () => {
    const env = taskHarness()
    const cache = vi.spyOn(env.app.metadataCache, 'getFileCache').mockReturnValueOnce(null)
    const task = make()
    await task.load()
    expect(task.taskNotFound).toBe(true)
    cache.mockRestore()
    env.app.emit('metadataCache', 'changed', env.file)
    await Promise.resolve()
    expect(task.taskNotFound).toBe(false)
  })
})

describe('removing task links and notes', () => {
  it('removes all supported embeds from open editors and closed files, preserving other links', async () => {
    const embeds = [
      'Tasks/Water seedlings',
      'Tasks/Water seedlings|Alias',
      'Water seedlings',
      'Water seedlings|Alias',
    ]
      .map((link) => `- [ ] [[${link}]]`)
      .join('\n')
    const body = `Before\n\n${embeds}\n\nAfter\n[[Water seedlings]]\n- [x] [[Water seedlings]]`
    const env = taskHarness({}, [
      { path: 'Open.md', content: body },
      { path: 'Closed.md', content: body },
      { path: 'Unchanged.md', content: '[[Water seedlings]]' },
    ])
    let openText = body + '\nUnsaved words'
    const setValue = vi.fn((value: string) => {
      openText = value
    })
    vi.spyOn(env.app.workspace, 'getLeavesOfType').mockReturnValue([
      {
        view: {
          file: env.app.vault.getFileByPath('Open.md'),
          editor: { getValue: () => openText, setValue },
        },
      },
    ] as never)
    // Force a fresh backlink index for this app; this is the same lookup removal uses.
    expect(getBacklinksByPath(TASK_PATH)).toContain('Closed.md')
    const task = make()
    await task.load()
    const trash = vi.spyOn(env.app.fileManager, 'trashFile')
    await task.remove()
    const expected = 'Before\n\nAfter\n[[Water seedlings]]\n- [x] [[Water seedlings]]'
    expect(openText).toBe(expected + '\nUnsaved words')
    expect(await env.read(env.app.vault.getFileByPath('Closed.md')!)).toBe(expected)
    expect(await env.read(env.app.vault.getFileByPath('Open.md')!)).toBe(body)
    expect(await env.read(env.app.vault.getFileByPath('Unchanged.md')!)).toBe('[[Water seedlings]]')
    expect(trash).toHaveBeenCalledWith(env.file)
    expect(env.app.vault.getFileByPath(TASK_PATH)).toBeNull()
    expect(task.loaded).toBe(false)
  })

  it('leaves blank lines elsewhere in the linking notes as they are', async () => {
    const block = '```\none\n\n\n\ntwo\n```\n'
    const plain = `See [[Water seedlings]]\n\n\n\n${block}`
    const env = taskHarness({}, [
      { path: 'Plain.md', content: plain },
      {
        path: 'Embeds.md',
        content: `${block}\nBefore\n\n- [ ] [[Water seedlings]]\n\nAfter\n\n\n\nEnd`,
      },
    ])
    const task = make()
    await task.load()
    await task.remove()
    expect(await env.read(env.app.vault.getFileByPath('Plain.md')!)).toBe(plain)
    expect(await env.read(env.app.vault.getFileByPath('Embeds.md')!)).toBe(
      `${block}\nBefore\n\nAfter\n\n\n\nEnd`
    )
  })

  it('removes an orphan only from its live source editor and avoids redundant writes', () => {
    const env = taskHarness()
    env.editor.setValue('Before\n\n- [ ] [[Missing|Alias]]\n\nAfter')
    const set = vi.spyOn(env.editor, 'setValue')
    const task = make('[[Missing|Alias]]', TASK_PATH)
    task.removeOrphanedLink()
    expect(env.text()).toBe('Before\n\nAfter')
    expect(set).toHaveBeenCalledOnce()
    task.removeOrphanedLink()
    expect(set).toHaveBeenCalledOnce()
    env.close()
    expect(() => task.removeOrphanedLink()).not.toThrow()
    expect(() => make('[[Missing]]').removeOrphanedLink()).not.toThrow()
    expect(() => make('[[Missing]]', 'No source.md').removeOrphanedLink()).not.toThrow()
  })

  it('can remove a missing task without attempting to trash it', async () => {
    const env = taskHarness()
    const trash = vi.spyOn(env.app.fileManager, 'trashFile')
    await make('[[Missing]]').remove()
    expect(trash).not.toHaveBeenCalled()
  })
})
