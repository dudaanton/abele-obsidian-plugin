import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { TaskHeader } from '@/entities/TaskHeader'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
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
