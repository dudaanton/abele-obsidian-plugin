import { expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

it.each(['a deletion', 'a move with an edit'] as const)(
  'starts again by itself on a phone after being killed anywhere in %s',
  async (change) => expect(await killedWhileReceiving(change, { desktop: false })).toEqual([]),
  60000
)
