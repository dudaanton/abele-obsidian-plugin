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
  signal: AbortSignal
): Promise<void> {
  if (page !== undefined && (page < 1 || page > pdf.numPages)) return
  const canvas = output.ownerDocument.win.createEl('canvas')
  const canvasContext = canvas.getContext('2d')
  if (!canvasContext) return
  try {
    for (let n = page ?? 1; n <= (page ?? pdf.numPages); n++) {
      if (signal.aborted) return
      const sheet = await pdf.getPage(n)
      if (signal.aborted) return
      const unit = sheet.getViewport({ scale: 1 })
      const viewport = sheet.getViewport({ scale: 1400 / Math.max(unit.width, unit.height) })
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await sheet.render({ canvas, canvasContext, viewport }).promise
      if (signal.aborted) return
      output.createEl('img', {
        attr: { src: canvas.toDataURL('image/jpeg', 0.9), alt: `${name} #${n}` },
      })
    }
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function renderPdf(
  app: App,
  file: TFile,
  output: HTMLElement,
  page: number | undefined,
  signal: AbortSignal
) {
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
    await printPdfPages(output, await task.promise, file.name, page, signal)
  } finally {
    signal.removeEventListener('abort', destroy)
    if (!signal.aborted) destroy()
  }
}
