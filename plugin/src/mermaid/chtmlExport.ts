import { viewWindow } from '@/helpers/viewDocument'
const ns = 'http://www.w3.org/2000/svg'

// MathJax uses rectangular padding-box polygons with pixel outsets for stretchy glyphs.
function mathClip(glyph: Element, formula: Element) {
  let left = -Infinity,
    top = -Infinity,
    right = Infinity,
    bottom = Infinity
  for (let node: Element | null = glyph; node && node !== formula; node = node.parentElement) {
    const css = node.ownerDocument.win.getComputedStyle(node)
    const polygon = css.clipPath?.match(/^polygon\((.*)\) padding-box$/)?.[1]
    if (!polygon && !/^(hidden|clip)$/.test(css.overflow)) continue
    const box = node.getBoundingClientRect()
    const { offsetWidth, offsetHeight } = node as HTMLElement
    const scaleX = offsetWidth ? box.width / offsetWidth : 1
    const scaleY = offsetHeight ? box.height / offsetHeight : 1
    const x = box.left + (parseFloat(css.borderLeftWidth) || 0) * scaleX
    const y = box.top + (parseFloat(css.borderTopWidth) || 0) * scaleY
    const width = box.right - (parseFloat(css.borderRightWidth) || 0) * scaleX - x
    const height = box.bottom - (parseFloat(css.borderBottomWidth) || 0) * scaleY - y
    const coordinate = (value: string, size: number, scale: number) => {
      const calc = value.match(/^calc\(100% ([+-]) ([\d.]+)px\)$/)
      if (calc) return size + (calc[1] === '-' ? -1 : 1) * Number(calc[2]) * scale
      return value.endsWith('%') ? (parseFloat(value) * size) / 100 : parseFloat(value) * scale
    }
    const vertices = polygon?.split(',').map((vertex) => {
      const [a, b] = vertex.match(/calc\([^)]*\)|[^\s]+/g) ?? []
      return [coordinate(a ?? '0', width, scaleX), coordinate(b ?? '0', height, scaleY)]
    })
    left = Math.max(left, x + (vertices ? Math.min(...vertices.map(([a]) => a)) : 0))
    right = Math.min(right, x + (vertices ? Math.max(...vertices.map(([a]) => a)) : width))
    top = Math.max(top, y + (vertices ? Math.min(...vertices.map(([, b]) => b)) : 0))
    bottom = Math.min(bottom, y + (vertices ? Math.max(...vertices.map(([, b]) => b)) : height))
  }
  return Number.isFinite(left) ? { left, top, right, bottom } : undefined
}

