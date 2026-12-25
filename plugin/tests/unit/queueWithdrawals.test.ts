import { expect, it } from 'vitest'
import { mergeQueueWithdrawals } from '../../src/ai/queueWithdrawals'

it('merges positive evidence by id and keeps the newest 200 withdrawals', () => {
  const now = Date.now()
  const original = Array.from({ length: 205 }, (_, i) => ({ id: `sample-${i}`, at: now - i - 2 }))
  const merged = mergeQueueWithdrawals(
    original,
    [
      { id: 'sample-204', at: now - 1 },
      { id: 'sample-expired', at: now - 31 * 24 * 60 * 60 * 1000 },
    ],
    undefined
  )
  expect(merged).toEqual([{ id: 'sample-204', at: now - 1 }, ...original.slice(0, 199)])
})
