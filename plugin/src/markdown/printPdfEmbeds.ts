import { t } from '@/i18n'
import { loadPdfJs, type App, type TFile } from 'obsidian'
import { vaultDisk } from '@/sync/vaultPathLinks'

interface Viewport {
  width: number
  height: number
}

interface PdfPages {
  numPages: number
  getPage(page: number): Promise<{
    cleanup?(): void
    getViewport(options: { scale: number }): Viewport
    render(options: {
      canvas: HTMLCanvasElement
      canvasContext: CanvasRenderingContext2D
      viewport: Viewport
    }): { promise: Promise<void>; cancel?(): void }
  }>
}

async function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop = () => {}
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        stop = () => reject(new Error('PDF rendering was cancelled', { cause: signal.reason }))
        if (signal.aborted) stop()
        else signal.addEventListener('abort', stop, { once: true })
      }),
    ])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

export async function printPdfPages(
  output: HTMLElement,
  pdf: PdfPages,
  name: string,
  page: number | undefined,
  signal: AbortSignal,
  budget = { remaining: Infinity },
  saveImage?: (canvas: HTMLCanvasElement) => Promise<string>
): Promise<void> {
  if (signal.aborted) return
  if (page !== undefined && (!Number.isInteger(page) || page < 1 || page > pdf.numPages)) {
    output.createEl('p', { text: t('pdf.previewIncomplete', { part: `${name} #${page}` }) })
    return
  }
  const canvas = output.ownerDocument.win.createEl('canvas')
  const canvasContext = canvas.getContext('2d')
  if (!canvasContext) return
  const first = page ?? 1
  const last = page ?? pdf.numPages
  let next = first
  const reportInterrupted = () => {
    if (output.isConnected && next <= last)
      output.createEl('p', { text: t('pdf.pagesOmitted', { count: last - next + 1 }) })
  }
  signal.addEventListener('abort', reportInterrupted, { once: true })
  try {
    const omitted = Math.max(0, last - first + 1 - budget.remaining)
    for (; next <= last - omitted; next++) {
      const n = next
      try {
        budget.remaining--
        if (signal.aborted) return
        const sheet = await untilAborted(pdf.getPage(n), signal)
        try {
          if (signal.aborted) return
          const unit = sheet.getViewport({ scale: 1 })
          const viewport = sheet.getViewport({ scale: 1400 / Math.max(unit.width, unit.height) })
          canvas.width = Math.ceil(viewport.width)
          canvas.height = Math.ceil(viewport.height)
          const render = sheet.render({ canvas, canvasContext, viewport })
          const cancel = () => render.cancel?.()
          signal.addEventListener('abort', cancel, { once: true })
          try {
            await untilAborted(render.promise, signal)
          } finally {
            signal.removeEventListener('abort', cancel)
          }
        } finally {
          sheet.cleanup?.()
        }
        if (signal.aborted) return
        const src = saveImage
          ? await untilAborted(saveImage(canvas), signal)
          : canvas.toDataURL('image/jpeg', 0.9)
        if (signal.aborted) return
        output.createEl('img', {
          attr: { src, alt: `${name} #${n}` },
        })
      } catch {
        if (signal.aborted) return
        output.createEl('p', { text: t('pdf.previewIncomplete', { part: `${name} #${n}` }) })
      }
    }
    if (omitted) output.createEl('p', { text: t('pdf.pagesOmitted', { count: omitted }) })
  } finally {
    signal.removeEventListener('abort', reportInterrupted)
    canvas.width = canvas.height = 0
  }
}

export async function renderPdf(
  app: App,
  file: TFile,
  output: HTMLElement,
  page: number | undefined,
  signal: AbortSignal,
  budget: { remaining: number },
  saveImage: (canvas: HTMLCanvasElement) => Promise<string>
) {
  if (file.stat.size > 24 * 1024 * 1024) throw new Error('PDF exceeds preview input limit')
  const [lib, { pdfDataUrls }] = await Promise.all([loadPdfJs(), import('@/reader/pdfBook')])
  if (signal.aborted) return
  const data = await vaultDisk(app.vault).readBinary(file.path)
  if (signal.aborted) return
  const task = lib.getDocument({
    data: new Uint8Array(data),
    ...pdfDataUrls(lib.GlobalWorkerOptions?.workerSrc),
    isEvalSupported: false,
    enableXfa: false,
    enableScripting: false,
  })
  let closing: Promise<void> | undefined
  const destroy = (): Promise<void> =>
    (closing ??= Promise.resolve()
      .then(() => task.destroy())
      .catch(() => {}))
  const requestDestroy = () => {
    void destroy()
  }
  signal.addEventListener('abort', requestDestroy, { once: true })
  try {
    const pdf = await untilAborted<PdfPages>(task.promise, signal)
    await printPdfPages(output, pdf, file.name, page, signal, budget, saveImage)
  } finally {
    signal.removeEventListener('abort', requestDestroy)
    // Cancellation stops waiting for shutdown. Preserve any error from rendering.
    await untilAborted(destroy(), signal).catch(() => {})
  }
}