/** Project CHTML's positioned glyphs and CSS rules into the drawing coordinate space. */
export function appendChtmlMath(target: SVGElement, label: Element, transform: DOMMatrix) {
  const doc = label.ownerDocument
  const win = viewWindow(label)
  const math = 'mjx-container[jax="CHTML"]'
  let metricsCanvas: CanvasRenderingContext2D | null | undefined
  const point = (x: number, y: number) => transform.transformPoint({ x, y })
  for (const formula of Array.from(label.querySelectorAll(math))) {
    const glyphs = new Set(Array.from(formula.querySelectorAll('mjx-c')))
    const walker = doc.createTreeWalker(formula, win.NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (node.textContent?.trim() && parent && !parent.closest('mjx-mark, style, script')) {
        glyphs.add(parent)
      }
    }
    const before = target.childElementCount
    for (const glyph of glyphs) {
      const nodes = Array.from(glyph.childNodes).filter(
        (node) => node.nodeType === win.Node.TEXT_NODE
      )
      const literal = nodes.some((node) => node.textContent?.trim())
      const css = win.getComputedStyle(glyph, literal ? null : '::before')
      const content = css.content?.match(/^(['"])(.*)\1$/)?.[2]
      if ((!literal && !content) || css.visibility === 'hidden') continue
      const box = glyph.getBoundingClientRect()
      const fontsize = parseFloat(css.fontSize)
      const ascent = parseFloat(css.paddingTop) || 0
      const padding = literal && ascent ? ascent + (parseFloat(css.paddingBottom) || 0) : 0
      const scale = box.height / (padding || glyph.clientHeight || box.height || 1)
      const family = css.fontFamily
        .split(',')
        .map((name) => name.trim().replace(/['"]/g, ''))
        .find((name) => /^(?:MJXTEX(?:-|$)|MJX-TEX-(?!ZERO$))/i.test(name))
      if (!family || !fontsize) throw new Error('Could not identify the CHTML glyph font')
      const lines = literal
        ? nodes.flatMap((node) => {
            let offset = 0
            return (node.textContent ?? '').split('\n').flatMap((value) => {
              const start = offset
              offset += value.length + 1
              if (!value.trim()) return []
              const range = doc.createRange()
              range.setStart(node, start)
              range.setEnd(node, start + value.length)
              const rect = range.getClientRects?.()[0]
              return [{ value, rect }]
            })
          })
        : [{ value: content ?? '', rect: undefined }]
      const clip = mathClip(glyph, formula)
      if (clip && (clip.right <= clip.left || clip.bottom <= clip.top)) continue
      let group = target
      if (clip) {
        const start = point(clip.left, clip.top)
        const end = point(clip.right, clip.bottom)
        const bounds = [start.x, start.y, end.x - start.x, end.y - start.y]
        group = doc.createElementNS(ns, 'svg')
        for (const [index, name] of ['x', 'y', 'width', 'height'].entries()) {
          group.setAttribute(name, String(bounds[index]))
        }
        group.setAttribute('viewBox', bounds.join(' '))
        group.setAttribute('overflow', 'hidden')
        group.setAttribute('data-abele-math-clip', bounds.join(' '))
        target.append(group)
      }
      for (const [index, { value, rect }] of lines.entries()) {
        if (rect && (!rect.width || !rect.height)) continue
        let glyphScale = scale || 1
        let x = box.left + (literal ? 0 : (parseFloat(css.paddingLeft) || 0) * glyphScale)
        let y =
          box.bottom -
          (parseFloat(css.paddingBottom) || 0) * glyphScale -
          (lines.length - 1 - index) * (parseFloat(css.lineHeight) || fontsize) * glyphScale
        if (rect) {
          x = rect.left
          metricsCanvas ??= doc.win.createEl('canvas').getContext('2d')
          if (metricsCanvas) {
            metricsCanvas.font = fontsize + 'px ' + css.fontFamily
            const metrics = metricsCanvas.measureText(value)
            const height = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent
            if (height > 0) {
              glyphScale = rect.height / height
              y = rect.top + metrics.fontBoundingBoxAscent * glyphScale
            }
          }
        } else if (!box.width || !box.height) continue
        const origin = point(x, y)
        const text = doc.createElementNS(ns, 'text')
        text.setAttribute('x', String(origin.x))
        text.setAttribute('y', String(origin.y))
        text.setAttribute('fill', css.color || win.getComputedStyle(glyph).color)
        text.setAttribute('font-family', family)
        text.setAttribute(
          'font-size',
          String(fontsize * glyphScale * Math.hypot(transform.c, transform.d))
        )
        text.setAttribute('data-abele-math-font', family)
        text.textContent = literal
          ? value
          : value.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) =>
              String.fromCodePoint(parseInt(hex, 16))
            )
        group.append(text)
      }
    }
    if (target.childElementCount === before && formula.getBoundingClientRect().width) {
      throw new Error('Could not recognise visible CHTML formula glyphs')
    }
  }
  for (const rule of Array.from(label.querySelectorAll(`${math} *`))) {
    const css = win.getComputedStyle(rule)
    const box = rule.getBoundingClientRect()
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const thickness = parseFloat(css.getPropertyValue(`border-${side}-width`))
      const mode = css.getPropertyValue(`border-${side}-style`)
      if (!thickness || !box.width || !box.height || mode === 'none' || mode === 'hidden') continue
      const color = css.getPropertyValue(`border-${side}-color`) || css.color
      if (color === 'transparent' || /^rgba\\([^)]*,\\s*0(?:\\.0+)?\\s*\\)$/.test(color)) continue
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
      rect.setAttribute('fill', color)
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
  const faces: Promise<string>[] = []
  const found = new Set<string>()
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
      if (!needed.has(family)) continue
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
      found.add(family)
      const range = style.getPropertyValue('unicode-range')
      faces.push(
        encoded.then(
          (data) =>
            '@font-face{font-family:' +
            JSON.stringify(family) +
            ';src:url("' +
            data +
            '")' +
            (range ? ';unicode-range:' + range : '') +
            '}'
        )
      )
    }
  }
  if (found.size !== needed.size) throw new Error('Some CHTML math font faces are unavailable')
  const style = svg.ownerDocument.createElementNS(ns, 'style')
  style.textContent = (await Promise.all(faces)).join('\n')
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
    clip: node.parentElement?.getAttribute('data-abele-math-clip')?.split(' ').map(Number),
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
    if (glyph.clip) {
      const [x, y, width, height] = glyph.clip
      context.save()
      context.beginPath()
      context.rect(x, y, width, height)
      context.clip()
    }
    context.fillText(glyph.text, glyph.x, glyph.y)
    if (glyph.clip) context.restore()
  }
}
