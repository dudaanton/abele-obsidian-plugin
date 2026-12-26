import { expect, it, vi } from 'vitest'
import { loadPdfJs, type App, type TFile } from 'obsidian'
import { printPdfPages, renderPdf } from '@/markdown/printPdfEmbeds'

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  loadPdfJs: vi.fn(),
}))
vi.mock('@/sync/vaultPathLinks', () => ({
  vaultDisk: () => ({ readBinary: async () => new ArrayBuffer(0) }),
}))
vi.mock('@/reader/pdfBook', () => ({ pdfDataUrls: () => ({}) }))

it.each([false, true])('waits for worker teardown (cancel=%s)', async (cancel) => {
  let resolveClose: () => void = () => {}
  const close = new Promise<void>((resolve) => {
    resolveClose = resolve
  })
  const destroy = vi.fn(() => close)
  vi.mocked(loadPdfJs).mockResolvedValue({
    getDocument: () => ({ promise: Promise.resolve({ numPages: 0 }), destroy }),
  } as never)
  const controller = new AbortController()
  const settled = vi.fn()
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
  try {
    const printing = renderPdf(
      { vault: {} } as App,
      { name: 'Sample.pdf', path: 'Sample.pdf', stat: { size: 0 } } as TFile,
      document.createElement('div'),
      undefined,
      controller.signal,
      { remaining: 1 },
      async () => ''
    ).then(settled)
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce())
    expect(settled).not.toHaveBeenCalled()
    if (cancel) controller.abort()
    else resolveClose()
    await printing
    expect(destroy).toHaveBeenCalledOnce()
  } finally {
    resolveClose()
    controller.abort()
    context.mockRestore()
  }
})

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

it('identifies an out-of-range linked page without starting a render', async () => {
  const root = document.createElement('div')
  const getPage = vi.fn()
  const budget = { remaining: 2 }
  await printPdfPages(
    root,
    { numPages: 3, getPage },
    'Sample.pdf',
    4,
    new AbortController().signal,
    budget
  )
  expect(root.textContent).toContain('Preview incomplete: Sample.pdf #4')
  expect(getPage).not.toHaveBeenCalled()
  expect(budget.remaining).toBe(2)
})
