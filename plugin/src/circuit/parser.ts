import { sourceByteLimit } from './workBudget'
import { resolve } from './resolve'
import { circuitLines, isCircuitSource } from './detect'
import {
  fixedPins,
  orientations,
  type GridPoint,
  type Circuit,
  type Diagnostic,
  type Kind,
  type Role,
  type Side,
  type Span,
  type Style,
} from './types'

interface Token extends Span {
  value: string
  quoted: boolean
}

export interface Endpoint extends Span {
  ref: string
  refWritten?: string
  name: string
}

export type Statement =
  | {
      kind: 'net'
      name: string
      role: Role
      style: Style
      endpoints: Endpoint[]
      span: Span
      via?: GridPoint[]
    }
  | { kind: 'nc'; endpoints: Endpoint[] }
  | { kind: 'pin'; endpoint: Endpoint; side?: Side; order?: number; number?: string }
  | { kind: 'link'; ref: Token; destination: Token }

const reference = /^[A-Za-z][A-Za-z0-9_-]*$/
const sides = ['left', 'right', 'top', 'bottom'] as const
const roles = ['signal', 'power', 'ground'] as const
const styles = ['auto', 'wire', 'label'] as const
const start = { line: 1, column: 1, endColumn: 1 }

function roleFor(name: string): Role {
  if (/^(0|GND|AGND|DGND|PGND|VSS)$/i.test(name)) return 'ground'
  if (/^(VCC|VDD|VBAT|AVDD|DVDD|\d+V\d*|[+-]\d+V\d*|[+-]?\d+\.\d+V)$/i.test(name)) return 'power'
  return 'signal'
}

class CircuitSyntaxError extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.message)
  }
}

function problem(span: Span, code: string, message: string): never {
  throw new CircuitSyntaxError({
    line: span.line,
    column: span.column,
    endColumn: span.endColumn,
    code,
    message,
    severity: 'error',
  })
}

function normalizeText(text: string): string {
  if (/^[!-~]+$/.test(text)) return text
  return text
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, '�')
    .normalize('NFC')
}

function commentStart(source: string): number {
  let quoted = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted && char === '\\') i++
    else if (char === '"') quoted = !quoted
    else if (
      !quoted &&
      (char === '#' || source.startsWith('%%', i)) &&
      (i === 0 || /\s/.test(source[i - 1]))
    )
      return i
  }
  return -1
}

function tokenize(source: string, line: number): { tokens: Token[]; end: number } {
  const tokens: Token[] = []
  const textStart =
    /^[ \t]*(?:[A-Za-z][A-Za-z0-9_-]*[ \t]*:|title[ \t]+)/i.exec(source)?.[0].length ?? Infinity
  let i = 0
  while (i < source.length) {
    if (/\s/.test(source[i])) {
      i++
      continue
    }
    const offset = i
    const separated = i === 0 || /\s/.test(source[i - 1])
    const punctuation = source[i] === ':' || (source[i] === '.' && i < textStart)
    const previous = tokens.at(-1)
    if (
      !separated &&
      !punctuation &&
      previous &&
      (previous.quoted || !['.', ':'].includes(previous.value))
    ) {
      problem(
        { line, column: i + 1, endColumn: i + 2 },
        'spacing',
        'Separate adjacent words with whitespace.'
      )
    }
    const quoted = source[i] === '"'
    let value = ''
    if (quoted) {
      i++
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\\') {
          i++
          if (source[i] !== '"' && source[i] !== '\\') {
            problem(
              { line, column: i, endColumn: i + 2 },
              'escape',
              'Escape only quotes and backslashes.'
            )
          }
        }
        value += source[i++]
      }
      if (i === source.length) {
        problem(
          { line, column: offset + 1, endColumn: i + 1 },
          'quote',
          'Close the quoted text with a double quote.'
        )
      }
      i++
    } else if (punctuation) {
      value = source[i++]
    } else {
      while (
        i < source.length &&
        !/[\s:"#]/.test(source[i]) &&
        (source[i] !== '.' || i >= textStart)
      ) {
        value += source[i++]
      }
      if (!value)
        problem(
          { line, column: i + 1, endColumn: i + 2 },
          'character',
          'Quote this character or put whitespace before a comment.'
        )
    }
    const visible = normalizeText(value)
    const token = {
      line,
      column: offset + 1,
      endColumn: i + 1,
      value: visible,
      quoted,
      ...(visible !== value ? { written: value } : {}),
    }
    if (!visible || Array.from(visible).length > 256) {
      problem(token, 'field-length', 'Use between 1 and 256 characters.')
    }
    tokens.push(token)
  }
  return { tokens, end: i }
}

