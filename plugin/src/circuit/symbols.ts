import { fixedPins, isTextbookKind, type textbookPins, type Side } from './types'

export interface Point {
  x: number
  y: number
}

type Line = readonly [number, number, number, number]
type Circle = readonly [number, number, number]
type Mark = readonly [number, number, string]

export interface Anchor extends Point {
  name: string
  side: Side
}

interface Drawing {
  path?: { d: string; matrix: string }
  lines: Line[]
  circles: Circle[]
  marks: Mark[]
  arcs?: readonly (readonly [number, number, number, number, number, 0 | 1])[]
  arrow?: readonly [Point, Point, Point]
}

const rectangle: Line[] = [
  [-16, -8, 16, -8],
  [16, -8, 16, 8],
  [16, 8, -16, 8],
  [-16, 8, -16, -8],
]
const zigzag: Line[] = [
  [-18, 0, -15, -7],
  [-15, -7, -9, 7],
  [-9, 7, -3, -7],
  [-3, -7, 3, 7],
  [3, 7, 9, -7],
  [9, -7, 15, 7],
  [15, 7, 18, 0],
]
const diode: Line[] = [
  [-32, 0, -12, 0],
  [-12, -12, -12, 12],
  [-12, -12, 12, 0],
  [-12, 12, 12, 0],
  [12, 0, 32, 0],
]
const plates: Line[] = [
  [-32, 0, -4, 0],
  [-4, -12, -4, 12],
  [4, -12, 4, 12],
  [4, 0, 32, 0],
]

const passive: Partial<Record<keyof typeof fixedPins, Drawing>> = {
  R: { lines: [[-32, 0, -16, 0], ...rectangle, [16, 0, 32, 0]], circles: [], marks: [] },
  F: { lines: [...rectangle, [-32, 0, 32, 0]], circles: [], marks: [] },
  C: { lines: plates, circles: [], marks: [] },
  CP: { lines: plates, circles: [], marks: [[-16, -12, '+']] },
  BAT: {
    lines: [
      [-32, 0, -4, 0],
      [-4, -16, -4, 16],
      [4, -8, 4, 8],
      [4, 0, 32, 0],
    ],
    circles: [],
    marks: [
      [-16, -12, '+'],
      [16, -12, '−'],
    ],
  },
  X: {
    lines: [[-32, 0, -20, 0], [-20, -12, -20, 12], ...rectangle, [20, -12, 20, 12], [20, 0, 32, 0]],
    circles: [],
    marks: [],
  },
  SW: {
    lines: [
      [-32, 0, -12, 0],
      [-12, 0, 8, -12],
      [12, 0, 32, 0],
    ],
    circles: [
      [-12, 0, 2],
      [12, 0, 2],
    ],
    marks: [],
  },
  L: {
    lines: [
      [-32, 0, -24, 0],
      [24, 0, 32, 0],
    ],
    arcs: [-24, -12, 0, 12].map((x) => [x, 0, x + 12, 0, 6, 1]),
    circles: [],
    marks: [],
  },
  D: { lines: [...diode, [12, -12, 12, 12]], circles: [], marks: [] },
  Zener: {
    lines: [...diode, [12, -12, 12, 12], [12, -12, 16, -16], [12, 12, 8, 16]],
    circles: [],
    marks: [],
  },
  LED: {
    lines: [
      ...diode,
      [12, -12, 12, 12],
      [-8, -16, 0, -24],
      [0, -24, -4, -24],
      [0, -24, 0, -20],
      [4, -12, 12, -20],
      [12, -20, 8, -20],
      [12, -20, 12, -16],
    ],
    circles: [],
    marks: [],
  },
}

const left = (x: number, y: number) => ({ x, y, side: 'left' as const })
const right = (x: number, y: number) => ({ x, y, side: 'right' as const })
const top = (x: number, y: number) => ({ x, y, side: 'top' as const })
const bottom = (x: number, y: number) => ({ x, y, side: 'bottom' as const })

type Direction = 'LR' | 'RL' | 'TB' | 'BT'

