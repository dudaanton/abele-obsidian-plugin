import { expect, it, vi } from 'vitest'
import { BackgroundTasks, type TaskState } from '@/automations/BackgroundTasks'
import { runListener, ListenerHttpError, type ListenerCall } from '@/automations/runListener'

function registry() {
  let state: TaskState = { tasks: new Map(), batches: new Map(), inbox: [], sequence: 0 }
  return new BackgroundTasks({
    async update(change) {
      const next = structuredClone(state)
      const result = change(next)
      state = next
      return result
    },
  })
}
async function start(tasks: BackgroundTasks, id: string) {
  await tasks.registerListener(
    id,
    id,
    { node: '', nodeIdentity: '', stream: '', path: id, scriptTool: 'script_sample' },
    { script: 'sample.js', revision: 'sample', device: 'desktop', params: { key: id } }
  )
}

it('keeps polling past eight retries, respects server delay and prompts only on first poll', async () => {
  const tasks = registry()
  await start(tasks, 'a')
  const calls: ListenerCall[] = []
  const waits: number[] = []
  const controller = new AbortController()
  await runListener(
    tasks,
    'a',
    controller.signal,
    true,
    async (call) => {
      calls.push(call)
      if (calls.length === 1) throw new ListenerHttpError(409, '120')
      if (calls.length <= 11) throw new ListenerHttpError(503)
      if (calls.length === 12)
        return { cursor: 'one', items: [{ id: 'one', data: 'sample' }], more: true }
      controller.abort()
    },
    async (ms) => {
      waits.push(ms)
    }
  )
  expect(calls).toHaveLength(13)
  expect(calls[0].interactive).toBe(true)
  expect(calls.slice(1).every((call) => !call.interactive)).toBe(true)
  expect(calls.at(-1)?.cursor).toBe('one')
  expect(waits[0]).toBe(120000)
  expect(Math.max(...waits.slice(1))).toBeLessThanOrEqual(60000)
})

it('polls through an unfinished turn and retries a lost acknowledgement with the same cursor', async () => {
  const tasks = registry()
  await start(tasks, 'a')
  const controller = new AbortController()
  const acks: string[] = []
  let polls = 0
  await runListener(
    tasks,
    'a',
    controller.signal,
    false,
    async (call) => {
      if (call.op === 'ack') {
        acks.push(call.cursor!)
        if (acks.length === 1) throw new ListenerHttpError(500)
        return true
      }
      polls++
      if (polls === 1) return { cursor: 'one', items: [{ id: 'one', data: 1 }], more: true }
      if (polls === 2) {
        expect(acks).toEqual([])
        await tasks.deliver('a', { admit: async () => true })
      }
      if (acks.length === 2 || polls > 5) controller.abort()
      return { cursor: 'one', items: [], more: false }
    },
    async () => {}
  )
  expect(acks).toEqual(['one', 'one'])
  expect(await tasks.nextConfirmation('a')).toBeUndefined()
})

it('keeps permission failures local and rejects late results after stop', async () => {
  const tasks = registry()
  await start(tasks, 'a')
  await start(tasks, 'b')
  const first = vi.fn(async () => {
    throw new ListenerHttpError(401)
  })
  const controller = new AbortController()
  await Promise.all([
    runListener(tasks, 'a', controller.signal, false, first),
    runListener(tasks, 'b', controller.signal, false, async (call) => {
      expect(call.params.key).toBe('b')
      await tasks.stopCommand('b', 'b')
      return { cursor: 'late', items: [{ id: 'late', data: 1 }], more: false }
    }),
  ])
  expect(first).toHaveBeenCalledOnce()
  expect((await tasks.commands('a'))[0].observedState).toBe('listener_attention')
  expect((await tasks.commands('b'))[0].listener?.received).toBeUndefined()
})