class Line {
  private cursor = 0

  constructor(
    private readonly tokens: Token[],
    private readonly end: Span
  ) {}

  get more(): boolean {
    return this.cursor < this.tokens.length
  }

  hasPosition(): boolean {
    const keyword = this.tokens[this.cursor]
    const point = this.tokens[this.cursor + 1]
    return (
      keyword?.value.toLowerCase() === 'at' &&
      !keyword.quoted &&
      point !== undefined &&
      /^-?\d+,-?\d+$/.test(point.value)
    )
  }

  peekQuoted(): boolean {
    return this.tokens[this.cursor]?.quoted === true
  }

  take(message = 'Expected a word.'): Token {
    const token = this.tokens[this.cursor++]
    return token ?? problem(this.end, 'missing-token', message)
  }

  accept(word: string): boolean {
    const token = this.tokens[this.cursor]
    if (!token || token.quoted || token.value.toLowerCase() !== word) return false
    this.cursor++
    return true
  }

  atom(message?: string): Token {
    const token = this.take(message)
    if (!token.quoted && ['.', ':'].includes(token.value)) {
      problem(token, 'expected-word', message ?? 'Expected a word or quoted text.')
    }
    return token
  }

  choice<T extends string>(choices: readonly T[], label: string): T {
    const token = this.take()
    const match = choices.find((choice) => choice.toLowerCase() === token.value.toLowerCase())
    if (token.quoted || match === undefined) {
      return problem(token, 'invalid-option', 'Use ' + choices.join(', ') + ' for ' + label + '.')
    }
    return match
  }

  point(): GridPoint {
    const token = this.take('Write a grid position as x,y.')
    if (token.quoted || !/^-?\d{1,2},-?\d{1,2}$/.test(token.value))
      problem(
        token,
        'grid-position',
        'Write a grid position as x,y with coordinates from −99 to 99.'
      )
    const [x, y] = token.value.split(',').map(Number)
    return { x, y }
  }

  endpoint(): Endpoint {
    const token = this.take('Expected component.pin.')
    if (token.quoted || !reference.test(token.value) || !this.accept('.')) {
      problem(token, 'endpoint', 'Write an endpoint as component.pin.')
    }
    const pin = this.atom('Expected a pin name after the period.')
    return {
      ref: token.value,
      name: pin.value,
      written: pin.written,
      refWritten: token.written,
      line: token.line,
      column: token.column,
      endColumn: pin.endColumn,
    }
  }

  endpoints(stop?: string): Endpoint[] {
    const result = [this.endpoint()]
    while (
      this.more &&
      (this.tokens[this.cursor].value.toLowerCase() !== stop ||
        this.tokens[this.cursor + 1]?.value === '.')
    )
      result.push(this.endpoint())
    return result
  }

  text(): string {
    const first = this.atom()
    const words = [first.value]
    while (this.more) words.push(this.atom().value)
    const value = words.join(' ')
    if (Array.from(value).length > 256)
      problem(first, 'field-length', 'Keep displayed text within 256 characters.')
    return value
  }

  finish(): void {
    if (this.more)
      problem(this.take(), 'extra-token', 'Remove the unexpected text at the end of the statement.')
  }
}

