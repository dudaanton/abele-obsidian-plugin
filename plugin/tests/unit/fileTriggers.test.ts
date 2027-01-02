import { expect, it, vi } from 'vitest'
import { FileTriggers, type FileTrigger } from '../../src/automations/FileTriggers'

it('holds queued changes until a paused chat watch is resumed', async () => {
  vi.useFakeTimers()
  const wake = vi.fn(async (_chat, changes) => changes)
  const triggers = new FileTriggers([], () => {}, wake)
  try {
    const { id } = triggers.add('chat', ['note.md'])
    triggers.receive({ kind: 'modified', path: 'note.md' })
    triggers.pauseChat('chat')
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).not.toHaveBeenCalled()
    triggers.resume('chat', id)
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledTimes(1)
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('restores a watch, skips its own writes and queues a batched wake while busy', async () => {
  vi.useFakeTimers()
  try {
    let saved: FileTrigger[] = []
    const persist = (entries: FileTrigger[]) => {
      saved = entries
    }
    const wake = vi.fn().mockResolvedValue(false)
    const initial = new FileTriggers([], persist, wake)
    initial.add('chat-a', ['notes/**/*.md', 'cover.png'])
    initial.stop()
    const triggers = new FileTriggers(saved, persist, wake)
    triggers.receive({ kind: 'modified', path: 'notes/own.md' }, ['chat-a'])
    const renamed = { kind: 'renamed', path: 'archive/note.md', oldPath: 'notes/note.md' } as const
    const created = { kind: 'created', path: 'cover.png' } as const
    triggers.receive(renamed)
    triggers.receive(created)
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledExactlyOnceWith('chat-a', [renamed, created], expect.any(Object))
    wake.mockImplementation(async (_chat, changes) => changes)
    const deleted = { kind: 'deleted', path: 'notes/sub/other.md' } as const
    triggers.receive(deleted)
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenLastCalledWith('chat-a', [renamed, created, deleted], expect.any(Object))
    expect(saved[0].lastFired).toBeTypeOf('number')
    triggers.stop()
  } finally {
    vi.useRealTimers()
  }
})

it('caps refusal backoff at one minute without losing queued changes', async () => {
  vi.useFakeTimers()
  const wake = vi.fn().mockResolvedValue(false)
  const triggers = new FileTriggers([], () => {}, wake)
  try {
    triggers.add('chat', ['note.md'])
    const event = { kind: 'modified', path: 'note.md' } as const
    triggers.receive(event)
    await vi.advanceTimersByTimeAsync(63_500)
    expect(wake).toHaveBeenCalledTimes(7)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(wake).toHaveBeenCalledTimes(7)
    wake.mockRejectedValueOnce(new Error('transient delivery failure'))
    wake.mockImplementation(async (_chat, changes) => changes)
    await vi.advanceTimersByTimeAsync(1)
    expect(wake).toHaveBeenCalledTimes(8)
    await vi.advanceTimersByTimeAsync(1000)
    expect(wake).toHaveBeenCalledTimes(9)
    expect(wake).toHaveBeenLastCalledWith('chat', [event], expect.any(Object))
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('delivers an already queued wake to the renamed chat', async () => {
  vi.useFakeTimers()
  const wake = vi.fn().mockImplementation(async (_chat, changes) => changes)
  const triggers = new FileTriggers([], () => {}, wake)
  try {
    triggers.add('old-chat', ['note.md'])
    const event = { kind: 'modified', path: 'note.md' } as const
    triggers.receive(event)
    triggers.moveChat('old-chat', 'new-chat')
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledExactlyOnceWith('new-chat', [event], expect.any(Object))
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('persists a queued event and pauses after repeated wakes', async () => {
  vi.useFakeTimers()
  try {
    let events: import('../../src/automations/FileTriggers').QueuedFileChange[] = []
    const wake = vi.fn().mockImplementation(async (_chat, changes) => changes)
    const first = new FileTriggers(
      [],
      () => {},
      wake,
      [],
      (pending) => {
        events = pending
      }
    )
    const trigger = first.add('chat', ['notes/'])
    const event = { kind: 'modified', path: 'notes/note.md' } as const
    first.receive(event)
    first.stop()
    const restored = new FileTriggers(
      [trigger],
      () => {},
      wake,
      events,
      (pending) => {
        events = pending
      }
    )
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledTimes(1)
    for (let index = 0; index < 21; index++) {
      restored.receive(event)
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(restored.list('chat')[0].paused).toBe(true)
    expect(wake).toHaveBeenCalledTimes(21)
    restored.resume('chat', trigger.id)
    expect(restored.list('chat')[0].paused).toBe(false)
    restored.stop()
  } finally {
    vi.useRealTimers()
  }
})

it('rechecks removal during chat loading and excludes every writer in the causal chain', async () => {
  vi.useFakeTimers()
  const entered = vi.fn()
  let release!: () => void
  const loaded = new Promise<void>((resolve) => {
    release = resolve
  })
  const delivered = vi.fn()
  const triggers = new FileTriggers(
    [],
    () => {},
    async (chat, _changes, batch) => {
      entered(chat)
      await loaded
      const changes = batch.current()
      if (changes.length) delivered(changes)
      return changes.map(({ event }) => event)
    }
  )
  try {
    triggers.add('first-chat', ['Sample/'])
    triggers.add('second-chat', ['Sample/'])
    const third = triggers.add('third-chat', ['Sample/'])
    triggers.receive({ kind: 'created', path: 'Sample/report.md' }, ['first-chat', 'second-chat'])
    await vi.advanceTimersByTimeAsync(500)
    expect(entered).toHaveBeenCalledExactlyOnceWith('third-chat')
    triggers.remove('third-chat', third.id)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(delivered).not.toHaveBeenCalled()
  } finally {
    release()
    triggers.stop()
    vi.useRealTimers()
  }
})

it('retains a rejected batch for a backoff retry', async () => {
  vi.useFakeTimers()
  const wake = vi
    .fn()
    .mockRejectedValueOnce(new Error('stale history'))
    .mockImplementation(async (_chat, changes) => changes)
  const triggers = new FileTriggers([], () => {}, wake)
  try {
    triggers.add('chat', ['note.md'])
    triggers.receive({ kind: 'modified', path: 'note.md' })
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(wake).toHaveBeenCalledTimes(2)
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('recognizes a prior causal chat after its transcript is renamed', async () => {
  vi.useFakeTimers()
  const wake = vi.fn()
  const triggers = new FileTriggers([], () => {}, wake)
  try {
    triggers.add('old-chat', ['note.md'], 'stable-id')
    triggers.moveChat('old-chat', 'new-chat')
    triggers.receive({ kind: 'modified', path: 'note.md' }, ['stable-id'])
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).not.toHaveBeenCalled()
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})

it('writes the queue of a burst a few times, and all of it once the burst is over', async () => {
  vi.useFakeTimers()
  try {
    const persistPending = vi.fn()
    const wake = vi.fn().mockResolvedValue(false)
    const triggers = new FileTriggers([], () => {}, wake, [], persistPending)
    triggers.add('chat', ['notes/'])
    for (let n = 0; n < 1000; n++) {
      triggers.receive({ kind: 'created', path: `notes/${n}.md` })
      if (n % 3 === 0) await vi.advanceTimersByTimeAsync(1)
    }
    await vi.advanceTimersByTimeAsync(166)
    expect(persistPending.mock.calls.length).toBeLessThanOrEqual(3)
    // The first event is written at once; the chat is busy, and asking it again writes nothing.
    expect(persistPending.mock.calls[0][0].length).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(500)
    const settled = persistPending.mock.calls.length
    expect(persistPending.mock.lastCall![0]).toHaveLength(1000)
    await vi.advanceTimersByTimeAsync(5000)
    expect(persistPending).toHaveBeenCalledTimes(settled)
    triggers.stop()
  } finally {
    vi.useRealTimers()
  }
})

it('writes at once what a wake delivered, and what is left when the app closes', async () => {
  vi.useFakeTimers()
  try {
    const persistPending = vi.fn()
    const wake = vi.fn().mockImplementation(async (_chat, changes) => changes)
    const triggers = new FileTriggers([], () => {}, wake, [], persistPending)
    triggers.add('chat', ['notes/'])
    triggers.receive({ kind: 'created', path: 'notes/a.md' })
    await vi.advanceTimersByTimeAsync(500)
    // Written later, a restart in between would have the chat told of it twice.
    expect(persistPending).toHaveBeenLastCalledWith([])
    triggers.receive({ kind: 'created', path: 'notes/b.md' })
    await vi.advanceTimersByTimeAsync(1)
    triggers.receive({ kind: 'created', path: 'notes/c.md' })
    triggers.savePendingNow()
    expect(persistPending.mock.lastCall![0]).toHaveLength(2)
    triggers.stop()
  } finally {
    vi.useRealTimers()
  }
})
