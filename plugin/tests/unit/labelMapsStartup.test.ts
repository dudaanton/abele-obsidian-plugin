import { expect, it, vi } from 'vitest'

const reads = vi.hoisted(() => ({ catalog: 0 }))
vi.mock('@/i18n/locales/en/pilot', async (original) => {
  const real = await original<typeof import('@/i18n/locales/en/pilot')>()
  return {
    ...real,
    en: new Proxy(real.en, {
      ownKeys: (target) => {
        reads.catalog++
        return Reflect.ownKeys(target)
      },
    }),
  }
})

it('walks the English catalog for label lookups only when a label is first asked for', async () => {
  // Merging the catalogs reads this one once, and that is what the start needs.
  await import('@/i18n')
  const merged = reads.catalog
  const { settingsLabel, transferLabel } = await import('@/i18n/settingsLabels')
  const { settingsSyncText } = await import('@/i18n/settingsSync')
  expect(reads.catalog).toBe(merged)

  expect(settingsLabel('GitHub')).toBe('Git hosting')
  expect(settingsLabel('A label of the owner')).toBe('A label of the owner')
  expect(transferLabel({ id: 'sample', section: 'lists', label: 'My list' })).toBe('My list')
  expect(settingsSyncText('No such template {n}', { n: 1 })).toBe('No such template 1')
  const read = reads.catalog
  expect(read).toBeGreaterThan(merged)
  settingsLabel('GitHub')
  settingsSyncText('No such template {n}', { n: 2 })
  expect(reads.catalog).toBe(read)
})
