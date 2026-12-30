/**
 * A diagram taken out of the note: as SVG text, or as a PNG picture.
 *
 * What is on screen leans on the page around it — Obsidian's font through a CSS variable, the
 * theme's background behind a transparent drawing. A copy has neither, so both are written
 * into it here.
 */

import { viewWindow } from '@/helpers/viewDocument'
import { appendChtmlMath, paintMathGlyphs } from './chtmlExport'

const SVG_NS = 'http://www.w3.org/2000/svg'
type SvgWindow = Window & {
  DOMParser: typeof DOMParser
  DOMMatrix: typeof DOMMatrix
  XMLSerializer: typeof XMLSerializer
}

/**
 * The drawing as a standalone SVG file's text.
 *
 * @param fontFamily what `var(--font-mermaid)` resolves to on screen; a file opened anywhere
 *   else has no such variable and would fall back to a font the layout was not measured with.
 */
export function svgMarkup(svg: SVGSVGElement, fontFamily = ''): string {
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.removeAttribute('xmlns')
  copy.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns', SVG_NS)
  const win = svg.ownerDocument.defaultView
  if (win) {
    const originals = [svg, ...Array.from(svg.querySelectorAll('*'))]
    const copies = [copy, ...Array.from(copy.querySelectorAll('*'))]
    for (let i = 0; i < originals.length; i++) {
      const computed = win.getComputedStyle(originals[i])
      const target = copies[i] as SVGElement
      if (originals[i].namespaceURI !== SVG_NS) {
        for (const property of Array.from(computed)) {
          target.style.setProperty(property, computed.getPropertyValue(property))
        }
        continue
      }
      for (const property of [
        'fill',
        'stroke',
        'stroke-width',
        'stroke-dasharray',
        'fill-opacity',
        'stroke-opacity',
        'color',
        'font-family',
        'font-size',
        'font-weight',
        'font-style',
        'letter-spacing',
        'text-anchor',
        'dominant-baseline',
        'opacity',
        'rx',
        'ry',
        '--pele-bg',
        '--pele-fg',
        '--pele-muted',
        '--pele-line',
        '--pele-surface',
        '--pele-surface-alt',
        '--pele-border',
        '--pele-accent',
        '--pele-font',
        '--pele-font-mono',
        '--pele-radius',
        ...Array.from({ length: 8 }, (_, n) => `--pele-series-${n + 1}`),
      ]) {
        const value = computed.getPropertyValue(property)
        if (value) target.style.setProperty(property, value)
      }
    }
  }
  let markup = new (viewWindow(svg).XMLSerializer)().serializeToString(copy)
  // Single quotes only: the value may land inside a double-quoted attribute.
  if (fontFamily) markup = markup.split('var(--font-mermaid)').join(fontFamily.replace(/"/g, "'"))
  return markup
}

/**
 * The drawing as a PNG, `scale` times its natural size, on `background`.
 *
 * The SVG is drawn through an image and a canvas, which is the one way a browser turns SVG into
 * pixels. A picture whose labels are HTML — renderers that use HTML — can make the canvas refuse to
 * give its pixels back; the caller is told by the rejected promise.
 */
export async function svgToPng(
  markup: string,
  size: { width: number; height: number },
  background: string,
  win: Window,
  scale = 2,
  overlay?: (context: CanvasRenderingContext2D) => Promise<void>
): Promise<Blob> {
  const image = await loadSvgImage(markup, win)

  const canvas = win.createEl('canvas')
  const pixels = exportPixels(size, scale)
  canvas.width = pixels.width
  canvas.height = pixels.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No canvas to draw on')
  if (background) {
    context.fillStyle = background
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    await overlay?.(context)
    return await canvasBlob(canvas)
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function exportPixels({ width, height }: { width: number; height: number }, scale = 2) {
  const ratio = Math.min(scale, 4096 / width, 4096 / height)
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
  }
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const win = canvas.ownerDocument.defaultView ?? window
  return new Promise((resolve, reject) => {
    const timer = win.setTimeout(() => reject(new Error('Canvas PNG encoding timed out')), 10000)
    try {
      canvas.toBlob((blob) => {
        win.clearTimeout(timer)
        if (blob?.size) resolve(blob)
        else reject(new Error('Empty picture'))
      }, 'image/png')
    } catch (error) {
      win.clearTimeout(timer)
      reject(
        error instanceof Error ? error : new Error('Canvas PNG encoding failed', { cause: error })
      )
    }
  })
}

export function drawingBackground(root: HTMLElement): string {
  return root.ownerDocument.win
    .getComputedStyle(root)
    .getPropertyValue('--background-primary')
    .trim()
}

/** Rebuild laid-out text as SVG when the browser blocks HTML inside SVG on a canvas. */
export function appendDrawingText(target: SVGElement, label: Element, toDrawing: DOMMatrix) {
  const doc = label.ownerDocument
  const win = doc.win
  appendChtmlMath(target, label, toDrawing)
  const inside = (element: Element | null, selector: string) => {
    const ancestor = element?.closest(selector)
    return !!ancestor && label.contains(ancestor)
  }
  for (const formula of Array.from(label.querySelectorAll<SVGSVGElement>('svg'))) {
    if (inside(formula, 'mjx-assistive-mml, .katex-mathml') || inside(formula.parentElement, 'svg'))
      continue
    const copy = new (viewWindow(label).DOMParser)().parseFromString(
      svgMarkup(formula),
      'image/svg+xml'
    ).documentElement
    const rect = formula.getBoundingClientRect()
    const start = toDrawing.transformPoint({ x: rect.x, y: rect.y })
    const end = toDrawing.transformPoint({ x: rect.right, y: rect.bottom })
    // MathJax may share its glyph outlines with the document instead of embedding them.
    for (const use of Array.from(copy.querySelectorAll('use'))) {
      const href = use.getAttribute('href') ?? use.getAttribute('xlink:href')
      const outline = href?.startsWith('#') ? doc.getElementById(href.slice(1)) : null
      if (!outline || copy.querySelector('#' + CSS.escape(outline.id))) continue
      const defs = copy.ownerDocument.createElementNS(SVG_NS, 'defs')
      defs.append(copy.ownerDocument.importNode(outline, true))
      copy.prepend(defs)
    }
    copy.setAttribute('x', String(start.x))
    copy.setAttribute('y', String(start.y))
    copy.setAttribute('width', String(end.x - start.x))
    copy.setAttribute('height', String(end.y - start.y))
    target.append(copy)
  }

  for (const rule of Array.from(
    label.querySelectorAll('.frac-line, .overline-line, .underline-line, .sqrt-line')
  )) {
    const style = win.getComputedStyle(rule)
    const thickness = parseFloat(style.borderTopWidth) || parseFloat(style.borderBottomWidth)
    const bounds = rule.getBoundingClientRect()
    if (!thickness || !bounds.width) continue
    const start = toDrawing.transformPoint({ x: bounds.left, y: bounds.top })
    const end = toDrawing.transformPoint({ x: bounds.right, y: bounds.top + thickness })
    const line = doc.createElementNS(SVG_NS, 'rect')
    line.setAttribute('x', String(start.x))
    line.setAttribute('y', String(start.y))
    line.setAttribute('width', String(end.x - start.x))
    line.setAttribute('height', String(end.y - start.y))
    line.setAttribute('fill', style.color)
    target.append(line)
  }

  const walker = doc.createTreeWalker(label, viewWindow(label).NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (
      !parent ||
      !node.textContent?.trim() ||
      inside(parent, 'mjx-container, .katex-mathml, svg, script, style')
    )
      continue
    const style = win.getComputedStyle(parent)
    if (style.visibility === 'hidden' || style.display === 'none') continue
    const range = doc.createRange()
    let offset = 0
    for (const word of node.textContent.match(/\s+|\S+/g) ?? []) {
      range.setStart(node, offset)
      offset += word.length
      range.setEnd(node, offset)
      if (!word.trim()) continue
      const rect = range.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      const start = toDrawing.transformPoint({ x: rect.x, y: rect.y })
      const end = toDrawing.transformPoint({ x: rect.right, y: rect.bottom })
      const text = doc.createElementNS(SVG_NS, 'text')
      text.setAttribute('x', String(start.x))
      text.setAttribute('y', String(end.y))
      text.setAttribute('dominant-baseline', 'text-after-edge')
      text.setAttribute('fill', style.color)
      text.setAttribute('textLength', String(end.x - start.x))
      text.setAttribute('lengthAdjust', 'spacingAndGlyphs')
      text.style.fontFamily = style.fontFamily
      text.style.fontWeight = style.fontWeight
      text.style.fontStyle = style.fontStyle
      text.style.fontSize =
        String((parseFloat(style.fontSize) / rect.height) * (end.y - start.y)) + 'px'
      text.textContent = word
      target.append(text)
    }
  }
}

export function drawingSvgToPng(
  svg: SVGSVGElement,
  size: { width: number; height: number },
  background: string,
  source: Document
): Promise<Blob> {
  const win = source.win as SvgWindow
  const raster = svg.cloneNode(true) as SVGSVGElement
  const glyphs = raster.querySelectorAll('[data-abele-math-font]')
  glyphs.forEach((glyph) => glyph.remove())
  const box = svg.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number)
  return svgToPng(
    new win.XMLSerializer().serializeToString(raster),
    size,
    background,
    win,
    2,
    glyphs.length
      ? async (ctx) => {
          ctx.scale(ctx.canvas.width / size.width, ctx.canvas.height / size.height)
          if (box && box.length === 4 && box[2] > 0 && box[3] > 0) {
            const scale = Math.min(size.width / box[2], size.height / box[3])
            ctx.translate((size.width - box[2] * scale) / 2, (size.height - box[3] * scale) / 2)
            ctx.scale(scale, scale)
            ctx.translate(-box[0], -box[1])
          }
          await paintMathGlyphs(svg, source, ctx)
        }
      : undefined
  )
}

export function portableDiagramSvg(
  svg: SVGSVGElement,
  size: { width: number; height: number },
  markup: string
): SVGSVGElement {
  const win = svg.ownerDocument.win
  const doc = new (win as SvgWindow).DOMParser().parseFromString(markup, 'image/svg+xml')
  const copy = doc.documentElement
  if (copy.localName !== 'svg' || doc.querySelector('parsererror'))
    throw new Error('Could not parse the drawing SVG')
  const matrix = svg.getScreenCTM()
  const Matrix = (win as SvgWindow).DOMMatrix
  let inverse = matrix
    ? new Matrix([matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f]).inverse()
    : undefined
  if (!inverse || !Number.isFinite(inverse.a)) {
    const rect = svg.getBoundingClientRect()
    if (!rect.width || !rect.height) throw new Error('Drawing has no measurable screen bounds')
    const box = svg.viewBox.baseVal
    const width = box.width || size.width
    const height = box.height || size.height
    const aspect = svg.preserveAspectRatio.baseVal
    let sx = rect.width / width
    let sy = rect.height / height
    let x = rect.left
    let y = rect.top
    // SVG align constants 2–10 represent the three horizontal and vertical positions.
    if (aspect.align >= 2 && box.width && box.height) {
      sx = sy = aspect.meetOrSlice === 2 ? Math.max(sx, sy) : Math.min(sx, sy)
      const align = aspect.align - 2
      x += ((rect.width - width * sx) * (align % 3)) / 2
      y += ((rect.height - height * sy) * Math.floor(align / 3)) / 2
    }
    inverse = new Matrix([1 / sx, 0, 0, 1 / sy, box.x - x / sx, box.y - y / sy])
  }
  const labels = svg.querySelectorAll<SVGForeignObjectElement>('foreignObject')
  const copies = Array.from(copy.querySelectorAll('foreignObject'))
  if (copies.length !== labels.length) throw new Error('Drawing labels changed during export')
  const group = doc.createElementNS(SVG_NS, 'g')
  for (const label of Array.from(labels)) appendDrawingText(group, label, inverse)
  copies.forEach((label) => label.remove())
  copy.append(group)
  // Keep fragment references for markers, masks and MathJax glyphs. External
  // resources have no dependable origin in an SVG loaded as an image.
  for (const node of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    if (node.namespaceURI !== SVG_NS || node.localName === 'style') {
      node.remove()
      continue
    }
    for (const attr of Array.from(node.attributes)) {
      if (attr.localName === 'href' && !/^(?:#|data:image\/)/i.test(attr.value)) {
        node.removeAttributeNode(attr)
      } else if (attr.value.includes('url(')) {
        attr.value = attr.value.replace(
          /url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi,
          (url, _quote: string, value: string) => (value.startsWith('#') ? url : 'none')
        )
      }
    }
  }
  if (!copy.hasAttribute('viewBox'))
    copy.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`)
  copy.setAttribute('width', String(size.width))
  copy.setAttribute('height', String(size.height))
  return copy as unknown as SVGSVGElement
}

export async function exportSvgPicture(
  svg: SVGSVGElement,
  size: { width: number; height: number },
  root: HTMLElement,
  markup: string
) {
  const win = root.ownerDocument.win
  const background = drawingBackground(root)
  const labels = svg.querySelectorAll<SVGForeignObjectElement>('foreignObject')
  if (!labels.length) return svgToPng(markup, size, background, win)

  const plain = async () =>
    drawingSvgToPng(portableDiagramSvg(svg, size, markup), size, background, svg.ownerDocument)

  const webkit =
    /AppleWebKit/.test(win.navigator.userAgent) &&
    (!/Chrome|Chromium/.test(win.navigator.userAgent) ||
      /iPhone|iPad|iPod/.test(win.navigator.userAgent))
  const original = () => svgToPng(markup, size, background, win)
  const [first, second] = webkit ? [plain, original] : [original, plain]
  try {
    return await first()
  } catch (firstError) {
    try {
      return await second()
    } catch (secondError) {
      throw new AggregateError(
        [firstError, secondError],
        webkit
          ? 'Plain SVG and original SVG rasterization failed'
          : 'Original SVG and plain SVG rasterization failed'
      )
    }
  }
}

export async function loadSvgImage(markup: string, win: Window) {
  const image = new (win as Window & { Image: typeof Image }).Image()
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const finish = (error?: Error) => {
      win.clearTimeout(timer)
      image.onload = image.onerror = null
      if (error) reject(error)
      else resolve(image)
    }
    const timer = win.setTimeout(() => finish(new Error('SVG image load timed out')), 10000)
    image.onload = () => finish()
    image.onerror = () => finish(new Error('Browser could not load SVG image'))
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
  })
}
