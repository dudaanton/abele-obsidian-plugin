import { expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

it.each(['an edit', 'a new file', 'a move'] as const)(
  'starts again by itself on a computer after being killed anywhere in %s',
  async (change) => expect(await killedWhileReceiving(change, { desktop: true })).toEqual([]),
  60000
)
