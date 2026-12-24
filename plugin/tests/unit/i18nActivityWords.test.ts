import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initializeLocale } from '../helpers/i18n'
import { activityWords } from '@/i18n/activityWords'
import { screens } from '@/i18n/locales/en/screens'
import { screens as german } from '@/i18n/locales/de/screens'
import { appliedActivity, SyncActivityLog } from '@/sync/activityLog'
import { transferText } from '@/sync/transferProgress'
import { settingsSyncText } from '@/i18n/settingsSync'

/** What the log itself writes while files are compared and then uploaded. */
function written(): string[] {
  const lines: string[] = []
  let now = 0
  const log = new SyncActivityLog(
    (line) => lines.push(line),
    () => now
  )
  const compare = { stage: 'Comparing files', totalKnown: true }
  log.update({ ...compare, completed: 1, total: 10 })
  log.update({ ...compare, completed: 5, total: 10 })
  log.update({ ...compare, completed: 0, total: 12 })
  log.update({ stage: 'Downloading', completed: 1, total: 4, totalKnown: false, bytes: 2048 })
  now = 40_000
  log.update({
    stage: 'Uploading',
    completed: 1,
    total: 4,
    totalKnown: true,
    bytes: 1024 * 1024,
    totalBytes: 3 * 1024 * 1024,
    secondsLeft: 100,
  })
  log.update({ stage: 'Preparing folders', completed: 2 })
  log.update({ stage: 'Checking the vault', completed: 3 })
  log.update()
  return lines
}

afterEach(() => initializeLocale('en'))

it('leaves the kept lines as they are in English', () => {
  for (const line of [...written(), 'Uploaded Samples/a.md', 'Error: Sync is paused'])
    expect(activityWords(line)).toBe(line)
})

describe('in another language', () => {
  beforeEach(() => initializeLocale('de'))

  it('translates every progress line the log writes', () => {
    const lines = written()
    expect(lines.length).toBeGreaterThan(6)
    expect(lines.some((line) => line.includes('continues'))).toBe(true)
    expect(lines.some((line) => line.includes('started again'))).toBe(true)
    for (const line of lines) {
      const shown = activityWords(line)
      expect(shown).not.toMatch(
        /started|ended|stopped|continues|\bfiles?\b|folders?|Comparing|loading\b|transferred|left/
      )
      // The numbers of the line are all still there.
      expect(shown.match(/\d+/g)).toEqual(expect.arrayContaining(line.match(/\d+/g)!))
    }
  })

  it('writes counts as the connection’s own row does', () => {
    const one = { stage: 'Downloading', completed: 3, total: 10, totalKnown: true, bytes: 1536 }
    expect(activityWords(transferText(one))).toBe(transferText(one, settingsSyncText))
  })

  it('translates what happened to a file and keeps its path whole', () => {
    const path = 'Samples/a · b: 3 of 4 files.md'
    for (const change of [
      { kind: 'upsert', origin: 'local', path },
      { kind: 'upsert', origin: 'remote', path },
      { kind: 'delete', origin: 'remote', path },
      { kind: 'move', origin: 'local', from: 'Samples/old.md', path },
    ]) {
      const line = appliedActivity(change as never)
      expect(activityWords(line)).toContain(path)
      expect(activityWords(line)).not.toMatch(/Uploaded|Downloaded|Deleted|Moved/)
    }
  })

  it('translates the reason inside a line', () => {
    const paused = german['screens.said.syncPaused']
    expect(activityWords('Error: Sync is paused')).toBe(
      german['screens.activity.error'].replace('{reason}', paused)
    )
    expect(activityWords('sync failed: Sync is paused')).toContain(paused)
    expect(activityWords('Sync is paused')).toBe(paused)
    expect(activityWords('push: replaying 3 ops under sample')).toBe(
      'push: replaying 3 ops under sample'
    )
  })
})

// The lookup is by the English text: a reworded line would quietly lose its translation.
it('has every line it looks for still written by the plugin or the sync library', () => {
  const read = (root: string, kind: RegExp) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => kind.test(file) && !file.startsWith(join('i18n', 'locales')))
      .map((file) => readFileSync(join(root, file), 'utf8'))
      .join('\n')
      .replace(/['"`]\s*\+\s*['"`]/g, '')
  const code =
    read('src/sync', /\.ts$/) + read('node_modules/@abele/sync-sdk/dist/internal/core', /\.js$/)
  // Written as `Deleted ${origin === 'local' ? 'remotely' : 'locally'} …`.
  const pieces: Record<string, string[]> = Object.fromEntries(
    ['Deleted remotely', 'Deleted locally', 'Moved remotely', 'Moved locally'].map((words) => {
      const [first, second] = words.split(' ')
      return [words, [`\`${first} \${`, `'${second}'`]]
    })
  )
  const lost = Object.entries(screens).flatMap(([key, value]) =>
    key.startsWith('screens.activity.') && typeof value === 'string'
      ? value
          .split(/\{\w+\}/)
          .map((part) => part.trim())
          .filter(
            (part) =>
              part.length > 2 && !(pieces[part] ?? [part]).every((piece) => code.includes(piece))
          )
          .map((part) => `${key}: ${part}`)
      : []
  )
  expect(lost).toEqual([])
}, 60_000)
