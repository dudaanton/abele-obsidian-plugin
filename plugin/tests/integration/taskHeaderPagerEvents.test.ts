import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { TaskHeader } from '@/entities/TaskHeader'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { useVault } from '../helpers/testEnv'
import { taskHarness, TASK_PATH } from '../helpers/taskHarness'

vi.mock('obsidian', async (original) => ({
  ...(await original<typeof import('obsidian')>()),
  debounce: (await import('../helpers/deferredDebounce')).deferredDebounce,
}))

const NEXT = 'Tasks/Water seedlings 2028-01-05.md'
let env: ReturnType<typeof taskHarness>
let header: TaskHeader
const config = AbeleConfig.getInstance()
const before = { folder: config.tasksFolder, delay: config.refreshDelay }

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  config.tasksFolder = 'Tasks'
  config.refreshDelay = 300
  env = taskHarness({ recurrence: 'every day', due: '2028-01-04' }, [
    {
      path: NEXT,
      frontmatter: { type: 'task', recurrence: 'every day', due: '2028-01-05' },
      content: 'Water seedlings',
    },
  ])
  header = reactive(new TaskHeader({ id: 'header', filePath: TASK_PATH })) as TaskHeader
  await header.load()
})
afterEach(() => {
  header.cleanup()
  VaultWatcherWrapper.destroy()
  config.tasksFolder = before.folder
  config.refreshDelay = before.delay
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the arrows of two series that share a title and dates', () => {
  const props = (due: string, groups: string) => ({
    type: 'task',
    recurrence: 'every day',
    created: '2028-01-01',
    due,
    groups,
  })
  const note = (path: string, due: string, groups: string) => ({
    path,
    frontmatter: props(due, groups),
    content: 'Water seedlings',
  })
  const OTHER = 'Tasks/Water seedlings (1).md'
  const OTHER_NEXT = 'Tasks/Water seedlings 2028-01-05 (1).md'
  const arrowsOf = async (path: string, withOwnNext = true) =>
    arrowsAmong(path, [
      note(TASK_PATH, '2028-01-04', '[[Garden]]'),
      note(OTHER, '2028-01-04', '[[Balcony]]'),
      note(NEXT, '2028-01-05', '[[Garden]]'),
      ...(withOwnNext ? [note(OTHER_NEXT, '2028-01-05', '[[Balcony]]')] : []),
    ])
  const arrowsAmong = async (path: string, all: ReturnType<typeof note>[]) => {
    const app = useVault(all)
    const file = app.vault.getFileByPath(path)!
    const text = await app.vault.read(file)
    Object.assign(app, {
      workspace: { getLeavesOfType: () => [{ view: { file, editor: { getValue: () => text } } }] },
    })
    header.cleanup()
    header = reactive(new TaskHeader({ id: 'header', filePath: path })) as TaskHeader
    await header.load()
    return [header.previousOccurrence, header.nextOccurrence]
  }

  it('lead each along its own series', async () => {
    expect(await arrowsOf(TASK_PATH)).toEqual([null, NEXT])
    expect(await arrowsOf(OTHER)).toEqual([null, OTHER_NEXT])
    expect(await arrowsOf(NEXT)).toEqual([TASK_PATH, null])
    expect(await arrowsOf(OTHER_NEXT)).toEqual([OTHER, null])
  })

  it('lead nowhere while only the other series has gone on', async () => {
    expect(await arrowsOf(OTHER, false)).toEqual([null, null])
  })

  it('do not cross over to a reopened task counted from its completion', async () => {
    const counted = (path: string, due: string, groups: string, completed?: string) => {
      const made = note(path, due, groups)
      const recurrence = 'every 3 days from completion'
      return {
        ...made,
        frontmatter: { ...made.frontmatter, recurrence, ...(completed ? { completed } : {}) },
      }
    }
    const sibling = 'Tasks/Water seedlings 2028-01-13 (1).md'
    for (const [due, completed] of [
      ['2028-01-13'],
      ['2028-01-10', '2028-01-20'],
      ['2028-01-10'],
    ]) {
      const next = `Tasks/Water seedlings ${due}.md`
      const all = [
        counted(TASK_PATH, '2028-01-01', '[[Garden]]'),
        counted(next, due, '[[Garden]]', completed),
        counted(sibling, '2028-01-13', '[[Balcony]]'),
      ]
      expect(await arrowsAmong(sibling, all)).toEqual([null, null])
      expect(await arrowsAmong(next, all)).toEqual([TASK_PATH, null])
    }
  })
})

describe('the arrows of an open recurring task while other notes arrive', () => {
  it('look through the vault once a burst and stay in place meanwhile', async () => {
    expect(header.nextOccurrence).toBe(NEXT)
    env.app.resetStats()
    const file = env.app.vault.getFileByPath(NEXT)
    const seen = new Set<string | null>()
    for (let i = 0; i < 200; i++) {
      env.app.emit('metadataCache', 'changed', file)
      env.app.emit('metadataCache', 'resolved')
      seen.add(header.nextOccurrence)
      await Promise.resolve()
      seen.add(header.nextOccurrence)
    }
    expect(env.app.stats.getMarkdownFiles).toBe(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(env.app.stats.getMarkdownFiles).toBe(1)
    seen.add(header.nextOccurrence)
    expect([...seen]).toEqual([NEXT])
  })

  it('go once the note they lead to is gone', async () => {
    const file = env.app.vault.getFileByPath(NEXT)!
    await env.app.vault.delete(file)
    env.app.emit('vault', 'delete', file)
    await vi.advanceTimersByTimeAsync(300)
    expect(header.nextOccurrence).toBeNull()
  })

  it('look for nothing after the note is closed', async () => {
    env.app.emit('metadataCache', 'resolved')
    header.cleanup()
    env.app.resetStats()
    await vi.advanceTimersByTimeAsync(1000)
    expect(env.app.stats.getMarkdownFiles).toBe(0)
  })
})
