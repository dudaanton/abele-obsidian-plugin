import { expect, it } from 'vitest'
import { killedWhileReceiving } from '../helpers/killedFileChanges'

const disks = { 'a computer': true }
const cases = Object.keys(disks).flatMap((disk) =>
  (['another edit', 'another edit and trading places'] as const).flatMap((then) =>
    [1, 2, 3, 4, 5, 6, 7, 8].map((from) => ({ disk: disk as keyof typeof disks, then, from }))
  )
)

// The version received before the kill is no edit of this device, though the server has moved on.
it.each(cases)(
  'sends nothing back from $disk killed anywhere in an edit that $then followed (part $from)',
  async ({ disk, then, from }) => {
    const desktop = disks[disk]
    expect(await killedWhileReceiving('an edit', { desktop, from, every: 8, then })).toEqual([])
  },
  90000
)
