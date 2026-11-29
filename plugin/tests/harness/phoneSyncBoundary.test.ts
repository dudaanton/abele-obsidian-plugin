import { expect, it } from 'vitest'
import { phoneSyncNeedsReset } from '../e2e/helpers/phoneSyncBoundary'

it('leaves an empty phone fixture alone between files', () => {
  expect(phoneSyncNeedsReset({ records: [], journal: [], rows: [] })).toBe(false)
})

it.each([
  'records',
  'cleanup',
  'liveRecords',
  'rows',
  'candidates',
  'questions',
  'journal',
] as const)('catches leaked %s before the next file', (field) => {
  expect(phoneSyncNeedsReset({ [field]: ['fixture state'] })).toBe(true)
})
