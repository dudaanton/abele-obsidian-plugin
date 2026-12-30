const ns = 'http://www.w3.org/2000/svg'

/** Project CHTML's positioned glyphs and CSS rules into the drawing coordinate space. */
export function appendChtmlMath(target: SVGElement, label: Element, transform: DOMMatrix) {
  const doc = label.ownerDocument
  const win = doc.win
  const math = 'mjx-container[jax="CHTML"]'
  const point = (x: number, y: number) => transform.transformPoint({ x, y })
  for (const glyph of Array.from(label.querySelectorAll(`${math} mjx-c`))) {
    const css = win.getComputedStyle(glyph, '::before')
    const content = css.content.match(/^(['"])(.*)\1$/)?.[2]
    if (!content) continue
    const box = glyph.getBoundingClientRect()
    const fontsize = parseFloat(css.fontSize)
    const scale = box.height / (glyph.clientHeight || box.height || 1)
    if (!box.width || !box.height || !fontsize) continue
    const origin = point(
      box.left + (parseFloat(css.paddingLeft) || 0) * scale,
      box.bottom - (parseFloat(css.paddingBottom) || 0) * scale
    )
    // MJXZERO is MathJax's zero-width helper face, not the glyph's TeX face.
    const family = css.fontFamily
      .split(',')
      .map((name) => name.trim().replace(/['"]/g, ''))
      .find((name) => /^MJXTEX(?:-|$)/i.test(name))
    if (!family) throw new Error('Could not identify the CHTML glyph font')
    const text = doc.createElementNS(ns, 'text')
    text.setAttribute('x', String(origin.x))
    text.setAttribute('y', String(origin.y))
    text.setAttribute('fill', css.color || win.getComputedStyle(glyph).color)
    text.setAttribute('font-family', family)
    text.setAttribute('font-size', String(fontsize * scale * Math.hypot(transform.c, transform.d)))
    text.setAttribute('data-abele-math-font', family)
    text.textContent = content.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    target.append(text)
  }
  for (const rule of Array.from(label.querySelectorAll(`${math} *`))) {
    const css = win.getComputedStyle(rule)
    const box = rule.getBoundingClientRect()
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const thickness = parseFloat(css.getPropertyValue(`border-${side}-width`))
      const mode = css.getPropertyValue(`border-${side}-style`)
      if (!thickness || !box.width || !box.height || mode === 'none' || mode === 'hidden') continue
      const vertical = side === 'left' || side === 'right'
      const x = side === 'right' ? box.right - thickness : box.left
      const y = side === 'bottom' ? box.bottom - thickness : box.top
      const start = point(x, y)
      const end = point(
        x + (vertical ? thickness : box.width),
        y + (vertical ? box.height : thickness)
      )
      const rect = doc.createElementNS(ns, 'rect')
      rect.setAttribute('x', String(start.x))
      rect.setAttribute('y', String(start.y))
      rect.setAttribute('width', String(end.x - start.x))
      rect.setAttribute('height', String(end.y - start.y))
      rect.setAttribute('fill', css.getPropertyValue(`border-${side}-color`) || css.color)
      target.append(rect)
    }
  }
}

const fontCache = new WeakMap<Document, Map<string, Promise<string>>>()

/** Embed the CHTML faces referenced by the reconstructed SVG glyphs. */
export async function embedMathFonts(svg: Element, source: Document): Promise<void> {
  const glyphs = Array.from(svg.querySelectorAll('[data-abele-math-font]'))
  if (!glyphs.length) return
  const needed = new Set(glyphs.map((glyph) => glyph.getAttribute('data-abele-math-font')))
  const win = source.win as Window & { FileReader: typeof FileReader }
  let cache = fontCache.get(source)
  if (!cache) fontCache.set(source, (cache = new Map()))
  const faces = new Map<string, Promise<string>>()
  for (const sheet of Array.from(source.styleSheets)) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    for (const rule of Array.from(rules)) {
      if (!rule.cssText.startsWith('@font-face')) continue
      const style = (rule as CSSFontFaceRule).style
      const family = style.getPropertyValue('font-family').trim().replace(/['"]/g, '')
      if (!needed.has(family) || faces.has(family)) continue
      const match = /url\(\s*['"]?([^)'"]+)['"]?\s*\)/.exec(style.getPropertyValue('src'))
      if (!match) continue
      const url = new URL(match[1], sheet.href ?? source.baseURI).href
      let encoded = cache.get(url)
      if (encoded === undefined) {
        encoded = (async () => {
          if (url.startsWith('data:')) return url
          const response = await win.fetch(url)
          if (!response.ok) throw new Error(`Could not load math font ${family}`)
          const blob = await response.blob()
          return new Promise<string>((resolve, reject) => {
            const reader = new win.FileReader()
            reader.onload = () => {
              if (typeof reader.result === 'string') resolve(reader.result)
              else reject(new Error(`Could not encode math font ${family}`))
            }
            reader.onerror = () => reject(new Error(`Could not encode math font ${family}`))
            reader.readAsDataURL(blob)
          })
        })()
        cache.set(url, encoded)
        const fonts = cache
        void encoded.catch(() => fonts.delete(url))
      }
      faces.set(
        family,
        encoded.then(
          (data) => `@font-face{font-family:${JSON.stringify(family)};src:url("${data}")}`
        )
      )
    }
  }
  if (faces.size !== needed.size) throw new Error('Some CHTML math font faces are unavailable')
  const style = svg.ownerDocument.createElementNS(ns, 'style')
  style.textContent = (await Promise.all(faces.values())).join('\n')
  svg.prepend(style)
  glyphs.forEach((glyph) => glyph.removeAttribute('data-abele-math-font'))
}

/** Paint the positioned CHTML glyphs using the live page's font set. */
export async function paintMathGlyphs(
  svg: Element,
  source: Document,
  context: CanvasRenderingContext2D
): Promise<void> {
  const glyphs = Array.from(svg.querySelectorAll('[data-abele-math-font]'), (node) => ({
    font: `${node.getAttribute('font-size')}px ${JSON.stringify(node.getAttribute('data-abele-math-font'))}`,
    text: node.textContent ?? '',
    x: Number(node.getAttribute('x')),
    y: Number(node.getAttribute('y')),
    colour: node.getAttribute('fill') ?? 'black',
  }))
  const fonts = new Map<string, string>()
  for (const glyph of glyphs) fonts.set(glyph.font, (fonts.get(glyph.font) ?? '') + glyph.text)
  await Promise.all(
    Array.from(fonts, async ([font, text]) => {
      if (!(await source.fonts.load(font, text)).length)
        throw new Error(`Math font did not load: ${font}`)
    })
  )
  context.textBaseline = 'alphabetic'
  context.textAlign = 'left'
  for (const glyph of glyphs) {
    context.font = glyph.font
    context.fillStyle = glyph.colour
    context.fillText(glyph.text, glyph.x, glyph.y)
  }
}
