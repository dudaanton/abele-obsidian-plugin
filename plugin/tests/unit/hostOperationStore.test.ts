import { expect, it } from 'vitest'
import * as operations from '@/ai/tools/node/hostOperationStore'
import { messageLine } from '@/ai/log/chatRecords'

it('finds an active run from a shared row without a local checkpoint', () => {
  const rows = [
    {
      id: 'sample-row',
      role: 'tool-call' as const,
      content: '',
      timestamp: 1,
      toolCallId: 'sample-call',
      hostOperation: { kind: 'run' as const, id: 'sample-run', node: 'sample-node' },
    },
    {
      id: 'sample-finished',
      role: 'tool-call' as const,
      content: '',
      timestamp: 2,
      toolCallId: 'sample-finished',
      hostOperation: {
        kind: 'run' as const,
        id: 'sample-done',
        node: 'sample-node',
        terminal: { state: 'exited', exitCode: 0 },
      },
    },
  ]
  expect(operations.activeHostRuns(JSON.parse(JSON.stringify(rows)))).toEqual([rows[0]])
})

it('derives a protocol operation ID from shared chat and call identity alone', async () => {
  const first = await operations.hostOperationId('sample-chat', 'sample-call')
  expect(first).toMatch(/^host-[a-f0-9]{64}$/)
  expect(await operations.hostOperationId('sample-chat', 'sample-call')).toBe(first)
  expect(await operations.hostOperationId('other-chat', 'sample-call')).not.toBe(first)
  expect(await operations.hostOperationId('sample-chat', 'other-call')).not.toBe(first)
})

it('saves the shared identity and terminal outcome without checkpointing live output', () => {
  const row = {
    id: 'sample-row',
    role: 'tool-call' as const,
    content: '',
    timestamp: 1,
    toolCallId: 'sample-call',
    hostOperation: { kind: 'run' as const, id: 'sample-run', node: 'sample-node' },
  }
  expect(messageLine({ ...row, hostCommandOutput: 'live output' })).toBe(messageLine(row))
  const terminal = { state: 'exited', exitCode: 0 }
  expect(
    JSON.parse(messageLine({ ...row, hostOperation: { ...row.hostOperation, terminal } }))
  ).toMatchObject({ hostOperation: { id: 'sample-run', terminal } })
})

it('keeps an old operation identity after many later calls', async () => {
  const first = await operations.hostOperationId('sample-chat', 'sample-call')
  await Promise.all(
    Array.from({ length: 257 }, (_, i) => operations.hostOperationId('sample-chat', String(i)))
  )
  expect(await operations.hostOperationId('sample-chat', 'sample-call')).toBe(first)
})

it('recovers a legacy ID and rejects reusing its call on another node', () => {
  const id = crypto.randomUUID()
  const storage = {
    loadLocalStorage: (key: string) =>
      key === 'abele.host-operation:["sample-chat","sample-call"]'
        ? { id, node: 'sample-node', operation: 'edit' }
        : undefined,
  }
  expect(
    operations.findHostOperation(storage, 'sample-chat', 'sample-call', 'sample-node', 'edit')
  ).toBe(id)
  expect(() =>
    operations.findHostOperation(storage, 'sample-chat', 'sample-call', 'other-node', 'edit')
  ).toThrow()
})