function readStatement(line: Line, model: Circuit, statements: Statement[]): void {
  const first = line.take()
  if (line.accept(':')) {
    if (first.quoted || !reference.test(first.value)) {
      problem(
        first,
        'reference',
        'Start the component reference with an ASCII letter and use letters, digits, underscores or hyphens.'
      )
    }
    const part = line.atom('Write a component kind or name after the colon.')
    const known =
      !part.quoted &&
      (Object.hasOwn(fixedPins, part.value) || ['block', 'connector'].includes(part.value))
    const quotedValue = line.peekQuoted()
    const unlabelledPlace = known && line.hasPosition() && line.accept('at')
    const rest = unlabelledPlace
      ? ''
      : quotedValue
        ? line.atom().value
        : line.more
          ? line.text()
          : ''
    const place =
      unlabelledPlace || (known && quotedValue && line.accept('at'))
        ? {
            ...line.point(),
            facing: line.choice(
              Object.keys(orientations) as (keyof typeof orientations)[],
              'part orientation'
            ),
          }
        : undefined
    const suffix = !place && line.more ? ' ' + line.text() : ''
    line.finish()
    const value = (known ? rest : [part.value, rest].filter(Boolean).join(' ')) + suffix
    if (Array.from(value).length > 256)
      problem(part, 'field-length', 'Keep the component name within 256 characters.')
    model.components.push({
      ref: first.value,
      kind: known ? (part.value as Kind) : 'block',
      value,
      span: first,
      pins: [],
      ...(place ? { place } : {}),
      ...(model.panels?.length ? { panel: model.panels.at(-1)?.name } : {}),
    })
    return
  }
  switch (first.quoted ? '' : first.value.toLowerCase()) {
    case 'title':
      model.title = line.text()
      break
    case 'panel': {
      const name = line.atom('Write a panel name after panel.')
      const panels = (model.panels ??= [])
      if (panels.some((panel) => panel.name === name.value))
        problem(name, 'duplicate-panel', 'Use a distinct name for each panel.')
      if (model.components.length && !panels.length)
        problem(name, 'panel-order', 'Start the first panel before declaring components.')
      panels.push({ name: name.value, span: name })
      break
    }
    case 'between': {
      const panel = model.panels?.at(-1)
      if (!panel || panel.separator !== undefined)
        problem(first, 'panel-separator', 'Put one between "≡" statement after the left panel.')
      panel.separator = line.atom().value
      break
    }
    case 'current':
    case 'voltage': {
      const kind = first.value.toLowerCase() as 'current' | 'voltage'
      const label = line.atom('Write the annotation label after ' + kind + '.').value
      const relation = kind === 'current' ? 'along' : 'across'
      if (!line.accept(relation))
        problem(first, 'annotation', 'Use ' + relation + ' after the label.')
      const target = line.atom('Write a component or net name.').value
      const side = (['above', 'below', 'left', 'right'] as const).find((side) => line.accept(side))
      const curved = line.accept('curved')
      const reverse = line.accept('reverse')
      const arrows = (model.arrows ??= [])
      arrows.push({ kind, label, target, side, curved, reverse, span: first })
      break
    }
    case 'style':
      model.resistorStyle = line.choice(['iec', 'ansi'] as const, 'resistor style')
      break
    case 'direction':
      model.direction = line.choice(['LR', 'TB'], 'direction')
      break
    case 'net': {
      const name = line.atom('Write the net name after net.')
      const role = line.accept('as') ? line.choice(roles, 'net role') : roleFor(name.value)
      const style = line.accept('draw') ? line.choice(styles, 'drawing style') : 'auto'
      if (!line.accept(':')) problem(name, 'net-colon', 'Put a colon before the endpoints.')
      const endpoints = line.endpoints('via')
      let via: GridPoint[] | undefined
      if (line.accept('via')) {
        via = [line.point()]
        while (line.more) via.push(line.point())
        if (endpoints.length !== 2 || style === 'label')
          problem(
            name,
            'net-path-endpoints',
            'Use via with exactly two endpoints and a visible wire.'
          )
      }
      statements.push({
        kind: 'net',
        name: name.value,
        role,
        style,
        span: name,
        endpoints,
        ...(via ? { via } : {}),
      })
      break
    }
    case 'nc':
      statements.push({ kind: 'nc', endpoints: line.endpoints() })
      break
    case 'pin': {
      const endpoint = line.endpoint()
      const side = sides.find((item) => line.accept(item))
      let order: number | undefined
      if (line.accept('order')) {
        const token = line.take('Write a nonnegative integer after order.')
        order = Number(token.value)
        if (token.quoted || !/^\d+$/.test(token.value) || !Number.isSafeInteger(order)) {
          problem(token, 'order', 'Use a nonnegative integer for pin order.')
        }
      }
      const number = line.accept('number') ? line.atom().value : undefined
      statements.push({ kind: 'pin', endpoint, side, order, number })
      break
    }
    case 'link': {
      const ref = line.take()
      const destination = line.take('Write a quoted internal note destination.')
      if (ref.quoted || !reference.test(ref.value))
        problem(ref, 'reference', 'Use a component reference after link.')
      const original = destination.written ?? destination.value
      const hasControl = Array.from(original).some((char) => char.charCodeAt(0) < 32)
      if (!destination.quoted || hasControl || /[:\\]|^\/\//.test(destination.value.trim())) {
        problem(destination, 'link', 'Use a quoted internal note destination.')
      }
      statements.push({ kind: 'link', ref, destination: { ...destination, value: original } })
      break
    }
    default:
      problem(
        first,
        'statement',
        'Unknown statement "' +
          first.value +
          '". Use title, direction, style, panel, between, pin, net, nc, link, current, voltage, or a component declaration.'
      )
  }
  line.finish()
}

