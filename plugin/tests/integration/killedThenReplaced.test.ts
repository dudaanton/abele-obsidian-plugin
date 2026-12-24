import { expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

it.each([
  ['a computer', true, 1],
  ['a computer', true, 2],
  ['a phone', false, 1],
  ['a phone', false, 2],
] as const)(
  'starts again on %s after being killed anywhere in a move whose old place another file took (half %#)',
  async (_, desktop, from) => {
    const then = 'another file taking its old place' as const
    expect(await killedWhileReceiving('a move', { desktop, from, every: 2, then })).toEqual([])
  },
  60000
)
