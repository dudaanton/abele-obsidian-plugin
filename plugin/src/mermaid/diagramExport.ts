/**
 * A diagram taken out of the note: as SVG text, or as a PNG picture.
 *
 * What is on screen leans on the page around it — Obsidian's font through a CSS variable, the
 * theme's background behind a transparent drawing. A copy has neither, so both are written
 * into it here.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * The drawing as a standalone SVG file's text.
 *
 * @param fontFamily what `var(--font-mermaid)` resolves to on screen; a file opened anywhere
 *   else has no such variable and would fall back to a font the layout was not measured with.
 */
export function svgMarkup(svg: SVGSVGElement, fontFamily = ''): string {
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.setAttribute('xmlns', SVG_NS)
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
  let markup = new XMLSerializer().serializeToString(copy)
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
  scale = 2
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
  context.drawImage(image, 0, 0, canvas.width, canvas.height)

  try {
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
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Empty picture'))),
      'image/png'
    )
  )
}

export function drawingBackground(root: HTMLElement): string {
  return root.ownerDocument.win
    .getComputedStyle(root)
    .getPropertyValue('--background-primary')
    .trim()
}

/** Rebuild laid-out text as SVG when the browser blocks HTML inside SVG on a canvas. */
export function appendDrawingText(target: SVGSVGElement, label: Element, toDrawing: DOMMatrix) {
  const doc = label.ownerDocument
  const win = doc.win
  const inside = (element: Element | null, selector: string) => {
    const ancestor = element?.closest(selector)
    return !!ancestor && label.contains(ancestor)
  }
  for (const formula of Array.from(label.querySelectorAll<SVGSVGElement>('svg'))) {
    if (inside(formula, 'mjx-assistive-mml, .katex-mathml') || inside(formula.parentElement, 'svg'))
      continue
    const copy = new DOMParser().parseFromString(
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

  const walker = doc.createTreeWalker(label, NodeFilter.SHOW_TEXT)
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

export async function exportSvgPicture(
  svg: SVGSVGElement,
  size: { width: number; height: number },
  root: HTMLElement,
  markup: string
) {
  const win = root.ownerDocument.win
  const background = drawingBackground(root)
  try {
    return await svgToPng(markup, size, background, win)
  } catch (error) {
    const labels = svg.querySelectorAll<SVGForeignObjectElement>('foreignObject')
    if (!labels.length) throw error
    const copy = new DOMParser().parseFromString(markup, 'image/svg+xml')
      .documentElement as unknown as SVGSVGElement
    const copies = copy.querySelectorAll('foreignObject')
    labels.forEach((label, index) => {
      const matrix = label.getScreenCTM()
      if (!matrix) return
      const group = copy.ownerDocument.createElementNS(SVG_NS, 'svg')
      appendDrawingText(group, label, matrix.inverse())
      const wrapper = copy.ownerDocument.createElementNS(SVG_NS, 'g')
      const transform = label.getAttribute('transform')
      if (transform) wrapper.setAttribute('transform', transform)
      wrapper.append(...Array.from(group.childNodes))
      copies[index].replaceWith(wrapper)
    })
    return svgToPng(new XMLSerializer().serializeToString(copy), size, background, win)
  }
}

export async function loadSvgImage(markup: string, win: Window) {
  const image = new (win as Window & { Image: typeof Image }).Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
  await image.decode()
  return image
}