function textbookSymbol(kind: keyof typeof textbookPins, direction: Direction) {
  const shape: Drawing = {
    lines: [
      [-32, 0, -16, 0],
      [16, 0, 32, 0],
    ],
    circles: [[0, 0, 16]],
    marks: [],
  }
  let terminals: Omit<Anchor, 'name'>[] = [left(-32, 0), right(32, 0)]
  let path: string | undefined
  switch (kind) {
    case 'current-source':
    case 'emf':
      if (kind === 'current-source') shape.circles.push([0, 0, 13])
      shape.lines.push([-13, 0, 13, 0], [13, 0, 8, -4], [13, 0, 8, 4])
      break
    case 'ac-source':
      path = 'M -10 0 C -6 -14 -2 -14 0 0 S 6 14 10 0'
      break
    case 'ammeter':
    case 'voltmeter':
      shape.marks.push([0, 4, kind === 'ammeter' ? 'A' : 'V'])
      break
    case 'lamp':
      shape.lines.push([-11, -11, 11, 11], [-11, 11, 11, -11])
      break
    case 'terminal':
      terminals = [left(-32, 0)]
      shape.lines = [[-32, 0, -4, 0]]
      shape.circles = [[0, 0, 4]]
      break
    case 'network':
      terminals = [right(64, -64), right(64, 64)]
      shape.circles = []
      shape.lines = [
        [32, -64, 64, -64],
        [26, 64, 64, 64],
      ]
      path =
        'M 32 -64 C 17 -77 2 -71 -12 -65 S -43 -65 -56 -45 C -65 -33 -65 -22 -56 -17 C -43 -8 -55 0 -62 12 C -74 31 -55 64 -33 70 C -14 77 13 74 26 64 C 42 46 41 22 47 4 C 56 -21 54 -48 32 -64 Z'
      break
    case 'transformer':
    case 'coupled-inductors':
      terminals = [left(-32, -32), left(-32, 32), right(32, -32), right(32, 32)]
      shape.circles = []
      shape.lines = [
        [-32, -32, -12, -32],
        [-32, 32, -12, 32],
        [12, -32, 32, -32],
        [12, 32, 32, 32],
      ]
      for (const y of [-32, -16, 0, 16]) {
        shape.arcs = [...(shape.arcs ?? []), [-12, y, -12, y + 16, 8, 1], [12, y, 12, y + 16, 8, 0]]
      }
      if (kind === 'transformer') shape.lines.push([-2, -32, -2, 32], [2, -32, 2, 32])
      else shape.circles.push([-17, -26, 1.5], [17, -26, 1.5])
      break
    case 'potentiometer':
      terminals.push(bottom(0, 32))
      shape.circles = []
      shape.lines.push(...rectangle, [0, 32, 0, 9], [0, 9, -4, 15], [0, 9, 4, 15])
      break
  }
  const axes = {
    LR: [1, 0, 0, 1],
    RL: [-1, 0, 0, 1],
    TB: [0, 1, kind === 'network' ? 1 : -1, 0],
    BT: [0, -1, kind === 'network' ? -1 : 1, 0],
  }
  const [a, b, c, d] = axes[direction]
  const point = (x: number, y: number): [number, number] => [a * x + c * y || 0, b * x + d * y || 0]
  const normals = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] } as const
  const sideFor = (side: Side): Side => {
    const [nx, ny] = normals[side]
    const [x, y] = point(nx, ny)
    return x < 0 ? 'left' : x > 0 ? 'right' : y < 0 ? 'top' : 'bottom'
  }
  return {
    anchors: terminals.map(({ x, y, side }, index) => {
      const [px, py] = point(x, y)
      return { x: px, y: py, side: sideFor(side), name: fixedPins[kind][index] }
    }),
    lines: shape.lines.map(([x, y, u, v]): Line => [...point(x, y), ...point(u, v)]),
    circles: shape.circles.map(([x, y, radius]): Circle => [...point(x, y), radius]),
    marks: shape.marks,
    arcs: shape.arcs?.map(
      ([x, y, u, v, radius, sweep]) =>
        [
          ...point(x, y),
          ...point(u, v),
          radius,
          a * d - b * c < 0 ? (sweep ? 0 : 1) : sweep,
        ] as const
    ),
    path:
      (path && {
        d: path,
        matrix: (kind === 'ac-source' ? [1, 0, 0, 1, 0, 0] : [a, b, c, d, 0, 0]).join(' '),
      }) ||
      undefined,
  }
}

function active(kind: keyof typeof fixedPins): Drawing & { terminals: Omit<Anchor, 'name'>[] } {
  if (kind === 'OP') {
    return {
      lines: [
        [-24, -24, -24, 24],
        [-24, -24, 24, 0],
        [-24, 24, 24, 0],
        [-40, -12, -24, -12],
        [-40, 12, -24, 12],
        [24, 0, 40, 0],
        [-8, -32, -8, -16],
        [-8, 16, -8, 32],
      ],
      circles: [],
      marks: [
        [-16, -9, '+'],
        [-16, 15, '−'],
      ],
      terminals: [left(-40, -12), left(-40, 12), right(40, 0), top(-8, -32), bottom(-8, 32)],
    }
  }
  const terminals = [left(-32, 0), top(16, -32), bottom(16, 32)]
  if (kind === 'NPN' || kind === 'PNP') {
    return {
      lines: [
        [-32, 0, -4, 0],
        [-4, -12, -4, 12],
        [-4, -4, 16, -20],
        [16, -20, 16, -32],
        [-4, 4, 16, 20],
        [16, 20, 16, 32],
      ],
      arrow:
        kind === 'NPN'
          ? [
              { x: 11, y: 16 },
              { x: -2, y: 12 },
              { x: 4, y: 4 },
            ]
          : [
              { x: 1, y: 8 },
              { x: 8, y: 20 },
              { x: 14, y: 12 },
            ],
      circles: [[0, 0, 24]],
      marks: [],
      terminals,
    }
  }
  return {
    lines: [
      [-32, 0, -8, 0],
      [-8, -12, -8, 12],
      [0, -12, 0, 12],
      [0, -12, 16, -12],
      [16, -12, 16, -32],
      [0, 12, 16, 12],
      [16, 12, 16, 32],
    ],
    circles: [],
    arrow:
      kind === 'NMOS'
        ? [
            { x: 4, y: 12 },
            { x: 11, y: 9 },
            { x: 11, y: 15 },
          ]
        : [
            { x: 12, y: 12 },
            { x: 5, y: 9 },
            { x: 5, y: 15 },
          ],
    marks: [[24, 4, kind === 'NMOS' ? 'N' : 'P']],
    terminals,
  }
}

