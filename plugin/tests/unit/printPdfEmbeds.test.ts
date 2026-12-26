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
