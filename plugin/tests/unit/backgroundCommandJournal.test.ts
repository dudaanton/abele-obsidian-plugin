import { expect, it } from 'vitest'

import { decodeCommandPage, drainCommandJournal } from '../../src/node/backgroundCommandJournal'

it('drains numbered pages in order and flushes unterminated output before exit', () => {
  const events = Array.from({ length: 442 }, (_, index) => ({
    node_id: 'node',
    stream_id: 'stream',
    seq: index + 1,
    type: 'command.output',
    data: { run_id: index === 0 ? 'unrelated' : 'run', stream: 'stdout', text: 'same\n' },
  }))
  events.push({ ...events[1], seq: 443, data: { ...events[1].data, text: '\ud83d' } })
  events.push({ ...events[1], seq: 444, data: { ...events[1].data, text: '\ude80' } })
  const identity = { node: 'node', stream: 'stream', run: 'run' }
  const first = decodeCommandPage(
    identity,
    { cursor: 0, stdout: '', stderr: '' },
    events.slice(0, 256)
  )
  const second = decodeCommandPage(identity, first.checkpoint, [
    ...events.slice(256),
    {
      ...events[1],
      seq: 445,
      type: 'command.updated',
      data: { run_id: 'run', state: 'exited', exit_code: 3 },
    },
  ])
  expect([...first.records, ...second.records]).toEqual([
    ...Array.from({ length: 441 }, () => ({ kind: 'stdout', text: 'same' })),
    { kind: 'stdout', text: '🚀' },
    { kind: 'exit', code: 3 },
  ])
  expect(second.checkpoint.cursor).toBe(445)
  expect(() => decodeCommandPage(identity, first.checkpoint, events.slice(257))).toThrow('gap')
})

it('starts each fetch from the last committed source cursor', async () => {
  const calls: number[] = []
  const commits: number[] = []
  await drainCommandJournal(
    {
      async head() {
        return 600
      },
      async read(stream_id, after, limit) {
        calls.push(after)
        return Array.from({ length: limit }, (_, index) => ({
          node_id: 'node',
          stream_id,
          seq: after + index + 1,
          type: 'unrelated',
          data: {},
        }))
      },
    },
    { node: 'node', stream: 'stream', run: 'run' },
    { cursor: 15, stdout: '', stderr: '' },
    async (checkpoint) => {
      commits.push(checkpoint.cursor)
    }
  )
  expect(calls).toEqual([15, 271, 527])
  expect(commits).toEqual([271, 527, 600])
})

it('flushes final fragments in source order across pages', () => {
  const identity = { node: 'node', stream: 'stream', run: 'run' }
  const base = { node_id: 'node', stream_id: 'stream' }
  const first = decodeCommandPage(identity, { cursor: 0, stdout: '', stderr: '' }, [
    {
      ...base,
      seq: 1,
      type: 'command.output',
      data: { run_id: 'run', stream: 'stderr', text: 'first' },
    },
  ])
  const second = decodeCommandPage(identity, first.checkpoint, [
    {
      ...base,
      seq: 2,
      type: 'command.output',
      data: { run_id: 'run', stream: 'stdout', text: 'second' },
    },
    {
      ...base,
      seq: 3,
      type: 'command.updated',
      data: { run_id: 'run', state: 'exited', exit_code: 0 },
    },
  ])
  expect(second.records).toEqual([
    { kind: 'stderr', text: 'first' },
    { kind: 'stdout', text: 'second' },
    { kind: 'exit', code: 0 },
  ])
})