export function fixedSymbol(
  kind: keyof typeof fixedPins,
  direction: Direction,
  flipVertical = false,
  resistorStyle?: 'iec' | 'ansi'
): Drawing & { anchors: Anchor[] } {
  if (isTextbookKind(kind)) return textbookSymbol(kind, direction)
  const shape =
    kind === 'R' && resistorStyle === 'ansi'
      ? { ...passive.R, lines: [[-32, 0, -18, 0], ...zigzag, [18, 0, 32, 0]] as Line[] }
      : passive[kind]
  if (!shape) {
    const { terminals, ...drawing } = active(kind)
    const anchors = fixedPins[kind].map((name, i) => ({ name, ...terminals[i] }))
    if (!flipVertical) return { ...drawing, anchors }
    return {
      anchors: anchors.map((pin) => ({
        ...pin,
        y: -pin.y,
        side: pin.side === 'top' ? 'bottom' : pin.side === 'bottom' ? 'top' : pin.side,
      })),
      lines: drawing.lines.map(([a, b, c, d]) => [a, -b, c, -d]),
      circles: drawing.circles.map(([x, y, radius]) => [x, -y, radius]),
      arrow: drawing.arrow && [
        { x: drawing.arrow[0].x, y: -drawing.arrow[0].y },
        { x: drawing.arrow[1].x, y: -drawing.arrow[1].y },
        { x: drawing.arrow[2].x, y: -drawing.arrow[2].y },
      ],
      marks: drawing.marks.map(([x, y, mark]) => [x, -y, mark]),
    }
  }
  const vertical = [top(0, -32), bottom(0, 32)]
  if (direction === 'RL') {
    return {
      anchors: [right(32, 0), left(-32, 0)].map((pin, i) => ({ name: fixedPins[kind][i], ...pin })),
      lines: shape.lines.map(([a, b, c, d]) => [-a, b, -c, d]),
      circles: shape.circles.map(([x, y, radius]) => [-x, y, radius]),
      arcs: shape.arcs?.map(([a, b, c, d, radius, sweep]) => [-a, b, -c, d, radius, sweep ? 0 : 1]),
      marks: shape.marks.map(([x, y, mark]) => [-x, y, mark]),
    }
  }
  const terminals =
    direction === 'LR'
      ? [left(-32, 0), right(32, 0)]
      : direction === 'BT'
        ? vertical.reverse()
        : vertical
  const anchors = fixedPins[kind].map((name, i) => ({ name, ...terminals[i] }))
  if (direction === 'LR') return { ...shape, anchors }
  const sign = direction === 'BT' ? -1 : 1
  return {
    anchors,
    lines: shape.lines.map(([x1, y1, x2, y2]) => [y1, sign * x1, y2, sign * x2]),
    circles: shape.circles.map(([x, y, radius]) => [y, sign * x, radius]),
    arcs: shape.arcs?.map(([a, b, c, d, radius, sweep]) => [
      b,
      sign * a,
      d,
      sign * c,
      radius,
      sign === 1 ? ((1 - sweep) as 0 | 1) : sweep,
    ]),
    marks: shape.marks.map(([x, y, mark]) => [y, sign * x, mark]),
  }
}

export function symbolOrigin(kind: string): number {
  return kind === 'network' ? 76 : 44
}

export function symbolLabelOffset(symbol: Drawing & { anchors: Anchor[] }, origin = 44): number {
  const edges = symbol.lines.flatMap(([x1, y1, x2, y2]) => [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ])
  const body = edges.filter(({ x, y }) => !symbol.anchors.some((pin) => pin.x === x && pin.y === y))
  return (
    origin +
    8 +
    Math.max(
      0,
      symbol.path ? (origin === 76 ? 64 : 36) : 0,
      ...body.map(({ x }) => x),
      ...symbol.circles.map(([x, , radius]) => x + radius),
      ...(symbol.arcs ?? []).map(([a, , c, , radius]) => Math.max(a, c) + (a === c ? radius : 0))
    )
  )
}
