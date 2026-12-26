import { createChartDocsTool } from '@/ai/tools/ChartDocsTool'
import { createCheckDiagramTool } from '@/ai/tools/CheckDiagramTool'
import { buildScene } from '@/scene3d/geometry'
import { parseScene } from '@/scene3d/parse'
import { expect, it } from 'vitest'
import { circularLoopField } from '@/scene3d/fields'

it('matches a circular loop’s analytical axial field and reverses with current', () => {
  const radius = 0.4
  const distance = 0.2
  const current = 2
  const expected =
    (2 * Math.PI * 1e-7 * current * radius ** 2) / (radius ** 2 + distance ** 2) ** 1.5
  const point: [number, number, number] = [0, 0, distance]
  const field = circularLoopField(radius, current, point)
  expect(field?.[0]).toBeCloseTo(0, 12)
  expect(field?.[1]).toBeCloseTo(0, 12)
  expect(field?.[2]).toBeCloseTo(expected, 12)
  expect(circularLoopField(radius, -current, point)?.[2]).toBeCloseTo(-expected, 12)
  expect(circularLoopField(radius, current, [radius, 0, 0])).toBeUndefined()
})

it('builds every documented scene with finite, bounded geometry', async () => {
  const docs = (await createChartDocsTool().execute('sample', {})).content[0].text
  const standardScenes = docs.split('## Lecture drawings')[0]
  const examples = [...standardScenes.matchAll(/```abele-3d\n([\s\S]*?)\n```/g)]
  expect(examples).toHaveLength(4)
  for (const [, source] of examples) {
    const { lines, triangles } = buildScene(parseScene(source))
    expect(lines.length + triangles.length).toBeGreaterThan(0)
    expect(lines.length + triangles.length).toBeLessThanOrEqual(300000)
    expect(lines.every(Number.isFinite) && triangles.every(Number.isFinite)).toBe(true)
  }
}, 30_000)

it('diagnoses missing objects with an example reference', async () => {
  const result = await createCheckDiagramTool().execute('sample', {
    format: 'abele-3d',
    source: 'axes: {}',
  })
  expect(JSON.parse(result.content[0].text)).toEqual({
    ok: false,
    error: expect.stringMatching(/objects/),
    help: expect.stringMatching(/chart_docs/),
  })
})

it('returns the coil example by topic', async () => {
  const docs = (await createChartDocsTool().execute('sample', { topic: 'coil' })).content[0].text
  expect(docs).toMatch(/^```abele-3d\ntitle: Field of a solenoid/)
  expect(docs).not.toContain('Wave surface')
})
