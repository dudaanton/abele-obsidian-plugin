import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TFile } from 'obsidian'
import { Footer } from '@/entities/Footer'
import { Log } from '@/entities/Log'
import { Note } from '@/entities/Note'
import { TimeEntry } from '@/entities/TimeEntry'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { configureAbele, useVault } from '../helpers/testEnv'

const PATH = 'Notes/Sample.md'
let app: ReturnType<typeof useVault>

beforeEach(() => {
  vi.useFakeTimers()
  app = useVault([{ path: PATH, frontmatter: { type: 'before', groups: ['[[Before]]'] } }])
  configureAbele()
})
afterEach(() => {
  VaultWatcherWrapper.destroy()
  vi.useRealTimers()
})

const properties = {
  Footer: () => new Footer({ id: 'sample', filePath: PATH }),
  Log: () => new Log(PATH),
  Note: () => new Note(PATH),
  TimeEntry: () => new TimeEntry({ wikilink: '[[Notes/Sample]]' }),
}

it.each(Object.keys(properties) as (keyof typeof properties)[])(
  '%s reads its properties again when the note is indexed long after it changed',
  async (name) => {
    const entity = properties[name]()
    const value = () => (entity instanceof TimeEntry ? entity.groups[0] : entity.type)
    try {
      await entity.load()
      const file = app.vault.getAbstractFileByPath(PATH) as TFile
      app.emit('vault', 'modify', file)
      await vi.advanceTimersByTimeAsync(5000)
      expect(value()).toMatch(/before/i)
      app.setFrontmatter(PATH, { type: 'after', groups: ['[[After]]'] })
      app.emit('metadataCache', 'changed', file)
      await vi.advanceTimersByTimeAsync(5000)
      expect(value()).toMatch(/after/i)
    } finally {
      entity.cleanup()
    }
  }
)
