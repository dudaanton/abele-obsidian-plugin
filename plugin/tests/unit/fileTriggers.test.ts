import { expect, it, vi } from 'vitest'
import { FileTriggers, type FileTrigger } from '../../src/automations/FileTriggers'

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
    expect(wake).toHaveBeenCalledExactlyOnceWith('chat-a', [renamed, created])
    wake.mockResolvedValue(true)
    const deleted = { kind: 'deleted', path: 'notes/sub/other.md' } as const
    triggers.receive(deleted)
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenLastCalledWith('chat-a', [renamed, created, deleted])
    expect(saved[0].lastFired).toBeTypeOf('number')
    triggers.stop()
  } finally {
    vi.useRealTimers()
  }
})

it('delivers an already queued wake to the renamed chat', async () => {
  vi.useFakeTimers()
  const wake = vi.fn().mockResolvedValue(true)
  const triggers = new FileTriggers([], () => {}, wake)
  try {
    triggers.add('old-chat', ['note.md'])
    const event = { kind: 'modified', path: 'note.md' } as const
    triggers.receive(event)
    triggers.moveChat('old-chat', 'new-chat')
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).toHaveBeenCalledExactlyOnceWith('new-chat', [event])
  } finally {
    triggers.stop()
    vi.useRealTimers()
  }
})