export function parseCircuit(source: string): {
  model?: Circuit
  diagnostics: Diagnostic[]
  sourceBytes?: number
} {
  const model: Circuit = { direction: 'LR', components: [], pins: [], nets: [] }
  const diagnostics: Diagnostic[] = []
  const statements: Statement[] = []
  let bytes = 0
  try {
    const encoder = new TextEncoder()
    if (!isCircuitSource(source)) problem(start, 'header', 'Start with circuit on its own line.')
    let header = false
    let line = 0
    let offset = 0
    for (const raw of circuitLines(source)) {
      line++
      const clipped = raw.slice(0, sourceByteLimit + 1)
      const comment = commentStart(clipped)
      const newline = source.startsWith('\r\n', offset + raw.length)
        ? 2
        : Number(source[offset + raw.length] === '\n')
      offset += raw.length + newline
      const code = comment < 0 ? clipped : clipped.slice(0, comment)
      bytes += encoder.encode(code).length + newline
      if (bytes > sourceByteLimit || (comment < 0 && raw.length > clipped.length))
        problem(start, 'source-limit', 'Keep circuit source within 24 KiB excluding comments.')
      // Replace the BOM with a space so the original UTF-16 columns are preserved.
      const content = line === 1 ? code.replace(/^\uFEFF/, ' ') : code
      try {
        const { tokens, end } = tokenize(content, line)
        if (!tokens.length) continue
        if (!header) {
          header = true
          continue
        }
        const column = end + 1
        readStatement(new Line(tokens, { line, column, endColumn: column }), model, statements)
      } catch (error) {
        if (!(error instanceof CircuitSyntaxError)) throw error
        diagnostics.push(error.diagnostic)
      }
    }
    if (model.components.length === 0 && diagnostics.length === 0)
      problem(start, 'empty-circuit', 'Declare at least one component.')
    if (model.components.length > 128)
      problem(model.components[128].span, 'component-limit', 'Use at most 128 components.')
    let endpoints = 0
    let nets = 0
    for (const statement of statements) {
      if (statement.kind === 'net' && ++nets > 256)
        problem(statement.span, 'net-limit', 'Use at most 256 nets.')
      if (statement.kind === 'link') continue
      const pins = statement.kind === 'pin' ? [statement.endpoint] : statement.endpoints
      endpoints += pins.length
      if (endpoints > 1024)
        problem(pins[pins.length - 1], 'endpoint-limit', 'Use at most 1,024 endpoint references.')
    }
    resolve(model, statements, diagnostics)
    for (const [id, panel] of (model.panels ?? []).entries()) {
      if (!model.components.some(({ panel: name }) => name === panel.name))
        problem(panel.span, 'empty-panel', 'Declare at least one component in each panel.')
      if (panel.separator && !model.panels?.[id + 1])
        problem(
          panel.span,
          'panel-separator',
          'Declare a second panel after between, or remove between.'
        )
    }
    for (const net of model.nets) {
      if (net.via && net.pins.length !== 2)
        problem(net.span, 'net-path-endpoints', 'Write two distinct endpoints before via.')
      if (
        model.panels &&
        new Set(net.pins.map((id) => model.components[model.pins[id].component].panel)).size > 1
      )
        problem(net.span, 'panel-net', 'Connect only terminals in the same panel.')
    }
  } catch (error) {
    if (!(error instanceof CircuitSyntaxError)) throw error
    diagnostics.push(error.diagnostic)
  }
  diagnostics.sort(
    (a, b) =>
      a.line - b.line || a.column - b.column || (a.code < b.code ? -1 : Number(a.code > b.code))
  )
  return diagnostics.some(({ severity }) => severity === 'error')
    ? { diagnostics }
    : { model, diagnostics, sourceBytes: bytes }
}
