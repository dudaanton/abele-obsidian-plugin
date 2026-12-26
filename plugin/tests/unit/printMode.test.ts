import 'obsidian'
import { afterEach, expect, it, vi } from 'vitest'
import { isPrintMode, markPrintRoot, printStyleScope } from '@/markdown/printMode'

afterEach(() => document.body.replaceChildren())

it.each(['workspace', 'app-container'])('ignores a note print class inside %s', (cls) => {
  const workspace = document.body.appendChild(document.createElement('div'))
  workspace.className = cls
  const note = workspace.appendChild(document.createElement('div'))
  note.className = 'print'
  expect(isPrintMode(note.appendChild(document.createElement('p')))).toBe(false)
})

it('recognizes a print root directly under its own document body through nested print classes', () => {
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  expect(isPrintMode(root)).toBe(true)
  const child = root.appendChild(document.createElement('p'))
  expect(isPrintMode(child)).toBe(true)
  child.className = 'print'
  expect(isPrintMode(child)).toBe(true)
  root.remove()
  expect(isPrintMode(root)).toBe(false)
})

it('keeps explicitly trusted detached render containers in print mode', () => {
  const detached = document.createElement('div')
  detached.className = 'print'
  const child = detached.appendChild(document.createElement('p'))
  expect(isPrintMode(child)).toBe(false)
  markPrintRoot(detached)
  expect(isPrintMode(detached)).toBe(true)
  expect(isPrintMode(child)).toBe(true)
  detached.classList.remove('print')
  expect(isPrintMode(child)).toBe(true)
  expect(isPrintMode(document.createElement('div'))).toBe(false)
})

it.each(['workspace', 'app-container'])(
  'rejects an export-shaped root that is itself %s',
  (cls) => {
    const root = document.body.appendChild(document.createElement('div'))
    root.className = `print ${cls}`
    expect(isPrintMode(root)).toBe(false)
  }
)

it('resolves the page palette for detached print content and nested overrides', () => {
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  const detached = document.createElement('div')
  markPrintRoot(detached)
  expect(printStyleScope(detached)).toBe(root)
  expect(printStyleScope(root.appendChild(document.createElement('div')))).toBe(root)
  expect(printStyleScope(document.body)).toBeUndefined()
})

it.each([
  ['secondary', true],
  ['code', true],
  [undefined, false],
] as const)(
  'normalizes dark %s print surfaces while preserving an already light theme',
  (dark, expected) => {
    const root = document.body.createDiv('print')
    const compute = vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (element) =>
        ({
          backgroundColor:
            dark && (element as HTMLElement).dataset.surface === dark
              ? 'rgb(24, 24, 24)'
              : 'rgb(250, 250, 250)',
        }) as CSSStyleDeclaration
    )
    try {
      expect(printStyleScope(root)).toBe(root)
      expect(root.classList.contains('abele-print-light-palette')).toBe(expected)
      expect(root.querySelector('.abele-print-palette-swatch')).toBeNull()
    } finally {
      compute.mockRestore()
    }
  }
)

it.each([false, true])('uses rendered channels for modern CSS colors (dark=%s)', (dark) => {
  const root = document.body.createDiv('print')
  const compute = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    backgroundColor: dark ? 'oklch(0.2 0 0)' : 'color(srgb 0.98 0.98 0.98)',
  } as CSSStyleDeclaration)
  const tone = dark ? 22 : 250
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([tone, tone, tone, 255]) }),
  } as never)
  try {
    printStyleScope(root)
    expect(root.classList.contains('abele-print-light-palette')).toBe(dark)
  } finally {
    compute.mockRestore()
    getContext.mockRestore()
  }
})
