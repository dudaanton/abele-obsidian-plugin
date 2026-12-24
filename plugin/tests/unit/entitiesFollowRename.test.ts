/**
 * A note renamed and edited at once. The reload is debounced and only the last event of a burst
 * reaches it, so the rename has to be followed the moment it happens, not with the reload.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Header } from '@/entities/Header'
import { Footer } from '@/entities/Footer'
import { Note } from '@/entities/Note'
import { Log } from '@/entities/Log'
import { Task } from '@/entities/Task'
import { Account } from '@/entities/Account'
import { Transaction } from '@/entities/Transaction'
import { TimeEntry } from '@/entities/TimeEntry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { configureAbele, useVault } from '../helpers/testEnv'

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  debounce: (fn: (...args: unknown[]) => unknown, wait: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    return (...args: unknown[]) => {
      clearTimeout(timer)
      timer = setTimeout(() => fn(...args), wait)
    }
  },
}))

const OLD = 'Notes/sample.md'
const LINK = '[[Notes/sample]]'
const NEW = 'Other/renamed.md'
let oldDelay: number

beforeEach(() => {
  vi.useFakeTimers()
  configureAbele({ journals: [] })
  oldDelay = AbeleConfig.getInstance().refreshDelay
  AbeleConfig.getInstance().refreshDelay = 300
})
afterEach(() => {
  AbeleConfig.getInstance().refreshDelay = oldDelay
  VaultWatcherWrapper.destroy()
  vi.useRealTimers()
})

type Watched = { initWatcher(): void; load(force?: boolean): unknown; cleanup(): void }
const cases: [string, () => Watched, (it: never) => string][] = [
  ['Header', () => new Header({ id: 'h', filePath: OLD }), (h: Header) => h.filePath],
  ['Footer', () => new Footer({ id: 'f', filePath: OLD }), (f: Footer) => f.filePath],
  ['Note', () => new Note(OLD), (n: Note) => n.filePath],
  ['Log', () => new Log(OLD), (l: Log) => l.filePath],
  ['Task', () => new Task({ filePath: OLD, wikilink: LINK } as never), (t: Task) => t.taskPath],
  ['Account', () => new Account({ wikilink: LINK }), (a: Account) => a.accountPath],
  [
    'Transaction',
    () => new Transaction({ filePath: OLD, wikilink: LINK } as never),
    (t: Transaction) => t.transactionPath,
  ],
  [
    'TimeEntry',
    () => new TimeEntry({ filePath: OLD, wikilink: LINK } as never),
    (t: TimeEntry) => t.entryPath,
  ],
]

it.each(cases)('%s keeps the new path when an edit follows the rename', async (_, make, path) => {
  const app = useVault([{ path: OLD, frontmatter: { type: 'sample' } }])
  const entity = make()
  entity.initWatcher()
  const load = vi.spyOn(entity, 'load')
  const file = app.vault.getFileByPath(OLD)!
  expect(path(entity as never)).toBe(OLD)

  await app.vault.rename(file, NEW)
  app.emit('vault', 'rename', file, OLD)
  app.emit('vault', 'modify', file)
  await vi.advanceTimersByTimeAsync(300)

  expect(path(entity as never)).toBe(NEW)
  expect(load).toHaveBeenCalledTimes(1)
  entity.cleanup()
})
