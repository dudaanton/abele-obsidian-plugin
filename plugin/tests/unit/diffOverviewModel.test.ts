import { expect, it } from 'vitest'
import { overviewChanges, overviewLine, overviewMarkPosition } from '@/components/diffOverviewModel'

it('maps added, removed and replaced chunks to working-file line ranges', () => {
  expect(overviewChanges('first\nold\nlast', 'first\nnew\nlast')).toEqual([
    { from: 2, to: 2, kind: 'changed' },
  ])
  expect(overviewChanges('first\nlast', 'first\nadded\nlast')[0]).toEqual({
    from: 2,
    to: 2,
    kind: 'added',
  })
  expect(overviewChanges('first\nremoved\nlast', 'first\nlast')[0]).toEqual({
    from: 2,
    to: 2,
    kind: 'removed',
    oldFrom: 2,
  })
  expect(overviewChanges('same', 'same')).toEqual([])
})

it('positions a change from visible row geometry when unchanged lines unfold', () => {
  const change = { from: 20, to: 20, kind: 'changed' as const }
  const folded = [{ kind: 'added' as const, lineB: 20, top: 60, bottom: 80 }]
  const expanded = [{ kind: 'added' as const, lineB: 20, top: 380, bottom: 400 }]
  expect(overviewMarkPosition(change, folded, 120)).toEqual({ top: 0.5, height: 1 / 6 })
  expect(overviewMarkPosition(change, expanded, 600)).toEqual({ top: 380 / 600, height: 1 / 30 })
})

it('clamps navigation from click and drag to real working lines', () => {
  expect(overviewLine(-1, 200)).toBe(1)
  expect(overviewLine(0.5, 200)).toBe(101)
  expect(overviewLine(1.5, 200)).toBe(200)
  expect(overviewLine(0.5, 1)).toBe(1)
})
