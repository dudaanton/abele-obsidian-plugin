/**
 * Drawing a diagram with pele, once per source and theme.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderDiagram, placeDiagram, clearDiagramCache } from '@/mermaid/renderMermaid'

beforeEach(() => clearDiagramCache())

describe('renderDiagram', () => {
  it('draws the source with the theme asked for and measures it', async () => {
    const result = await renderDiagram('flowchart LR\n A --> B', 'dark')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.width).toBeGreaterThan(0)
    expect(result.height).toBeGreaterThan(0)
    expect(result.svg).toContain('--pele-bg')
  })

  it('draws a source once per theme, however often it is asked for', async () => {
    const first = renderDiagram('pie', 'light')
    expect(renderDiagram('pie', 'light')).toBe(first)
    await first
    expect(renderDiagram('pie', 'light')).toBe(first)
    expect(renderDiagram('pie', 'dark')).not.toBe(first)
  })

  it('returns what pele says is wrong with the source', async () => {
    const result = await renderDiagram('flowchart LR\n A[broken', 'light')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.line).toBeGreaterThan(0)
    expect(result.column).toBeGreaterThan(0)
    expect(result.error).toContain(result.snippet)
    expect(result.error).toContain('^')
  })

  it('leaves no scratch DOM when parsing fails', async () => {
    await renderDiagram('bad', 'light')
    expect(document.body.querySelector('[id^="abele-pele"]')).toBeNull()
  })
})

describe('placeDiagram', () => {
  it('puts a copy of the drawing in the element at its natural size, ids of its own', async () => {
    const result = await renderDiagram('flowchart LR\n A --> B', 'light')
    if (!result.ok) throw new Error('expected a drawing')
    // Pele uses paths for simple arrows; exercise references too for diagrams with SVG defs.
    result.svg = `<svg style="fill:var(--pele-fg)"><defs><marker id="${result.renderId}-arrow"/></defs><path marker-end="url(#${result.renderId}-arrow)"/></svg>`
    const a = document.createElement('div')
    const b = document.createElement('div')
    const first = placeDiagram(a, result)
    const second = placeDiagram(b, result)

    expect(first.getAttribute('width')).toBe(String(result.width))
    expect(first.getAttribute('height')).toBe(String(result.height))
    expect(first.getAttribute('style')).toContain('--pele-fg')
    // Two copies on one page must not share ids, or one's arrowheads vanish with the other.
    expect(first.id).not.toBe(second.id)
    const ids = new Set(Array.from(first.querySelectorAll('[id]'), (node) => node.id))
    expect(Array.from(second.querySelectorAll('[id]')).some((node) => ids.has(node.id))).toBe(false)
    const marker = first.querySelector('[marker-end]')?.getAttribute('marker-end')
    expect(marker).toContain(first.id)
  })

  it('turns a node marked as an internal link into a link to that note', async () => {
    const result = await renderDiagram('flowchart LR\nA[Some note]\nclass A internal-link', 'light')
    if (!result.ok) throw new Error('expected a drawing')
    const svg = placeDiagram(document.createElement('div'), result)
    const link = svg.querySelector('a.internal-link')
    expect(link?.getAttribute('href')).toBe('Some note')
    expect(link?.textContent).toBe('Some note')
  })
})

describe('svgMarkup', () => {
  it('loads a sized plain SVG first on WebKit when the drawing contains HTML', async () => {
    const { exportSvgPicture, svgMarkup } = await import('@/mermaid/diagramExport')
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.append(document.createElementNS(ns, 'foreignObject'))
    Object.defineProperty(svg, 'getScreenCTM', {
      value: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    })
    const images: string[] = []
    class ImageStub {
      onload?: () => void
      set src(url: string) {
        images.push(decodeURIComponent(url.split(',')[1]))
        queueMicrotask(() => this.onload?.())
      }
    }
    const canvas = {
      ownerDocument: document,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (callback: BlobCallback) => callback(new Blob(['picture'])),
    }
    const originalWindow = Object.getOwnPropertyDescriptor(document, 'win')
    Object.defineProperty(document, 'win', {
      configurable: true,
      value: {
        navigator: { userAgent: 'iPhone AppleWebKit' },
        DOMParser,
        DOMMatrix: class {
          inverse() {
            return { a: 1 }
          }
        },
        XMLSerializer,
        Image: ImageStub,
        createEl: () => canvas,
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
        setTimeout,
        clearTimeout,
      },
    })
    try {
      await exportSvgPicture(svg, { width: 120, height: 80 }, document.body, svgMarkup(svg))
      expect(images).toHaveLength(1)
      expect(images[0]).toContain('width="120"')
      expect(images[0]).toContain('height="80"')
      expect(images[0]).not.toContain('foreignObject')
      expect(canvas).toMatchObject({ width: 0, height: 0 })
    } finally {
      if (originalWindow) Object.defineProperty(document, 'win', originalWindow)
      else Reflect.deleteProperty(document, 'win')
    }
  })
  it('rebuilds text inside a foreignObject in the diagram SVG', async () => {
    const { appendDrawingText } = await import('@/mermaid/diagramExport')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const foreign = document.createElementNS(svg.namespaceURI, 'foreignObject')
    const label = document.createElement('div')
    label.textContent = 'Sample'
    foreign.append(label)
    svg.append(foreign)
    const output = svg.cloneNode(false) as SVGSVGElement
    const range = document.createRange()
    range.getBoundingClientRect = () => new DOMRect(10, 20, 40, 15)
    const mock = vi.spyOn(document, 'createRange').mockReturnValue(range)
    const originalWindow = Object.getOwnPropertyDescriptor(document, 'win')
    Object.defineProperty(document, 'win', { configurable: true, value: window })
    try {
      appendDrawingText(output, svg.firstElementChild!, {
        transformPoint: (point: DOMPointInit) => point,
      } as DOMMatrix)
      expect(output.querySelector('text')?.textContent).toBe('Sample')
    } finally {
      mock.mockRestore()
      if (originalWindow) Object.defineProperty(document, 'win', originalWindow)
      else Reflect.deleteProperty(document, 'win')
    }
  })
  it('freezes the current theme variables for a standalone export', async () => {
    const { svgMarkup } = await import('@/mermaid/diagramExport')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const host = document.createElement('div')
    host.style.setProperty('--pele-fg', 'rgb(12, 34, 56)')
    host.appendChild(svg)
    document.body.appendChild(host)
    // happy-dom does not inherit custom properties on SVG as browsers do.
    const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (name: string) => host.style.getPropertyValue(name),
    } as CSSStyleDeclaration)
    const markup = svgMarkup(svg)
    style.mockRestore()
    expect(markup).toContain('--pele-fg: rgb(12, 34, 56)')
    host.remove()
  })
  it('is a standalone file with the font written in, safe inside an attribute', async () => {
    const { svgMarkup } = await import('@/mermaid/diagramExport')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('style', 'font-family: var(--font-mermaid)')
    const markup = svgMarkup(svg as SVGSVGElement, '"Inter", sans-serif')
    expect(markup).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(markup).toContain(`font-family: 'Inter', sans-serif`)
    expect(markup).not.toContain('var(--font-mermaid)')
  })
})

it('embeds only the math font faces used by the exported glyphs', async () => {
  const { embedMathFonts } = await import('@/mermaid/chtmlExport')
  const sheet = document.createElement('style')
  sheet.textContent = [
    '@font-face{font-family:MJXTEX-I;src:url("data:font/woff2;base64,dXNlZA==")}',
    '@font-face{font-family:MJXTEX-B;src:url("data:font/woff2;base64,dW51c2Vk")}',
  ].join('\n')
  document.head.append(sheet)
  const output = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const glyph = output.ownerDocument.createElementNS(output.namespaceURI, 'text')
  glyph.setAttribute('data-abele-math-font', 'MJXTEX-I')
  output.append(glyph)
  try {
    await embedMathFonts(output, document)
    expect(output.querySelector('style')?.textContent).toContain('dXNlZA==')
    expect(output.querySelector('style')?.textContent).not.toContain('dW51c2Vk')
    expect(glyph.hasAttribute('data-abele-math-font')).toBe(false)
  } finally {
    sheet.remove()
  }
})

it('exports CHTML fraction, superscript, and root glyphs with their rules', async () => {
  const { appendChtmlMath, paintMathGlyphs } = await import('@/mermaid/chtmlExport')
  const label = document.createElement('div')
  const add = (parent: Element, tag: string) => {
    const node = document.createElement(tag)
    parent.append(node)
    return node
  }
  const math = add(label, 'mjx-container')
  math.setAttribute('jax', 'CHTML')
  const layout = add(math, 'mjx-math')
  const root = add(layout, 'mjx-msqrt')
  const surd = add(root, 'mjx-surd')
  const superscript = add(root, 'mjx-msup')
  const sum = add(layout, 'mjx-msubsup')
  const fraction = add(layout, 'mjx-mfrac')
  const brackets = add(layout, 'mjx-stretchy-v')
  const extender = add(brackets, 'mjx-ext')
  const entries = [
    [surd, 'mjx-c', '√'],
    [superscript, 'mjx-c', '𝑥'],
    [superscript, 'mjx-c', '2'],
    [sum, 'mjx-c', '∑'],
    [sum, 'mjx-c', '1'],
    [sum, 'mjx-c', 'n'],
    [fraction, 'mjx-c', 'a'],
    [fraction, 'mjx-c', 'b'],
    [brackets, 'mjx-beg', '⎛'],
    [extender, 'mjx-spacer', '⎜\n⎜'],
    [brackets, 'mjx-end', '⎝'],
  ] as const
  const glyphs = entries.map(([parent, tag, value], index) => {
    const glyph = add(parent, tag)
    if (index !== 2) glyph.textContent = value
    return glyph
  })
  brackets.insertBefore(glyphs[8], extender)
  extender.getBoundingClientRect = () => new DOMRect(118, 0, 10, 57)
  const rules = [add(fraction, 'mjx-line'), add(root, 'mjx-box')]
  for (const [i, glyph] of glyphs.entries())
    glyph.getBoundingClientRect = () =>
      new DOMRect(10 + i * 12, 20 - i * 2, 10, i === 8 || i === 10 ? 0 : 12)
  for (const rule of rules) rule.getBoundingClientRect = () => new DOMRect(10, 35, 40, 2)
  const output = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const original = Object.getOwnPropertyDescriptor(document, 'win')
  Object.defineProperty(document, 'win', { configurable: true, value: window })
  const createEl = Object.getOwnPropertyDescriptor(window, 'createEl')
  Object.defineProperty(window, 'createEl', {
    configurable: true,
    value: (tag: string) => document.createElement(tag),
  })
  const nativeRange = document.createRange.bind(document)
  const ranges = vi.spyOn(document, 'createRange').mockImplementation(() => {
    const range = nativeRange()
    range.getClientRects = () => {
      const index = glyphs.indexOf(range.startContainer.parentElement as HTMLElement)
      const row = range.startOffset ? 1 : 0
      return [
        new DOMRect(10 + index * 12, 18.5 - index * 2 + row * 8.43, 10, 23),
      ] as unknown as DOMRectList
    }
    return range
  })
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: () => ({ fontBoundingBoxAscent: 11.5, fontBoundingBoxDescent: 11.5 }),
  } as unknown as CanvasRenderingContext2D)
  const computed = vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (element, pseudo) =>
      ({
        content: pseudo && element === glyphs[2] ? '"2"' : 'none',
        fontFamily: element === glyphs[2] ? 'MJXZERO, MJXTEX-I' : 'MJX-TEX-ZERO, MJX-TEX-N',
        fontSize: '12px',
        clipPath:
          element === extender
            ? 'polygon(-15px 0px, calc(100% + 15px) 0px, calc(100% + 15px) 100%, -15px 100%) padding-box'
            : 'none',
        borderTopWidth: element === extender ? '26.5px' : '0px',
        paddingTop: '10px',
        paddingBottom: '2px',
        color: 'black',
        getPropertyValue: (key: string) =>
          rules.includes(element as HTMLElement) && key.startsWith('border-top')
            ? key.endsWith('width')
              ? '1px'
              : 'solid'
            : '',
      }) as CSSStyleDeclaration
  )
  try {
    appendChtmlMath(output, label, { c: 0, d: 1, transformPoint: (p: DOMPoint) => p } as DOMMatrix)
    expect(Array.from(output.querySelectorAll('text'), (glyph) => glyph.textContent)).toEqual(
      entries.flatMap(([, , value]) => value.split('\n'))
    )
    expect(output.querySelectorAll('rect')).toHaveLength(2)
    expect(output.querySelector('[data-abele-math-clip]')?.getAttribute('viewBox')).toBe(
      '103 26.5 40 30.5'
    )
    expect(output.querySelector('text')?.getAttribute('font-family')).toBe('MJX-TEX-N')
    expect(output.querySelectorAll('text')[1].getAttribute('y')).toBe('28')
    const fillText = vi.fn()
    const load = vi.fn().mockResolvedValue([{}])
    await paintMathGlyphs(
      output,
      { fonts: { load } } as unknown as Document,
      {
        fillText,
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
      } as unknown as CanvasRenderingContext2D
    )
    expect(load).toHaveBeenCalledWith('12px "MJXTEX-I"', '2')
    expect(fillText.mock.calls).toEqual(
      entries.flatMap(([, , value], index) => {
        const lines = value.split('\n')
        return lines.map((line, row) => [line, 10 + index * 12, 30 - index * 2 + row * 8.43])
      })
    )
    const sheet = document.createElement('style')
    sheet.textContent = ['MJX-TEX-N', 'MJXTEX-I']
      .map(
        (family) =>
          '@font-face{font-family:' + family + ';src:url("data:font/woff2;base64,dXNlZA==")}'
      )
      .join('')
    document.head.append(sheet)
    try {
      const { embedMathFonts } = await import('@/mermaid/chtmlExport')
      await embedMathFonts(output, document)
      expect(output.querySelector('style')?.textContent).toContain('MJX-TEX-N')
      expect(output.querySelector('style')?.textContent).toContain('MJXTEX-I')
    } finally {
      sheet.remove()
    }
  } finally {
    if (createEl) Object.defineProperty(window, 'createEl', createEl)
    else Reflect.deleteProperty(window, 'createEl')
    ranges.mockRestore()
    canvas.mockRestore()
    computed.mockRestore()
    if (original) Object.defineProperty(document, 'win', original)
    else Reflect.deleteProperty(document, 'win')
  }
})
