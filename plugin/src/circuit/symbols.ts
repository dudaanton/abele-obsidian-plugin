import { fixedPins, type Side } from './types'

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
  lines: Line[]
  circles: Circle[]
  marks: Mark[]
}

const rectangle: Line[] = [
  [-16, -8, 16, -8],
  [16, -8, 16, 8],
  [16, 8, -16, 8],
  [-16, 8, -16, -8],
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
      ...[-24, -12, 0, 12].flatMap((x): Line[] => [
        [x, 0, x + 4, -8],
        [x + 4, -8, x + 8, -8],
        [x + 8, -8, x + 12, 0],
      ]),
      [24, 0, 32, 0],
    ],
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
    const arrow: Line[] =
      kind === 'NPN'
        ? [
            [11, 16, 11, 8],
            [11, 16, 3, 16],
          ]
        : [
            [1, 8, 1, 16],
            [1, 8, 9, 8],
          ]
    return {
      lines: [
        [-32, 0, -4, 0],
        [-4, -12, -4, 12],
        [-4, -4, 16, -20],
        [16, -20, 16, -32],
        [-4, 4, 16, 20],
        [16, 20, 16, 32],
        ...arrow,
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
    marks: [[24, 4, kind === 'NMOS' ? 'N' : 'P']],
    terminals,
  }
}

export function fixedSymbol(
  kind: keyof typeof fixedPins,
  direction: 'LR' | 'TB' | 'BT',
  flipVertical = false
): Drawing & { anchors: Anchor[] } {
  const shape = passive[kind]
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
      marks: drawing.marks.map(([x, y, mark]) => [x, -y, mark]),
    }
  }
  const vertical = [top(0, -32), bottom(0, 32)]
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
    marks: shape.marks.map(([x, y, mark]) => [y, sign * x, mark]),
  }
}

export function symbolLabelOffset(symbol: Drawing & { anchors: Anchor[] }): number {
  const edges = symbol.lines.flatMap(([x1, y1, x2, y2]) => [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ])
  const body = edges.filter(({ x, y }) => !symbol.anchors.some((pin) => pin.x === x && pin.y === y))
  return (
    52 +
    Math.max(0, ...body.map(({ x }) => x), ...symbol.circles.map(([x, , radius]) => x + radius))
  )
}
