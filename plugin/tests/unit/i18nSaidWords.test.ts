import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initializeLocale } from '../helpers/i18n'
import { errorWords, saidWords } from '@/i18n/saidWords'
import { settingsSyncText } from '@/i18n/settingsSync'
import { screens } from '@/i18n/locales/en/screens'
import { screens as german } from '@/i18n/locales/de/screens'
import { nodeErrorDetails, nodeErrorWords, nodeFailure } from '@/node/errorWords'
import { importWords } from '@/requests/importInto'
import { t } from '@/i18n'
import { connectionError } from '@/sync/tokenUi'
import { connectionLine } from '@/sync/connectionLine'

afterEach(() => initializeLocale('en'))

describe('in English', () => {
  beforeEach(() => initializeLocale('en'))
  it('says an error exactly as it was thrown', () => {
    for (const text of [
      'Credential omitted: the value of token',
      'Error: Too many network redirects',
      'Sample.md: The local file changed; this version remains pending',
    ])
      expect(saidWords(text)).toBe(text)
  })
})

describe('in another language', () => {
  beforeEach(() => initializeLocale('de'))
  it('translates a whole sentence, one with values, and a sentence inside it', () => {
    expect(saidWords('Too many network redirects')).toBe(german['screens.said.redirects'])
    const omitted = saidWords('Credential omitted: the value of token')
    expect(omitted).toContain('token')
    expect(omitted).not.toMatch(/Credential|the value/)
    expect(saidWords('Not saved: Too many network redirects')).toBe(
      german['screens.said.notSaved'].replace('{reason}', german['screens.said.redirects'])
    )
  })
  it('keeps the file before a reason and drops the name of the error', () => {
    const pending = german['screens.said.versionPending']
    expect(saidWords('Sample.md: The local file changed; this version remains pending')).toBe(
      `Sample.md: ${pending}`
    )
    expect(errorWords(new Error('Too many network redirects'))).toBe(
      german['screens.said.redirects']
    )
    expect(saidWords('Error: Too many network redirects')).toBe(german['screens.said.redirects'])
  })
  it('leaves words it does not know, and a sentence already translated, alone', () => {
    for (const text of ['', 'sample provider said: no', german['screens.said.redirects']])
      expect(saidWords(text)).toBe(text)
  })
  it('keeps a value with replacement signs as it is', () => {
    expect(saidWords('Credential omitted: the value of a$&b$1')).toContain('a$&b$1')
  })
  it('explains a node refusal and keeps an unknown code beside its words', () => {
    const closed = german['screens.said.nodeClosed']
    expect(nodeErrorWords('Node connection closed')).toBe(closed)
    expect(nodeErrorDetails('Node connection closed')).toBe(closed)
    expect(nodeFailure(new Error('Node connection closed'), 'sample')).toBe(closed)
    expect(nodeFailure(new Error('git_timeout'), 'sample')).toBe(
      `${t('node.error.gitTimeout')} (git_timeout)`
    )
    expect(nodeFailure(new Error('Sample provider said no'), 'sample')).toBe(
      'Sample provider said no'
    )
    expect(nodeFailure(undefined, 'sample')).toBe('sample')
  })
  it('translates a sync stop on screen while the kept error stays English', () => {
    const reason = 'The local folder is missing; sync remains stopped'
    const shown = german['screens.said.folderMissing']
    const failure = Object.assign(new Error(reason), { code: 'startup-stage' })
    expect(connectionError(failure)).toBe(reason)
    expect(connectionError(failure, false, settingsSyncText)).toBe(shown)
    const row = { status: 'paused', paused: true } as Parameters<typeof connectionLine>[0]
    const stopped = { safetyStop: reason } as Parameters<typeof connectionLine>[1]
    expect(connectionLine(row, stopped)).toBe(reason)
    expect(connectionLine(row, stopped, settingsSyncText)).toBe(shown)
  })
  it('tells an agent about an import in English and the person in their language', () => {
    const outcome = {
      made: ['Sample/a', 'Sample/b'],
      collections: ['Sample'],
      skipped: ['c'],
      vars: ['port'],
      leftOut: ['the token of auth:bearer'],
    }
    expect(importWords(outcome, 'local')).toBe(
      'Imported 2 requests into Sample; 1 skipped. Added to local: port. Left out, as they carried credentials: the token of auth:bearer. Put them back as saved keys, ${abele_key:name}.'
    )
    const shown = importWords(outcome, 'local', t)
    expect(shown).toContain('${abele_key:name}')
    expect(shown).not.toMatch(/Imported|Left out|the token of/)
  })
})

// The lookup is by the English text: a reworded error would quietly lose its translation.
it('has every sentence it looks for still written in the code', () => {
  const plain = (text: string) =>
    text
      .replace(/\\(['"`])/g, '$1')
      .replace(/['"`]\s*\+\s*['"`]/g, '')
      .replace(/\s+/g, ' ')
  const code = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(ts|vue)$/.test(file) && !file.startsWith(join('i18n', 'locales')))
    .map((file) => plain(readFileSync(join('src', file), 'utf8')))
    .join('\n')
  // Put together from pieces where they are thrown; each piece is looked for instead.
  const pieces: Record<string, string[]> = {
    'has no value in any environment': [' has no value in ${', "'any environment'"],
    "Couldn't send changes. Native": ["Couldn't send changes", '. Native ${phase}'],
    'Server unavailable. Native': ["'Server unavailable'", '. Native ${phase}'],
    'Sync interrupted. Native': ["'Sync interrupted'", '. Native ${phase}'],
    'Case collision:': ['${kind} collision: ${', "'Case'"],
    'Normalization collision:': ['${kind} collision: ${', "'Normalization'"],
    'Canvas source publication outcome is uncertain; use canvas_read and compare with the intended changes before any further edit; do not retry publication blindly:':
      [
        "'Canvas source publication outcome is uncertain; use canvas_read and compare with the intended changes before any further edit; do not retry publication blindly'",
        '${status}: ${',
      ],
    'Canvas source was written and acknowledged, but local reporting failed:': [
      "'Canvas source was written and acknowledged, but local reporting failed'",
      '${status}: ${',
    ],
    'Canvas source was written, but local acknowledgment is pending; do not retry publication blindly:':
      [
        "'Canvas source was written, but local acknowledgment is pending; do not retry publication blindly'",
        '${status}: ${',
      ],
    ...Object.fromEntries(
      ['busy', 'conflict', 'stale', 'no-draft', 'empty-history'].map((code) => [
        `Canvas session: ${code}`,
        ['`Canvas session: ${code}`', `CanvasSessionError('${code}')`],
      ])
    ),
  }
  const lost = Object.entries(screens).flatMap(([key, value]) =>
    typeof value === 'string' &&
    key.startsWith('screens.said.') &&
    !key.startsWith('screens.said.host.') &&
    // A sentence the code asks for by its key cannot drift.
    !code.includes(`'${key}'`)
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
