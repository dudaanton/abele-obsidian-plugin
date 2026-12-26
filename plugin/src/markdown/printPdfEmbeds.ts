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
    getViewport(options: { scale: number }): Viewport
    render(options: {
      canvas: HTMLCanvasElement
      canvasContext: CanvasRenderingContext2D
      viewport: Viewport
    }): { promise: Promise<void> }
  }>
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
  if (page !== undefined && (page < 1 || page > pdf.numPages)) return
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
        const sheet = await pdf.getPage(n)
        if (signal.aborted) return
        const unit = sheet.getViewport({ scale: 1 })
        const viewport = sheet.getViewport({ scale: 1400 / Math.max(unit.width, unit.height) })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        await sheet.render({ canvas, canvasContext, viewport }).promise
        if (signal.aborted) return
        const src = saveImage ? await saveImage(canvas) : canvas.toDataURL('image/jpeg', 0.9)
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
  const destroy = () => {
    void task.destroy().catch(() => {})
  }
  signal.addEventListener('abort', destroy, { once: true })
  try {
    await printPdfPages(output, await task.promise, file.name, page, signal, budget, saveImage)
  } finally {
    signal.removeEventListener('abort', destroy)
    if (!signal.aborted) destroy()
  }
}
