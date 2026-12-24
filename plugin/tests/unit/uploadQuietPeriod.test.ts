import { afterEach, expect, it, vi } from 'vitest'
import { MemoryFileSystem } from '@abele/sync-sdk/core'
import { UploadQuietPeriod } from '@/sync/uploadQuietPeriod'

afterEach(() => vi.useRealTimers())
function setup() {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const fs = new MemoryFileSystem()
  const sent: string[] = []
  const gate = new UploadQuietPeriod(
    fs,
    (paths) => sent.push(...paths),
    () => {}
  )
  return { fs, gate, sent }
}
it('forwards first-upload and incoming-write notifications without filesystem work', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  const stat = vi.spyOn(fs, 'stat')
  await gate.notice(['note.md'])
  expect(sent).toEqual(['note.md'])
  expect(stat).not.toHaveBeenCalled()
  expect(gate.pending).toBe(0)
  gate.stop()
})

it('releases waiting children when their deleted folder arrives without child notifications', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('Folder/note.md', new Uint8Array(100), Date.now())
  gate.synced('Folder/note.md')
  await gate.notice(['Folder/note.md'])
  await fs.remove('Folder/note.md')
  await gate.notice(['Folder'])
  expect(sent).toEqual(['Folder/note.md', 'Folder'])
  expect(gate.pending).toBe(0)
  gate.stop()
})
it('limits a note edited every second for a minute to six uploads, without delaying another file', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  let uploads = 0
  for (let second = 1; second <= 60; second++) {
    await vi.advanceTimersByTimeAsync(1000)
    await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
    await gate.notice(['note.md'])
    if (sent.includes('note.md')) {
      uploads++
      sent.length = 0
      gate.synced('note.md')
    }
    if (second === 1) {
      expect(gate.pending).toBe(1)
      await fs.writeAtomic('other.md', new Uint8Array(1), Date.now())
      await gate.notice(['other.md'])
      expect(sent.splice(0)).toEqual(['other.md'])
    }
  }
  expect(uploads).toBeGreaterThanOrEqual(3)
  expect(uploads).toBeLessThanOrEqual(6)
  gate.stop()
})
it.each([
  [10 * 1024, 10_000],
  [100 * 1024, 20_000],
  [100 * 1024 + 1, 30_000],
])('holds %i bytes for %i ms since the last sync', async (size, delay) => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(size), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  expect(gate.refusal('note.md')?.code).toBe('rate_limited')
  await vi.advanceTimersByTimeAsync(delay - 1)
  expect(sent).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(sent).toEqual(['note.md'])
  expect(gate.refusal('note.md')).toBeUndefined()
  gate.stop()
})
it.each(['quit', 'background', 'sync now', 'unload'])(
  '%s flushes pending edits immediately',
  async () => {
    const { fs, gate, sent } = setup()
    await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
    gate.synced('note.md')
    await gate.notice(['note.md'])
    await gate.flush(async () => {
      expect(sent).toEqual(['note.md'])
      expect(gate.refusal('note.md')).toBeUndefined()
      gate.synced('note.md')
    })
    expect(gate.pending).toBe(0)
    gate.stop()
  }
)
it('does not delay a deletion or either side of a rename', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  await fs.move('note.md', 'renamed.md')
  await gate.notice(['note.md', 'renamed.md'])
  expect(sent.splice(0)).toEqual(['note.md', 'renamed.md'])
  gate.synced('renamed.md')
  await gate.notice(['renamed.md'])
  await fs.remove('renamed.md')
  await gate.notice(['renamed.md'])
  expect(sent).toEqual(['renamed.md'])
  expect(gate.pending).toBe(0)
  gate.stop()
})
it('a pause prevents timer and flush uploads; resuming releases the latest work', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  gate.pause(true)
  await vi.advanceTimersByTimeAsync(60_000)
  const work = vi.fn()
  await gate.flush(work)
  expect(work).not.toHaveBeenCalled()
  expect(sent).toEqual([])
  expect(gate.pending).toBe(1)
  gate.pause(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(sent).toEqual(['note.md'])
  gate.stop()
})
it('a restarted runtime has no quiet hold on durable unsent disk content', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  gate.stop()
  const restarted = new UploadQuietPeriod(
    fs,
    (paths) => sent.push(...paths),
    () => {}
  )
  await restarted.notice(['note.md'])
  expect(sent).toEqual(['note.md'])
  expect(await fs.read('note.md')).toHaveLength(100)
  restarted.stop()
})
it('does not hold an edit for the hour the system clock was moved back', async () => {
  const { fs, gate, sent } = setup()
  vi.setSystemTime(10_000_000)
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  vi.setSystemTime(Date.now() - 3_600_000)
  await gate.notice(['note.md'])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(sent).toEqual(['note.md'])
  expect(gate.refusal('note.md')).toBeUndefined()
  expect(gate.pending).toBe(0)
  // The next upload is dated by the corrected clock and waits as usual.
  sent.length = 0
  gate.synced('note.md')
  await gate.notice(['note.md'])
  expect(gate.refusal('note.md')?.code).toBe('rate_limited')
  await vi.advanceTimersByTimeAsync(9_999)
  expect(sent).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(sent).toEqual(['note.md'])
  gate.stop()
})
it('releases an already waiting edit on time after the system clock moves back', async () => {
  const { fs, gate, sent } = setup()
  vi.setSystemTime(10_000_000)
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  vi.setSystemTime(Date.now() - 3_600_000)
  // Any other activity sets the timer again under the corrected clock.
  gate.pause(true)
  gate.pause(false)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(sent).toEqual(['note.md'])
  expect(gate.refusal('note.md')).toBeUndefined()
  gate.stop()
})
it('keeps an edit released while a clock moved back catches up with its wait', async () => {
  const { fs, gate, sent } = setup()
  vi.setSystemTime(10_000_000)
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  vi.setSystemTime(Date.now() - 12_000)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(sent.splice(0)).toEqual(['note.md'])
  // Nine seconds of the old wait are left on the clock, and no timer would announce it again.
  await vi.advanceTimersByTimeAsync(3_000)
  expect(gate.refusal('note.md')).toBeUndefined()
  // Typing on before the upload does not take the release back either.
  await gate.notice(['note.md'])
  expect(sent.splice(0)).toEqual(['note.md'])
  expect(gate.refusal('note.md')).toBeUndefined()
  // Once sent, the next edit waits as usual.
  gate.synced('note.md')
  await gate.notice(['note.md'])
  expect(gate.refusal('note.md')?.code).toBe('rate_limited')
  await vi.advanceTimersByTimeAsync(10_000)
  expect(sent).toEqual(['note.md'])
  gate.stop()
})
it('does not refuse an edit again after one exchange found its wait over', async () => {
  const { fs, gate, sent } = setup()
  vi.setSystemTime(10_000_000)
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  vi.setSystemTime(Date.now() - 5_000)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(gate.refusal('note.md')).toBeUndefined()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(gate.refusal('note.md')).toBeUndefined()
  // The edit is still announced at the end of its original wait.
  await vi.advanceTimersByTimeAsync(4_000)
  expect(sent).toEqual(['note.md'])
  gate.stop()
})
it('keeps an edit released when a flush could not send it', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  await expect(
    gate.flush(async () => {
      throw new Error('offline')
    })
  ).rejects.toThrow('offline')
  expect(sent).toEqual(['note.md'])
  expect(gate.refusal('note.md')).toBeUndefined()
  gate.stop()
})
it('releases an idle edit on time when the clock moves back by less than its wait', async () => {
  const { fs, gate, sent } = setup()
  vi.setSystemTime(10_000_000)
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  // Nothing asks about the edit in between: only its own timer can release it.
  vi.setSystemTime(Date.now() - 5_000)
  await vi.advanceTimersByTimeAsync(9_999)
  expect(sent).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(sent).toEqual(['note.md'])
  expect(gate.refusal('note.md')).toBeUndefined()
  gate.stop()
})
it('counts the wait from the last upload when an edit follows small steps back of the clock', async () => {
  const { fs, gate, sent } = setup()
  vi.setSystemTime(10_000_000)
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  for (let step = 0; step < 3; step++) {
    await vi.advanceTimersByTimeAsync(3_000)
    vi.setSystemTime(Date.now() - 3_000)
    await gate.notice(['note.md'])
    expect(gate.refusal('note.md')?.code).toBe('rate_limited')
  }
  expect(sent).toEqual([])
  await vi.advanceTimersByTimeAsync(1_000)
  expect(sent).toEqual(['note.md'])
  gate.stop()
})
it('still releases an edit when the clock moves past its wait during sleep', async () => {
  const { fs, gate, sent } = setup()
  await fs.writeAtomic('note.md', new Uint8Array(100), Date.now())
  gate.synced('note.md')
  await gate.notice(['note.md'])
  // Timers and the monotonic clock may stand still while the device sleeps.
  vi.setSystemTime(Date.now() + 60_000)
  expect(gate.refusal('note.md')).toBeUndefined()
  await gate.notice(['note.md'])
  expect(sent).toEqual(['note.md'])
  gate.stop()
})
