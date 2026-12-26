import { expect, it } from 'vitest'
import { diagramBreaks } from '@/mermaid/printDiagram'

it('splits a long diagram between nodes instead of intersecting a node at the page limit', () => {
  const nodes: [number, number][] = Array.from({ length: 50 }, (_, index) => [
    index * 75 + 20,
    index * 75 + 65,
  ])
  const cuts = diagramBreaks(0, 3750, nodes)
  expect(cuts.length).toBeGreaterThan(2)
  expect(cuts.at(-1)).toBe(3750)
  for (const [index, cut] of cuts.slice(1).entries()) {
    expect(cut - cuts[index]).toBeLessThanOrEqual(800)
    expect(nodes.some(([top, bottom]) => cut > top && cut < bottom)).toBe(false)
  }
})

it('keeps overlapping irregular node and label bounds on an oversized slice', () => {
  expect(
    diagramBreaks(0, 1700, [
      [0, 790],
      [700, 950],
      [940, 1010],
      [1200, 1450],
    ])
  ).toEqual([0, 1010, 1700])
})
