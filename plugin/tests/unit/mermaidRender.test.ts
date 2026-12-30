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
      value: () => ({ inverse: () => ({ a: 1 }) }),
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
