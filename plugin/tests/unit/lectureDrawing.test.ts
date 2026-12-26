import { createChartDocsTool } from '@/ai/tools/ChartDocsTool'
import { createCheckDiagramTool } from '@/ai/tools/CheckDiagramTool'
import { buildScene } from '@/scene3d/geometry'
import { isDrawingScene, parseSceneBlock } from '@/scene3d/parse'
import { expect, it } from 'vitest'
import {
  buildDrawing,
  drawingArrowHead,
  fitDrawingLabels,
  placeDrawingLabels,
  projectDrawing,
  type ProjectedDrawing,
} from '@/scene3d/drawing'

it('resolves named points and keeps verticals vertical', () => {
  const scene = buildDrawing({
    look: 'drawing',
    params: { h: 2 },
    points: { O: [0, 0, 0], P: [0, 0, 'h'] },
    objects: [{ type: 'wire', points: ['O', 'P'] }],
  })
  const drawing = projectDrawing(scene, 390, 320, scene.view)
  expect(drawing.paths[0].points[0][0]).toBeCloseTo(drawing.paths[0].points[1][0])
  expect(drawing.paths[0].points[0][1] - drawing.paths[0].points[1][1]).toBeGreaterThan(0)
})

it('keeps an angle label in its projected sector even when its preferred side is outside', () => {
  const scene = buildDrawing({
    look: 'drawing',
    view: { azimuth: 0, elevation: 25 },
    objects: [
      {
        type: 'wire',
        points: [
          [0, 0, 0],
          [0, 0, 3],
        ],
      },
      {
        type: 'angle',
        points: [
          [0, 0, 3],
          [0, 0, 0],
          [1, 0, 3],
        ],
        radius: 1,
        label: 'θ',
        side: 'left',
      },
    ],
  })
  const picture = projectDrawing(scene, 250, 220, scene.view)
  const [box] = placeDrawingLabels(picture, [{ width: 14, height: 16 }], 250, 220)
  expect(box.x + box.width / 2).toBeGreaterThan(picture.paths[0].points[0][0])
  const [x, y] = picture.labels[0].at
  expect(Math.hypot(box.x + 7 - x, box.y + 8 - y)).toBeLessThanOrEqual(16)
})

it('computes arrow projections and angle radius in world coordinates', () => {
  const scene = buildDrawing({
    look: 'drawing',
    points: { O: [0, 0, 0], X: [3, 0, 0], Z: [0, 0, 4], A: [3, 0, 4] },
    objects: [
      {
        type: 'arrow',
        from: 'O',
        along: ['O', 'A'],
        length: 5,
        projections: [
          [1, 0, 0],
          [0, 0, 1],
        ],
      },
      { type: 'angle', points: ['X', 'O', 'Z'], radius: 2 },
      { type: 'right-angle', points: ['X', 'O', 'Z'], radius: 0.25 },
    ],
  })
  expect(scene.paths[1].points[1][0]).toBeCloseTo(3)
  expect(scene.paths[3].points[1][2]).toBeCloseTo(4)
  expect(scene.paths[5].points.map((point) => Math.hypot(...point))).toEqual(
    Array.from({ length: 25 }, () => expect.closeTo(2))
  )
  expect(scene.paths[6].points[1]).toEqual([0.25, 0, 0.25])
})

it('offers actionable validation for unknown points, zero directions and straight angles', async () => {
  const tool = createCheckDiagramTool()
  for (const [object, message] of [
    ['{ type: point, at: Missing }', /Unknown point .*Define it under points/],
    ['{ type: arrow, from: [0, 0, 0], direction: [0, 0, 0] }', /nonzero arrow direction/],
    ['{ type: angle, points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]] }', /off that line/],
  ] as const) {
    const result = await tool.execute('sample', {
      format: 'abele-3d',
      source: `look: drawing\nobjects: [${object}]`,
    })
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      ok: false,
      error: expect.stringMatching(message),
    })
  }
})

it('separates labels at the same anchor and clears the stroke between them', () => {
  const scene = buildDrawing({
    look: 'drawing',
    objects: [
      {
        type: 'wire',
        points: [
          [-1, 0, 0],
          [1, 0, 0],
        ],
        label: 'first',
      },
      { type: 'point', at: [0, 0, 0], label: 'second' },
    ],
  })
  const picture = projectDrawing(scene, 390, 320, { azimuth: 0, elevation: 0, zoom: 1 })
  const sizes = [
    { width: 40, height: 15 },
    { width: 40, height: 15 },
  ]
  const boxes = placeDrawingLabels(picture, sizes, 390, 320)
  expect(boxes[0].y + 15).toBeLessThan(160)
  expect(boxes[1].y).toBeGreaterThan(160)
})

it('slides a wire label along its own segment to clear an adjacent stroke', () => {
  const picture: ProjectedDrawing = {
    height: 200,
    paths: [
      {
        points: [
          [100, 65],
          [100, 135],
        ],
      },
      {
        points: [
          [70, 99],
          [98, 99],
        ],
      },
    ],
    dots: [],
    labels: [
      {
        label: 'b',
        at: [100, 100],
        side: 'left',
        along: [
          [100, 65],
          [100, 135],
        ],
      },
    ],
  }
  const [box] = placeDrawingLabels(picture, [{ width: 14, height: 14 }], 200, 200)
  expect(box.x + box.width).toBe(95)
  expect(Math.abs(box.y + box.height / 2 - 100)).toBe(12)
})

