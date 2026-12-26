import { placeAnnotations } from './annotations'
import { mathLabelMetrics, parseMathLabel } from '../math/labels'
import {
  arrangeTextbookLoop,
  placedCaption,
  usesTextbookLayout,
  verifyTextbookPlacement,
} from './textbookLayout'
import { svgByteLimit } from './workBudget'
import { symbolLabelOffset, symbolOrigin } from './symbols'
import { parseCircuit } from './parser'
import { placeCircuit, textWidth } from './placement'
import { glyphWidth } from './metrics'
import { routeCircuit } from './routing'

interface Options {
  availableWidth?: number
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
  const textbook = usesTextbookLayout(model)
  arrangeTextbookLoop(model)
  const placement = placeCircuit(model)
  const route = routeCircuit(model, placement)
  const verified = verifyTextbookPlacement(model, placement, route.wires)
  const annotated = placeAnnotations(model, placement, route.wires, [
    ...route.labels.map(({ box }) => box),
    ...verified.captions,
  ])
  const diagnostics = [
    ...parsed.diagnostics,
    ...route.diagnostics,
    ...verified.diagnostics,
    ...annotated.diagnostics,
  ].sort(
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
    size = textbook ? 21 : 14,
    weight?: number
  ) => {
    const runText = (
      value: string,
      left: number,
      baseline: number,
      fontSize: number,
      align: string
    ) =>
      `<text xml:space="preserve" x="${left}" y="${baseline}" text-anchor="${align}" font-size="${fontSize}" fill="${foreground}" stroke="none"${weight ? ` font-weight="${weight}"` : ''}>${escape(value)}</text>`
    if (!textbook) return runText(value, x, y, size, anchor)
    const runs = parseMathLabel(value)
    if (runs.every(({ script }) => script === 'normal'))
      return runText(runs.map(({ text }) => text).join(''), x, y, size, anchor)
    const segments = runs.map(({ text, script }) => {
      const { scale, shift } = mathLabelMetrics[script]
      const fontSize = size * scale
      const width = Array.from(text, glyphWidth).reduce((sum, width) => sum + width, 0)
      return { text, fontSize, y: y + shift * size, advance: (width * fontSize) / 16 }
    })
    const width = segments.reduce((sum, segment) => sum + segment.advance, 0)
    let left = x - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0)
    return segments
      .map(({ text, y, fontSize, advance }) => {
        const svg = runText(text, left, y, fontSize, 'start')
        left += advance
        return svg
      })
      .join('')
  }
  const drawing: string[] = []
  const groups = new Map((model.panels ?? []).map(({ name }) => [name, [] as string[]]))
  const netPanel = (net: number) =>
    model.components[model.pins[model.nets[net]?.pins[0]]?.component]?.panel
  const output = (panel?: string) => groups.get(panel ?? '') ?? drawing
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
      const origin = symbolOrigin(component.kind)
      const left = x + origin
      const top = y + origin
      const labelX = x + symbolLabelOffset(symbol, origin)
      const enlarge =
        textbook &&
        ['R', 'emf', 'current-source', 'ac-source', 'ammeter', 'voltmeter', 'lamp', 'SW'].includes(
          component.kind
        )
      const stretch = (value: number) =>
        enlarge ? Math.sign(value) * Math.min(32, Math.abs(value) * 1.5) : value
      for (const [x1, y1, x2, y2] of symbol.lines)
        content.push(
          line(left + stretch(x1), top + stretch(y1), left + stretch(x2), top + stretch(y2))
        )
      for (const [x1, y1, x2, y2, radius, sweep] of symbol.arcs ?? []) {
        content.push(
          `<path d="M ${left + x1} ${top + y1} A ${radius} ${radius} 0 0 ${sweep} ${left + x2} ${top + y2}" fill="none"/>`
        )
      }
      if (symbol.path) {
        content.push(
          `<path d="${symbol.path.d}" transform="translate(${left} ${top}) matrix(${symbol.path.matrix})"/>`
        )
      }
      if (symbol.arrow) {
        const points = symbol.arrow.map(({ x, y }) => `${left + x},${top + y}`).join(' ')
        content.push(`<polygon points="${points}" fill="${foreground}" stroke="none"/>`)
      }
      for (const [cx, cy, radius] of symbol.circles)
        content.push(
          circle(
            left + stretch(cx),
            top + stretch(cy),
            enlarge && radius > 4 ? radius * 1.5 : radius,
            'none'
          )
        )
      if (component.kind === 'network') {
        for (const { x, y } of symbol.anchors)
          content.push(circle(left + x, top + y, 2.5, foreground))
      }
      for (const [tx, ty, mark] of symbol.marks)
        content.push(
          text(left + tx, top + (enlarge ? ty * 1.5 : ty), mark, 'middle', enlarge ? 18 : 12)
        )
      const highSideLead = component.pins.some(
        (id) => placement.terminals[id].side === 'right' && placement.terminals[id].y < y + 24
      )
      const captionY = y + (highSideLead ? 36 : 20)
      if (textbook && component.place) {
        const caption = placedCaption(component, part)
        if (caption) addCaption([text(caption.x, caption.y, caption.label)])
      } else if (textbook && component.ref === component.value) {
        addCaption([text(labelX, captionY + 16, component.value)])
      } else {
        addCaption([
          text(labelX, captionY, component.ref),
          text(labelX, captionY + 16, component.value),
        ])
      }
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
    output(component.panel).push('<g data-id="component-' + id + '">' + content.join('') + '</g>')
  }
  const tracks = new Map<
    string,
    { net: number; horizontal: boolean; axis: number; intervals: [number, number][] }
  >()
  for (const [id, wire] of route.wires.entries()) {
    const horizontal = wire.a.y === wire.b.y
    const axis = horizontal ? wire.a.y : wire.a.x
    const low = horizontal ? Math.min(wire.a.x, wire.b.x) : Math.min(wire.a.y, wire.b.y)
    const high = horizontal ? Math.max(wire.a.x, wire.b.x) : Math.max(wire.a.y, wire.b.y)
    const key = [wire.net, horizontal, axis].join(',')
    const track = tracks.get(key) ?? { net: wire.net, horizontal, axis, intervals: [] }
    tracks.set(key, track)
    let from = low
    for (const gap of (route.crossingGaps.get(id) ?? []).sort((a, b) => a - b)) {
      if (gap - 4 > from) track.intervals.push([from, gap - 4])
      from = Math.max(from, gap + 4)
    }
    if (high > from) track.intervals.push([from, high])
  }
  for (const { net, horizontal, axis, intervals } of tracks.values()) {
    const merged: [number, number][] = []
    for (const interval of intervals.sort((a, b) => a[0] - b[0])) {
      const previous = merged.at(-1)
      if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1])
      else merged.push(interval)
    }
    for (const [start, end] of merged) {
      output(netPanel(net)).push(
        horizontal ? line(start, axis, end, axis) : line(axis, start, axis, end)
      )
    }
  }
  for (const dot of route.junctions)
    output(netPanel(dot.net)).push(circle(dot.x, dot.y, 3, foreground))
  const fallbackWarnings = new Map(
    diagnostics
      .filter(({ code }) => code === 'unroutable')
      .map((diagnostic) => [diagnostic.line + ':' + diagnostic.column, diagnostic])
  )
  for (const label of route.labels) {
    const drawing = output(netPanel(label.net))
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
    const drawing = output(model.components[pin.component].panel)
    const { x, y, side } = placement.terminals[id]
    const cx = x + (side === 'left' ? -4 : side === 'right' ? 4 : 0)
    const cy = y + (side === 'top' ? -4 : side === 'bottom' ? 4 : 0)
    drawing.push(line(cx - 3, cy - 3, cx + 3, cy + 3), line(cx - 3, cy + 3, cx + 3, cy - 3))
  }
  for (const { a, b, head, label, caption, panel, cornerPath } of annotated.annotations) {
    const drawing = output(panel)
    drawing.push(cornerPath ? `<path d="${cornerPath}"/>` : line(a.x, a.y, b.x, b.y))
    for (const point of head) drawing.push(line(b.x, b.y, point.x, point.y))
    drawing.push(text(caption.x, caption.y, label))
  }
  const panelBounds = (model.panels ?? []).map(({ name, separator }) => {
    const parts = [
      ...placement.parts.filter((_, id) => model.components[id].panel === name),
      ...route.labels.filter(({ net }) => netPanel(net) === name).map(({ box }) => box),
      ...annotated.annotations
        .filter(({ panel }) => panel === name)
        .flatMap(({ bounds }) => bounds),
    ]
    const points = route.wires
      .filter(({ net }) => netPanel(net) === name)
      .flatMap(({ a, b }) => [a, b])
    const left = Math.min(...parts.map(({ x }) => x), ...points.map(({ x }) => x))
    const right = Math.max(...parts.map(({ x, width }) => x + width), ...points.map(({ x }) => x))
    const top = Math.min(...parts.map(({ y }) => y), ...points.map(({ y }) => y))
    const bottom = Math.max(
      ...parts.map(({ y, height }) => y + height),
      ...points.map(({ y }) => y)
    )
    return { name, separator, left, right, top, bottom }
  })
  const boxes = [
    ...placement.parts,
    ...route.labels.map(({ box }) => box),
    ...annotated.boxes,
    ...verified.captions,
  ]
  let minX = Math.min(
    textbook ? Infinity : 0,
    ...boxes.map(({ x }) => x - 24),
    ...route.wires.flatMap(({ a, b }) => [a.x - 24, b.x - 24])
  )
  let minY = Math.min(
    textbook ? Infinity : 0,
    ...boxes.map(({ y }) => y - 24),
    ...route.wires.flatMap(({ a, b }) => [a.y - 24, b.y - 24])
  )
  let maxX = Math.max(
    48 + (textWidth(model.title ?? '') * 18) / 14,
    ...boxes.map(({ x, width }) => x + width + 24),
    ...route.wires.flatMap(({ a, b }) => [a.x + 24, b.x + 24])
  )
  let maxY = Math.max(
    ...boxes.map(({ y, height }) => y + height + 24),
    ...route.wires.flatMap(({ a, b }) => [a.y + 24, b.y + 24])
  )
  const stacked =
    panelBounds.length > 1 &&
    options.availableWidth !== undefined &&
    (options.availableWidth / (maxX - minX)) * 15.12 < 11
  let row = 24
  const stackedWidth = Math.max(0, ...panelBounds.map(({ left, right }) => right - left))
  for (const [id, panel] of panelBounds.entries()) {
    const { name, left, right, top, bottom, separator } = panel
    const content = groups.get(name)?.join('') ?? ''
    const next = panelBounds[id + 1]
    if (stacked) {
      drawing.push(
        `<g transform="translate(${24 + (stackedWidth - (right - left)) / 2 - left} ${row - top})">${content}</g>`
      )
      row += bottom - top + 24
      if (separator && next) {
        drawing.push(text(24 + stackedWidth / 2, row + 6, separator, 'middle', 24))
        row += 32
      }
    } else {
      drawing.push(content)
      if (separator && next)
        drawing.push(text((right + next.left) / 2, (top + bottom) / 2 + 7, separator, 'middle', 24))
    }
  }
  if (stacked) {
    minX = minY = 0
    maxX = Math.max(stackedWidth + 48, textWidth(model.title ?? '') * 1.5 + 48)
    maxY = row
  }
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
    '" stroke-width="1.5" stroke-linecap="' +
    (textbook ? 'butt' : 'round') +
    '"' +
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
    minimumScale: textbook ? Math.min(1, 11 / (15.12 * fittedScale)) : undefined,
    warnings: diagnostics,
  }
}
