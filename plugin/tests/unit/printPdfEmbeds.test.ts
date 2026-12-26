import { expect, it, vi } from 'vitest'
import 'obsidian'
import { printPdfPages } from '@/markdown/printPdfEmbeds'

it.each([
  [undefined, [1, 2, 3]],
  [2, [2]],
] as const)('renders the requested embedded PDF pages (%s)', async (page, expected) => {
  const root = document.createElement('div')
  const getPage = vi.fn(async (_page: number) => ({
    getViewport: () => ({ width: 100, height: 200 }),
    render: () => ({ promise: Promise.resolve() }),
  }))
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
  const image = vi
    .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue('data:image/jpeg;base64,c2FtcGxl')
  try {
    await printPdfPages(
      root,
      { numPages: 3, getPage },
      'Sample.pdf',
      page,
      new AbortController().signal
    )
    expect(getPage.mock.calls.flat()).toEqual(expected)
    expect(root.querySelectorAll('img')).toHaveLength(expected.length)
    const partial = document.createElement('div')
    getPage.mockImplementationOnce(async () => {
      throw new Error('Sample damaged page')
    })
    await printPdfPages(
      partial,
      { numPages: 3, getPage },
      'Sample.pdf',
      undefined,
      new AbortController().signal,
      { remaining: 2 }
    )
    expect(partial.querySelector('img')?.alt).toBe('Sample.pdf #2')
    expect(partial.textContent).toContain('Sample.pdf #1')
    expect(partial.textContent).toContain('Pages omitted: 1')
  } finally {
    context.mockRestore()
    image.mockRestore()
  }
})

it('cancels a stalled PDF render and frees its canvas on abort', async () => {
  const root = document.body.createDiv()
  const controller = new AbortController()
  const cancelled = vi.fn()
  const cleanup = vi.fn()
  let target: HTMLCanvasElement | undefined
  const getPage = vi.fn(async () => ({
    getViewport: () => ({ width: 100, height: 200 }),
    render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
      target = canvas
      return { promise: new Promise<void>(() => {}), cancel: cancelled }
    },
    cleanup,
  }))
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
  try {
    const printing = printPdfPages(
      root,
      { numPages: 3, getPage },
      'Sample.pdf',
      undefined,
      controller.signal
    )
    await vi.waitFor(() => expect(target?.width).toBeGreaterThan(0))
    controller.abort()
    await Promise.resolve()
    expect(cancelled).toHaveBeenCalledOnce()
    await printing
    expect(target?.width).toBe(0)
    expect(cleanup).toHaveBeenCalledOnce()
    expect(getPage).toHaveBeenCalledOnce()
    expect(root.textContent).toContain('Pages omitted: 3')
  } finally {
    context.mockRestore()
    root.remove()
  }
})
