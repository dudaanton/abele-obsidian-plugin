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

it('appends a metadata delta without serializing or parsing the unchanged ledger', async () => {
  const { ChatLogWriter } = await import('../../src/ai/log/ChatLogWriter')
  const { vi } = await import('vitest')
  const writer = new ChatLogWriter()
  const metadata = {
    type: 'abele-chat' as const,
    title: 'Sample chat',
    withdrawnQueue: Array.from({ length: 1000 }, (_, index) => ({
      id: 'sample-ledger-' + index,
      at: 1_800_000_000_000 - index,
      settled: true as const,
    })),
  }
  const snapshot = { metadata, messages: [], internalMessages: [] }
  writer.adopt({ ...snapshot, version: 2, damaged: 0, torn: false, records: 1 })
  const parse = vi.spyOn(JSON, 'parse')
  const stringify = vi.spyOn(JSON, 'stringify')
  try {
    const plan = writer.plan({ ...snapshot, metadata: { ...metadata, title: 'Renamed' } })
    if (plan.kind !== 'append') throw new Error('Expected an append')
    expect(plan.data).not.toContain('withdrawnQueue')
    writer.commit(snapshot, plan)
    expect(parse.mock.calls.some(([text]) => String(text).includes('sample-ledger-'))).toBe(false)
    expect(
      stringify.mock.calls.some(
        ([value]) =>
          value === metadata.withdrawnQueue ||
          (value && typeof value === 'object' && Object.hasOwn(value, 'withdrawnQueue'))
      )
    ).toBe(false)
  } finally {
    parse.mockRestore()
    stringify.mockRestore()
  }
})
