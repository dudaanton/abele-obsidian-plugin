import { svgByteLimit } from './workBudget'
import { symbolLabelOffset } from './symbols'
import { parseCircuit } from './parser'
import { placeCircuit, textWidth } from './placement'
import { routeCircuit } from './routing'

interface Options {
  idPrefix: string
  theme: 'light' | 'dark'
  fontFamily?: string
  fontSize?: number
}

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

function escape(text: string): string {
  let escaped = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    const invalid =
      (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 0xfffe || code === 0xffff
    const replacement = invalid ? '�' : entities[text[i]]
    if (replacement !== undefined) {
      escaped += text.slice(start, i) + replacement
      start = i + 1
    }
  }
  return escaped + text.slice(start)
}

const line = (x1: number, y1: number, x2: number, y2: number) =>
  '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>'
const circle = (x: number, y: number, radius: number, fill: string) =>
  '<circle cx="' + x + '" cy="' + y + '" r="' + radius + '" fill="' + fill + '"/>'

export function renderCircuit(source: string, options: Options) {
  const parsed = parseCircuit(source)
  if (!parsed.model) return { ok: false as const, diagnostics: parsed.diagnostics }
  const model = parsed.model
  const placement = placeCircuit(model)
  const route = routeCircuit(model, placement)
  const diagnostics = [...parsed.diagnostics, ...route.diagnostics].sort(
    (a, b) =>
      a.line - b.line || a.column - b.column || (a.code < b.code ? -1 : Number(a.code > b.code))
  )
  if (!route.labelsFit && !diagnostics.some(({ severity }) => severity === 'error')) {
    return {
      ok: false as const,
      diagnostics: [
        {
          severity: 'error' as const,
          code: 'placement-limit',
          line: 1,
          column: 1,
          endColumn: 1,
          message: 'This schematic could not be separated safely within the drawing limits.',
        },
      ],
    }
  }
  if (diagnostics.some(({ severity }) => severity === 'error'))
    return { ok: false as const, diagnostics }

  const sourceByteLength = parsed.sourceBytes ?? 0
  const gaps = [...route.crossingGaps.values()].reduce((sum, entries) => sum + entries.length, 0)
  const primitives =
    route.wires.length +
    gaps +
    route.labels.length * 6 +
    route.junctions.length +
    model.pins.length * 3 +
    model.components.length * 42
  const estimate = primitives * 240 + sourceByteLength * 40 + diagnostics.length * 1024
  if (estimate > svgByteLimit) {
    diagnostics.push({
      severity: 'error',
      code: 'svg-limit',
      line: 1,
      column: 1,
      endColumn: 1,
      message: 'This schematic is too large to draw. Split it into smaller circuits.',
    })
    return { ok: false as const, diagnostics }
  }

  const foreground = 'var(--pele-fg, ' + (options.theme === 'dark' ? '#e5e5e5' : '#242424') + ')'
  const background =
    'var(--pele-surface, ' + (options.theme === 'dark' ? '#262626' : '#fafafa') + ')'
  const links: { id: string; href: string; internal: true }[] = []
  const text = (
    x: number,
    y: number,
    value: string,
    anchor = 'start',
    size = 14,
    weight?: number
  ) => {
    return `<text xml:space="preserve" x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" fill="${foreground}" stroke="none"${weight ? ` font-weight="${weight}"` : ''}>${escape(value)}</text>`
  }
  const drawing: string[] = []
  for (const [id, part] of placement.parts.entries()) {
    const { x, y, width, height, symbol } = part
    const component = model.components[id]
    const content: string[] = []
    function addCaption(captions: string[]): void {
      if (component.link) {
        links.push({ id: 'component-' + id, href: component.link, internal: true })
        content.push('<a>' + captions.join('') + '</a>')
      } else content.push(...captions)
    }
    if (symbol) {
      const left = x + 44
      const top = y + 44
      const labelX = x + symbolLabelOffset(symbol)
      for (const [x1, y1, x2, y2] of symbol.lines)
        content.push(line(left + x1, top + y1, left + x2, top + y2))
      for (const [x1, y1, x2, y2, radius, sweep] of symbol.arcs ?? []) {
        content.push(
          `<path d="M ${left + x1} ${top + y1} A ${radius} ${radius} 0 0 ${sweep} ${left + x2} ${top + y2}" fill="none"/>`
        )
      }
      if (symbol.arrow) {
        const points = symbol.arrow.map(({ x, y }) => `${left + x},${top + y}`).join(' ')
        content.push(`<polygon points="${points}" fill="${foreground}" stroke="none"/>`)
      }
      for (const [cx, cy, radius] of symbol.circles)
        content.push(circle(left + cx, top + cy, radius, 'none'))
      for (const [tx, ty, mark] of symbol.marks)
        content.push(text(left + tx, top + ty, mark, 'middle', 12))
      const highSideLead = component.pins.some(
        (id) => placement.terminals[id].side === 'right' && placement.terminals[id].y < y + 24
      )
      const captionY = y + (highSideLead ? 36 : 20)
      addCaption([
        text(labelX, captionY, component.ref),
        text(labelX, captionY + 16, component.value),
      ])
      for (const [row, number] of (part.terminalNumbers ?? []).entries()) {
        content.push(text(labelX, y + 80 + row * 16, number, 'start', 12))
      }
    } else {
      content.push(
        '<rect x="' +
          x +
          '" y="' +
          y +
          '" width="' +
          width +
          '" height="' +
          height +
          '" fill="' +
          background +
          '"/>'
      )
      addCaption([
        text(x + width / 2, y + 36, component.ref, 'middle'),
        ...(part.caption ?? []).map((caption, row) =>
          text(x + width / 2, y + 52 + row * 16, caption, 'middle')
        ),
      ])
      for (const pin of component.pins) {
        const terminal = placement.terminals[pin]
        const number = model.pins[pin].number
        const caption = number ? terminal.name + ' ' + number : terminal.name
        const { side } = terminal
        const tx = terminal.x + (side === 'left' ? 8 : side === 'right' ? -8 : 0)
        const ty = terminal.y + (side === 'top' ? 18 : side === 'bottom' ? -10 : 4)
        if (component.kind === 'connector') {
          const cx = terminal.x + (side === 'left' ? 4 : side === 'right' ? -4 : 0)
          const cy = terminal.y + (side === 'top' ? 4 : side === 'bottom' ? -4 : 0)
          content.push(circle(cx, cy, 2, 'none'))
        }
        const visible = placement.pinCaptions[pin]
        const captionSvg = text(
          tx,
          ty,
          visible,
          side === 'left' ? 'start' : side === 'right' ? 'end' : 'middle',
          12
        )
        content.push(
          visible === caption
            ? captionSvg
            : '<g><title>' + escape(caption) + '</title>' + captionSvg + '</g>'
        )
      }
    }
    drawing.push('<g data-id="component-' + id + '">' + content.join('') + '</g>')
  }
  const tracks = new Map<
    string,
    { horizontal: boolean; axis: number; intervals: [number, number][] }
  >()
  for (const [id, wire] of route.wires.entries()) {
    const horizontal = wire.a.y === wire.b.y
    const axis = horizontal ? wire.a.y : wire.a.x
    const low = horizontal ? Math.min(wire.a.x, wire.b.x) : Math.min(wire.a.y, wire.b.y)
    const high = horizontal ? Math.max(wire.a.x, wire.b.x) : Math.max(wire.a.y, wire.b.y)
    const key = [wire.net, horizontal, axis].join(',')
    const track = tracks.get(key) ?? { horizontal, axis, intervals: [] }
    tracks.set(key, track)
    let from = low
    for (const gap of (route.crossingGaps.get(id) ?? []).sort((a, b) => a - b)) {
      if (gap - 4 > from) track.intervals.push([from, gap - 4])
      from = Math.max(from, gap + 4)
    }
    if (high > from) track.intervals.push([from, high])
  }
  for (const { horizontal, axis, intervals } of tracks.values()) {
    const merged: [number, number][] = []
    for (const interval of intervals.sort((a, b) => a[0] - b[0])) {
      const previous = merged.at(-1)
      if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1])
      else merged.push(interval)
    }
    for (const [start, end] of merged) {
      drawing.push(horizontal ? line(start, axis, end, axis) : line(axis, start, axis, end))
    }
  }
  for (const dot of route.junctions) drawing.push(circle(dot.x, dot.y, 3, foreground))
  const fallbackWarnings = new Map(
    diagnostics
      .filter(({ code }) => code === 'unroutable')
      .map((diagnostic) => [diagnostic.line + ':' + diagnostic.column, diagnostic])
  )
  for (const label of route.labels) {
    const net = model.nets[label.net]
    const warning = fallbackWarnings.get(net.span.line + ':' + net.span.column)
    if (warning) drawing.push('<g><title>' + escape(warning.message) + '</title>')
    if (net.role === 'ground') {
      drawing.push(
        line(label.x - 8, label.y, label.x + 8, label.y),
        line(label.x - 4, label.y + 4, label.x + 4, label.y + 4),
        line(label.x - 2, label.y + 8, label.x + 2, label.y + 8)
      )
    } else if (net.role === 'power') {
      drawing.push(
        line(label.x, label.y, label.x, label.y - 8),
        line(label.x - 4, label.y - 4, label.x, label.y - 8),
        line(label.x + 4, label.y - 4, label.x, label.y - 8)
      )
    } else {
      drawing.push(circle(label.x, label.y, 2, 'none'))
    }
    drawing.push(text(label.box.x + 4, label.box.y + 12, net.name))
    if (warning) drawing.push('</g>')
  }
  for (const [id, pin] of model.pins.entries()) {
    if (!pin.nc) continue
    const { x, y, side } = placement.terminals[id]
    const cx = x + (side === 'left' ? -4 : side === 'right' ? 4 : 0)
    const cy = y + (side === 'top' ? -4 : side === 'bottom' ? 4 : 0)
    drawing.push(line(cx - 3, cy - 3, cx + 3, cy + 3), line(cx - 3, cy + 3, cx + 3, cy - 3))
  }
  const boxes = [...placement.parts, ...route.labels.map(({ box }) => box)]
  const minX = Math.min(
    0,
    ...boxes.map(({ x }) => x - 24),
    ...route.wires.flatMap(({ a, b }) => [a.x - 24, b.x - 24])
  )
  const minY = Math.min(
    0,
    ...boxes.map(({ y }) => y - 24),
    ...route.wires.flatMap(({ a, b }) => [a.y - 24, b.y - 24])
  )
  const maxX = Math.max(
    48 + (textWidth(model.title ?? '') * 18) / 14,
    ...boxes.map(({ x, width }) => x + width + 24),
    ...route.wires.flatMap(({ a, b }) => [a.x + 24, b.x + 24])
  )
  const maxY = Math.max(
    ...boxes.map(({ y, height }) => y + height + 24),
    ...route.wires.flatMap(({ a, b }) => [a.y + 24, b.y + 24])
  )
  const titleY = model.title ? minY - 12 : minY
  const viewTop = model.title ? minY - 36 : minY
  if (model.title) drawing.push(text(minX + 24, titleY, model.title, 'start', 18, 600))
  const rawWidth = maxX - minX
  const rawHeight = maxY - viewTop
  const viewWidth = Math.max(rawWidth, rawHeight / 16)
  const viewHeight = Math.max(rawHeight, rawWidth / 16)
  const scale = Number.isFinite(options.fontSize)
    ? Math.min(24, Math.max(10, options.fontSize ?? 14)) / 14
    : 1
  const maxSide = 2048
  const fittedScale = Math.min(scale, maxSide / Math.max(viewWidth, viewHeight))
  const width = Math.min(maxSide, Math.ceil(viewWidth * fittedScale))
  const height = Math.min(maxSide, Math.ceil(viewHeight * fittedScale))
  const geometryScale = Math.min(1, maxSide / Math.max(viewWidth, viewHeight))
  const viewBox = [
    minX * geometryScale,
    viewTop * geometryScale,
    Math.min(maxSide, viewWidth * geometryScale),
    Math.min(maxSide, viewHeight * geometryScale),
  ]
  const transform = geometryScale < 1 ? ` transform="scale(${geometryScale})"` : ''
  const id = /^[A-Za-z][A-Za-z0-9_-]*$/.test(options.idPrefix) ? options.idPrefix : 'circuit'
  const description =
    model.components.length +
    ' components. ' +
    model.components.map(({ ref, kind, value }) => [ref, kind, value].join(' ')).join('; ') +
    '. Nets: ' +
    model.nets
      .map(
        (net) =>
          net.name +
          ': ' +
          net.pins
            .map(
              (pin) => model.components[model.pins[pin].component].ref + '.' + model.pins[pin].name
            )
            .join(', ')
      )
      .join('; ') +
    '. ' +
    diagnostics.map(({ message }) => message).join(' ')
  const family = escape(options.fontFamily || 'sans-serif')
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="' +
    id +
    '-title ' +
    id +
    '-description" width="' +
    width +
    '" height="' +
    height +
    '" viewBox="' +
    viewBox.join(' ') +
    '"><title id="' +
    id +
    '-title">' +
    escape(model.title ?? 'Circuit schematic') +
    '</title><desc id="' +
    id +
    '-description">' +
    escape(description) +
    '</desc><g font-family="' +
    family +
    '" fill="none" stroke="' +
    foreground +
    '" stroke-width="1.5" stroke-linecap="round"' +
    transform +
    '>' +
    drawing.join('') +
    '</g></svg>'
  return {
    ok: true as const,
    svg,
    width,
    height,
    type: 'circuit' as const,
    links,
    warnings: diagnostics,
  }
}
