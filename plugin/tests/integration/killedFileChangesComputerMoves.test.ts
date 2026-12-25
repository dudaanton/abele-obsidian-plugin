import { describe, expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

// Every step is killed once: each case takes every sixth one, so that a slow machine finishes it in time.
describe.each(['a deletion', 'a move with an edit'] as const)('%s', (change) => {
  it.each([1, 2, 3, 4, 5, 6])(
    'starts again by itself on a computer after being killed anywhere in it (steps from %i, every 6)',
    async (from) =>
      expect(await killedWhileReceiving(change, { desktop: true, from, every: 6 })).toEqual([]),
    180000
  )
})
