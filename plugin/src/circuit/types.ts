export const fixedPins = {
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

export interface Component {
  ref: string
  kind: Kind
  value: string
  span: Span
  pins: number[]
  link?: string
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
  name: string
  role: Role
  style: Style
  pins: number[]
  span: Span
}

export interface Circuit {
  title?: string
  direction: 'LR' | 'TB'
  components: Component[]
  pins: Pin[]
  nets: Net[]
}