it('shares named coordinates with the ordinary renderer', () => {
  const scene = buildScene({
    points: { O: [0, 0, 0], P: [1, 0, 0] },
    objects: [{ type: 'wire', points: ['O', 'P'] }],
  })
  expect([...scene.lines]).toEqual([0, 0, 0, 1, 0, 0])
})

it('parses all three lecture examples from the reference at phone and desktop widths', async () => {
  const docs = (await createChartDocsTool().execute('sample', {})).content[0].text.split(
    '## Lecture drawings'
  )[1]
  const examples = [...docs.matchAll(/```abele-3d\n([\s\S]*?)\n```/g)]
  expect(examples).toHaveLength(3)
  for (const [, source] of examples) {
    const spec = parseSceneBlock(source)
    if (!isDrawingScene(spec)) throw new Error('Expected a lecture drawing.')
    const scene = buildDrawing(spec)
    expect(scene.notes.length).toBeGreaterThan(0)
    for (const width of [390, 1050]) {
      const projected = projectDrawing(scene, width, 320, scene.view)
      expect(projected.paths.length).toBeGreaterThan(0)
      for (const { points } of projected.paths) {
        expect(points.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= 320)).toBe(true)
      }
    }
  }
})

it('shows transverse field contributions on the current-loop axis', async () => {
  const docs = (await createChartDocsTool().execute('sample', { topic: 'lecture' })).content[0].text
  const source = docs.match(/```abele-3d\n([\s\S]*?)\n```/)?.[1] ?? ''
  const spec = parseSceneBlock(source)
  if (!isDrawingScene(spec)) throw new Error('Expected a lecture drawing.')
  expect(spec.title).toBe('Magnetic field on the axis of a current loop')
  expect(spec.objects.filter(({ type }) => type === 'angle')).toEqual([
    expect.objectContaining({ points: ['BP', 'M', 'Z'], label: '$\\theta$' }),
  ])
  for (const width of [222, 342, 423]) {
    const drawing = buildDrawing(spec)
    const picture = projectDrawing(
      drawing,
      width,
      undefined,
      drawing.view,
      width === 423 ? 365 : undefined
    )
    const { boxes } = fitDrawingLabels(
      picture,
      picture.labels.map(({ label }) => ({ width: label.includes('vec') ? 34 : 12, height: 16 })),
      width,
      picture.height,
      width !== 423
    )
    expect(boxes).toHaveLength(picture.labels.length)
    for (const [i, box] of boxes.entries()) {
      const {
        at: [x, y],
        label,
      } = picture.labels[i]
      const distance = Math.hypot(
        Math.max(0, box.x - x, x - box.x - box.width),
        Math.max(0, box.y - y, y - box.y - box.height)
      )
      expect(distance, `${width}: ${label}`).toBeLessThanOrEqual(box.height * 1.5)
      for (const other of boxes.slice(0, i)) {
        expect(
          box.x >= other.x + other.width ||
            other.x >= box.x + box.width ||
            box.y >= other.y + other.height ||
            other.y >= box.y + box.height,
          `${width}: ${label}`
        ).toBe(true)
      }
    }
    const theta = picture.labels.findIndex(({ sector }) => sector)
    const [x, y] = picture.labels[theta].at
    const box = boxes[theta]
    expect(
      Math.hypot(box.x + box.width / 2 - x, box.y + box.height / 2 - y),
      String(width)
    ).toBeLessThanOrEqual(box.height * 1.25 + 0.01)
    const covered = new Set<string>()
    for (const path of picture.paths) {
      const head = path.arrow && drawingArrowHead(path.points)
      const points = path.closed ? [...path.points, path.points[0]] : path.points
      const segments = points.slice(1).map((end, i) => [points[i], end])
      if (head) segments.push([head[0], head[1]], [head[1], head[2]])
      for (const [[ax, ay], [bx, by]] of segments) {
        for (let i = 0; i <= 16; i++) {
          const px = ax + ((bx - ax) * i) / 16
          const py = ay + ((by - ay) * i) / 16
          for (const [j, box] of boxes.entries())
            if (px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height)
              covered.add(picture.labels[j].label)
        }
      }
    }
    expect([...covered], String(width)).toEqual([])
  }
  const arrows = buildDrawing(spec).paths.filter(({ arrow, line }) => arrow && line !== 'dashed')
  expect(arrows).toHaveLength(4)
  for (const [
    index,
    {
      points: [element, tip],
    },
  ] of arrows.slice(0, 2).entries()) {
    const [point, fieldTip] = arrows[index + 2].points
    const displacement = point.map((coordinate, axis) => coordinate - element[axis])
    const tangent = tip.map((coordinate, axis) => coordinate - element[axis])
    const field = fieldTip.map((coordinate, axis) => coordinate - point[axis])
    const dot = (vector: number[]) =>
      vector.reduce((sum, value, axis) => sum + value * field[axis], 0)
    expect(dot(displacement)).toBeCloseTo(0)
    expect(dot(tangent)).toBeCloseTo(0)
    const cross = tangent.map(
      (_, axis) =>
        tangent[(axis + 1) % 3] * displacement[(axis + 2) % 3] -
        tangent[(axis + 2) % 3] * displacement[(axis + 1) % 3]
    )
    expect(dot(cross) / (Math.hypot(...cross) * Math.hypot(...field))).toBeCloseTo(1)
  }
})
