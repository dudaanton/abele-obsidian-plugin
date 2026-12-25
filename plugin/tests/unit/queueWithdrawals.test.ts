import { expect, it } from 'vitest'
import { mergeQueueWithdrawals } from '../../src/ai/queueWithdrawals'

it('merges positive evidence by id and retains older evidence beyond 200 withdrawals', () => {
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
  expect(merged).toEqual([
    { id: 'sample-204', at: now - 1 },
    ...original.slice(0, 204),
    { id: 'sample-expired', at: now - 31 * 24 * 60 * 60 * 1000 },
  ])
})

it('settles a twice-transferred entry when the first delivery reaches the third device', async () => {
  const { mergeQueueForWrite } = await import('../../src/ai/queueWithdrawals')
  const metadata = {
    type: 'abele-chat' as const,
    queuedMessages: [
      {
        id: 'sample-third',
        ownerDeviceId: 'sample-device',
        content: 'Sample message',
        replacesQueueId: 'sample-second',
        originalQueueId: 'sample-first',
      },
    ],
  }
  expect(
    mergeQueueForWrite(metadata, null, 'sample-device', (id) => id === 'sample-first', undefined)
      .queuedMessages
  ).toBeUndefined()
})
