import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { catalogs, validateCatalogs } from '@/i18n/catalogs'
import { screens } from '@/i18n/locales/en/screens'
import ledger from '@/i18n/screens-ledger.json'

it('requires translation review when the English of a screen changes', () => {
  expect(
    Object.fromEntries(
      Object.entries(screens).map(([key, value]) => [
        key,
        createHash('sha256').update(JSON.stringify(value)).digest('hex'),
      ])
    )
  ).toEqual(
    Object.fromEntries(Object.entries(ledger).map(([key, entry]) => [key, entry.englishHash]))
  )
})

it('keeps the screens complete and free of keys another area already has', () => {
  expect(validateCatalogs(catalogs)).toEqual([])
  for (const { context } of Object.values(ledger)) expect(context.trim()).not.toBe('')
  expect(Object.keys(screens).filter((key) => !key.startsWith('screens.'))).toEqual([])
})

// Every letter of a Russian screen is Cyrillic apart from names and formats; prose left in
// English by mistake would pass the completeness check above.
it('has no English sentence left in a translation', () => {
  const english: Record<string, unknown> = screens
  const left: string[] = []
  for (const language of ['ru', 'lv', 'es', 'de'] as const) {
    const catalog: Record<string, unknown> = catalogs[language]
    for (const [key, value] of Object.entries(english)) {
      if (typeof value !== 'string' || !/[a-z]+ [a-z]+/.test(value.replace(/\{\w+\}/g, '')))
        continue
      if (catalog[key] === value) left.push(`${language}/${key}`)
    }
  }
  expect(left).toEqual([])
})
