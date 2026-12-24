import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Task } from '@/entities/Task'
import { Footer } from '@/entities/Footer'
import { TimeEntry } from '@/entities/TimeEntry'
import { Transaction } from '@/entities/Transaction'
import { Account } from '@/entities/Account'
import { Header } from '@/entities/Header'
import { Note } from '@/entities/Note'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { templateHarness } from '../helpers/templateHarness'

vi.mock('obsidian', async (original) => ({
  ...(await original<typeof import('obsidian')>()),
  debounce: (await import('../helpers/deferredDebounce')).deferredDebounce,
}))

const OLD = 'Sample/Before.md'
const NEW = 'Sample/After.md'
const entities = {
  task: () => {
    const e = new Task({ wikilink: `[[${OLD}]]` })
    return { e, path: () => e.taskPath }
  },
  'time entry': () => {
    const e = new TimeEntry({ wikilink: `[[${OLD}]]` })
    return { e, path: () => e.entryPath }
  },
  transaction: () => {
    const e = new Transaction({ wikilink: `[[${OLD}]]` })
    return { e, path: () => e.transactionPath }
  },
  account: () => {
    const e = new Account({ wikilink: `[[${OLD}]]` })
    return { e, path: () => e.accountPath }
  },
  footer: () => {
    const e = new Footer({ id: 'sample', filePath: OLD })
    return { e, path: () => e.filePath }
  },
  header: () => {
    const e = new Header({ id: 'sample', filePath: OLD })
    return { e, path: () => e.filePath }
  },
  note: () => {
    const e = new Note(OLD)
    return { e, path: () => e.filePath }
  },
}

const delay = AbeleConfig.getInstance().refreshDelay
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  AbeleConfig.getInstance().refreshDelay = 300
  AbeleConfig.getInstance().journals = []
})
afterEach(() => {
  VaultWatcherWrapper.destroy()
  AbeleConfig.getInstance().refreshDelay = delay
  vi.useRealTimers()
})

describe('a note renamed and edited before its entity has reloaded', () => {
  it.each(Object.keys(entities) as (keyof typeof entities)[])(
    'is still followed by its %s',
    async (kind) => {
      const { app } = templateHarness([{ path: OLD, frontmatter: { type: 'sample' } }])
      const { e, path } = entities[kind]()
      await e.load()
      const file = app.vault.getFileByPath(OLD)!
      await app.fileManager.renameFile(file, NEW)
      app.emit('vault', 'rename', file, OLD)
      app.emit('vault', 'modify', file)
      await vi.advanceTimersByTimeAsync(1000)
      expect(path()).toBe(NEW)
      e.cleanup()
    }
  )
})
