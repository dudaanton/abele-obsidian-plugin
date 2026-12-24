import { expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

it.each([
  ['a deletion', 1, 2],
  ['a deletion', 2, 2],
  ['a move with an edit', 1, 1],
] as const)(
  'starts again by itself on a computer after being killed anywhere in %s (steps from %i, every %i)',
  async (change, from, every) =>
    expect(await killedWhileReceiving(change, { desktop: true, from, every })).toEqual([]),
  60000
)
