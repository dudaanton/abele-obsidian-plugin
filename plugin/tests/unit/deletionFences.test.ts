import { describe, expect, it } from 'vitest'
import {
  DeletionFences,
  FENCES_RELEASED,
  LOCAL_ONLY,
  LOCAL_ONLY_PENDING,
} from '@/sync/deletionFences'
import { TokenConnectionRegistry } from '@/sync/tokenConnectionRegistry'

function sample() {
  const slots = new Map<string, Map<string, unknown>>([
    ['one', new Map()],
    ['two', new Map()],
  ])
  let left = Infinity
  const registry = {
    records: () =>
      [...slots.keys()].map((id) => ({ id, state: Object.fromEntries(slots.get(id)!) })),
    updateConnectionStates: (updates: ReadonlyMap<string, Record<string, unknown>>) => {
      if (left-- <= 0) throw new Error('The app is gone')
      for (const [id, state] of updates)
        for (const [key, value] of Object.entries(state))
          slots.get(id)!.set(key, structuredClone(value))
    },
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

  it.each(['settle', 'withdraw'] as const)('releases and rewinds atomically during %s', (end) => {
    for (let writes = 0; writes <= 4; writes++) {
      const values = new Map<string, unknown>()
      let left = Infinity
      const local = {
        loadLocalStorage: (key: string) => structuredClone(values.get(key) ?? null),
        saveLocalStorage: (key: string, value: unknown) => {
          if (left-- <= 0) throw new Error('The app is gone')
          values.set(key, structuredClone(value))
        },
      }
      const registry = TokenConnectionRegistry.open(local)
      const owner = registry.add(true)
      const peer = registry.add()
      const fences = new DeletionFences(registry)
      fences.put(owner, 'first', { 'sample.md': 'sample' })
      registry.storage(peer).saveLocalStorage(FENCES_RELEASED, 7)
      left = writes
      try {
        if (end === 'settle')
          fences.settle(owner, [{ file_id: 'sample', path: 'sample.md' }], never)
        else fences.withdraw('first')
      } catch (error) {
        expect(error).toEqual(new Error('The app is gone'))
      }
      left = Infinity
      const restarted = TokenConnectionRegistry.open(local)
      const own = restarted.storage(owner)
      const released = own.loadLocalStorage(LOCAL_ONLY_PENDING) === null
      expect(own.loadLocalStorage(FENCES_RELEASED)).toBe(released ? 1 : null)
      expect(restarted.storage(peer).loadLocalStorage(FENCES_RELEASED)).toBe(released ? 8 : 7)
    }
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
