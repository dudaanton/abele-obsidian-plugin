export const textbookPins = {
  emf: ['a', 'b'],
  'current-source': ['a', 'b'],
  'ac-source': ['a', 'b'],
  network: ['a', 'b'],
  ammeter: ['a', 'b'],
  voltmeter: ['a', 'b'],
  lamp: ['a', 'b'],
  terminal: ['a'],
  transformer: ['p1', 'p2', 's1', 's2'],
  'coupled-inductors': ['p1', 'p2', 's1', 's2'],
  potentiometer: ['a', 'b', 'w'],
} as const

export function isTextbookKind(kind: string): kind is keyof typeof textbookPins {
  return Object.hasOwn(textbookPins, kind)
}

export const fixedPins = {
  ...textbookPins,
  R: ['1', '2'],
  C: ['1', '2'],
  CP: ['+', '-'],
  L: ['1', '2'],
  D: ['A', 'K'],
  LED: ['A', 'K'],
  Zener: ['A', 'K'],
  NPN: ['B', 'C', 'E'],
  PNP: ['B', 'C', 'E'],
  NMOS: ['G', 'D', 'S'],
  PMOS: ['G', 'D', 'S'],
  SW: ['1', '2'],
  X: ['1', '2'],
  BAT: ['+', '-'],
  OP: ['+', '-', 'OUT', 'V+', 'V-'],
  F: ['1', '2'],
} as const

export type Kind = keyof typeof fixedPins | 'block' | 'connector'
export type Side = 'left' | 'right' | 'top' | 'bottom'
export type Role = 'signal' | 'power' | 'ground'
export type Style = 'auto' | 'wire' | 'label'

export interface Span {
  written?: string
  line: number
  column: number
  endColumn: number
}

export interface Diagnostic extends Span {
  severity: 'error' | 'warning'
  code: string
  message: string
}

export interface GridPoint {
  x: number
  y: number
}

export const textbookGrid = 32
export const orientations = { right: 'LR', left: 'RL', down: 'TB', up: 'BT' } as const
export type Orientation = keyof typeof orientations

export interface Component {
  ref: string
  kind: Kind
  value: string
  span: Span
  pins: number[]
  link?: string
  place?: GridPoint & { facing: Orientation }
  panel?: string
}

export interface Pin {
  component: number
  name: string
  side?: Side
  order?: number
  number?: string
  net?: number
  nc: boolean
  span: Span
}

export interface Net {
  via?: GridPoint[]
  tap?: { pin: number; via: GridPoint[] }
  name: string
  role: Role
  style: Style
  pins: number[]
  span: Span
}

export interface Circuit {
  panels?: { name: string; separator?: string; span: Span }[]
  arrows?: {
    kind: 'current' | 'voltage'
    target: string
    side?: 'above' | 'below' | 'left' | 'right'
    curved: boolean
    reverse: boolean
    label: string
    span: Span
  }[]
  resistorStyle?: 'iec' | 'ansi'
  title?: string
  direction: 'LR' | 'TB'
  components: Component[]
  pins: Pin[]
  nets: Net[]
}
