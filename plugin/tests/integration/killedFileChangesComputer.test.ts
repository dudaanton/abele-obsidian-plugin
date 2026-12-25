import { describe, expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

// Every step is killed once: each case takes every third one, so that a slow machine finishes it in time.
describe.each(['an edit', 'a new file', 'a move'] as const)('%s', (change) => {
  it.each([1, 2, 3])(
    'starts again by itself on a computer after being killed anywhere in it (steps from %i, every 3)',
    async (from) =>
      expect(await killedWhileReceiving(change, { desktop: true, from, every: 3 })).toEqual([]),
    60000
  )
})
