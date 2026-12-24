import { describe, expect, it } from 'vitest'
import {
  DeletionFences,
  FENCES_RELEASED,
  LOCAL_ONLY,
  LOCAL_ONLY_PENDING,
} from '@/sync/deletionFences'
import type { TokenConnectionRegistry } from '@/sync/tokenConnectionRegistry'

function sample() {
  const slots = new Map<string, Map<string, unknown>>([
    ['one', new Map()],
    ['two', new Map()],
  ])
  let left = Infinity
  const registry = {
    records: () => [...slots.keys()].map((id) => ({ id })),
    storage: (id: string) => ({
      loadLocalStorage: (key: string) => slots.get(id)!.get(key) ?? null,
      saveLocalStorage: (key: string, value: unknown) => {
        if (left-- <= 0) throw new Error('The app is gone')
        slots.get(id)!.set(key, structuredClone(value))
      },
    }),
  } as unknown as TokenConnectionRegistry
  const read = (id: string, slot: string) => slots.get(id)!.get(slot) ?? null
  return {
    fences: new DeletionFences(registry),
    read,
    write: (id: string, slot: string, value: unknown) => slots.get(id)!.set(slot, value),
    /** Only this many more saves succeed. */
    saves: (count: number) => (left = count),
  }
}
const never = () => false

describe('copies fenced for a deletion', () => {
  it('sync again when nothing was deleted, except those kept here before', () => {
    const { fences, read, write } = sample()
    write('one', LOCAL_ONLY, ['kept.md'])
    write('one', LOCAL_ONLY_PENDING, ['earlier.md'])
    fences.put('one', 'first', { 'earlier.md': 'a', 'new.md': 'b' })
    expect(read('one', LOCAL_ONLY_PENDING)).toEqual(['earlier.md', 'new.md'])
    fences.withdraw('first')
    expect(read('one', LOCAL_ONLY_PENDING)).toEqual(['earlier.md'])
    expect(read('one', LOCAL_ONLY)).toEqual(['kept.md'])
    expect(read('one', FENCES_RELEASED)).toBe(1)
    // Another connection that reaches the same copies passed over news about them as well.
    expect(read('two', FENCES_RELEASED)).toBe(1)
    expect(fences.keys()).toEqual([])
  })

  it('stay while another deletion relies on them, and go with that one', () => {
    const { fences, read } = sample()
    fences.put('one', 'first', { 'a.md': 'a' })
    fences.put('one', 'second', { 'a.md': 'a' })
    fences.withdraw('first')
    expect(read('one', LOCAL_ONLY_PENDING)).toEqual(['a.md'])
    fences.withdraw('second')
    expect(read('one', LOCAL_ONLY_PENDING)).toBeNull()
  })

  it('are kept alone here only when the server lost the file, under any name', () => {
    const { fences, read } = sample()
    fences.put('one', 'first', { 'gone.md': 'a', 'moved.md': 'b', 'same.md': 'c' })
    fences.settle(
      'one',
      [
        { file_id: 'b', path: 'elsewhere.md' },
        { file_id: 'c', path: 'same.md' },
      ],
      never
    )
    expect(read('one', LOCAL_ONLY)).toEqual(['gone.md'])
    expect(read('one', LOCAL_ONLY_PENDING)).toBeNull()
  })

  it('say that a request was sent before it is', () => {
    const { fences } = sample()
    fences.put('one', 'first', { 'a.md': 'a' })
    fences.put('two', 'first', { 'a.md': 'a' })
    expect(fences.unsent()).toEqual(['first'])
    fences.sending('first')
    expect(fences.unsent()).toEqual([])
  })

  it('can be given back in any number of attempts', () => {
    for (let saves = 0; ; saves++) {
      const { fences, read, saves: limit } = sample()
      fences.put('one', 'first', { 'a.md': 'a' })
      fences.put('two', 'first', { 'a.md': 'a' })
      fences.sending('first')
      limit(saves)
      let done = true
      try {
        fences.withdraw('first')
      } catch {
        done = false
      }
      limit(Infinity)
      // The first save says that nothing happened, and from then on the next start knows it.
      if (saves > 0 && !done) expect(fences.unsent()).toEqual(['first'])
      for (const key of fences.unsent()) fences.withdraw(key)
      if (saves > 0)
        for (const id of ['one', 'two']) expect(read(id, LOCAL_ONLY_PENDING)).toBeNull()
      if (done) break
    }
  })
})
