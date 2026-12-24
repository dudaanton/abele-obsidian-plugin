import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initializeLocale } from '../helpers/i18n'
import { DAMAGED, errorWords, saidWords } from '@/i18n/saidWords'
import { screens } from '@/i18n/locales/en/screens'
import { screens as german } from '@/i18n/locales/de/screens'
import { catalogs } from '@/i18n/catalogs'
import { CanvasSessionError } from '@/canvas/core/session'
import { CanvasPublicationError } from '@/canvas/obsidianStore'
import { CANVAS_CONFLICT } from '@/canvas/core/revision'
import { editCanvas } from '@/canvas/core/edit'
import { parseCell } from '@/spreadsheet/address'

const thrown = (run: () => unknown): Error => {
  try {
    run()
  } catch (error) {
    return error as Error
  }
  throw new Error('nothing was thrown')
}

afterEach(() => initializeLocale('en'))

describe('errors about files, in another language', () => {
  beforeEach(() => initializeLocale('de'))

  it('translates what a canvas really throws, the name of the error left out', () => {
    expect(saidWords(String(new CanvasSessionError('busy')))).toBe(
      german['screens.said.canvasSessionBusy']
    )
    expect(errorWords(new Error(CANVAS_CONFLICT))).toBe(german['screens.said.canvasConflict'])
    const uncertain = errorWords(
      new CanvasPublicationError('unknown', new Error('Canvas session: conflict'))
    )
    expect(uncertain).toContain(german['screens.said.canvasSessionConflict'])
    expect(uncertain).not.toMatch(/canvas_read|session:/)
    const wrong = thrown(() =>
      editCanvas({ nodes: [], edges: [] }, [{ op: 'remove', id: 'sample-card' }] as never)
    )
    expect(errorWords(wrong)).toContain('sample-card')
    expect(errorWords(wrong)).not.toMatch(/Canvas op|Unknown id/)
  })

  it('translates documents, workbooks, books, pictures and scripts', () => {
    for (const [text, key] of [
      ['Select link text', 'wordLinkText'],
      ['Invalid cell address', 'bookAddress'],
      ['This file is not an EPUB book.', 'epubNot'],
      ['Image has no pixels', 'noPixels'],
      ['Script stopped', 'scriptStopped'],
    ] as const)
      expect(saidWords(text), text).toBe(german[`screens.said.${key}`])
    expect(saidWords('File not found: Samples/a.md')).toBe(
      german['screens.protocol.notFound'].replace('{path}', 'Samples/a.md')
    )
    expect(saidWords('The reader does not open .xyz files.')).toContain('.xyz')
  })

  it('says one sentence for a damaged file and keeps the exact cause after it', () => {
    expect(saidWords('Malformed XML attributes')).toBe(
      german['screens.said.damagedInside'].replace('{details}', 'Malformed XML attributes')
    )
  })
})

it('leaves every one of these errors as it was in English', () => {
  for (const text of [...DAMAGED, ...Object.values(screens)])
    if (typeof text === 'string') expect(saidWords(text)).toBe(text)
})

it('finds every sentence again in every language, whichever template could also take it', () => {
  for (const language of ['ru', 'lv', 'es', 'de'] as const) {
    initializeLocale(language)
    const catalog = catalogs[language] as Record<string, unknown>
    const lost = Object.entries(screens).flatMap(([key, value]) => {
      if (!key.startsWith('screens.said.') || typeof value !== 'string') return []
      const fill = (text: string) =>
        text.replace(/\{(\w+)\}/g, (_, name: string) =>
          /^(count|size|limit|status|seconds|present|known)$/.test(name) ? '7' : `Sample-${name}`
        )
      const shown = saidWords(fill(value))
      return shown === fill(value) && catalog[key] !== value ? [`${language} ${key}`] : []
    })
    expect(lost).toEqual([])
  }
})

it('has every damaged file cause still written in the code', () => {
  const code = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(ts|vue)$/.test(file) && file !== join('i18n', 'saidWords.ts'))
    .map((file) => readFileSync(join('src', file), 'utf8'))
    .join('\n')
  expect([...DAMAGED].filter((cause) => !code.includes(cause))).toEqual([])
}, 60_000)

it('still throws the English words an agent reads', () => {
  initializeLocale('de')
  expect(thrown(() => parseCell('?')).message).toBe('Invalid cell address')
})
