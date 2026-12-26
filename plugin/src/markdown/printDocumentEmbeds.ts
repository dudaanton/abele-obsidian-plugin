import { t } from '@/i18n'
import {
  MarkdownRenderChild,
  type App,
  type TFile,
  type MarkdownPostProcessorContext,
} from 'obsidian'
import { h, nextTick, provide } from 'vue'
import { mountKit } from '@/components/obsidian/mount'
import { PRINT_MODE } from './printMode'
import { attachmentSource, embedLink } from './printAttachments'
import { waitForPrintWork } from './printReady'
import { parsePlaceSubpath } from '@/reader/bookLinks'
import { renderPdf } from './printPdfEmbeds'

function printParserYield(signal: AbortSignal) {
  return async () => {
    signal.throwIfAborted()
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    signal.throwIfAborted()
  }
}

async function renderWord(
  app: App,
  file: TFile,
  output: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  signal: AbortSignal
) {
  const [{ readOfficeBytes }, { openDocx }, { wordPageModel }, { default: WordPage }] =
    await Promise.all([
      import('@/ooxml/vaultAdapter'),
      import('@/word/package'),
      import('@/word/pageAdapter'),
      import('@/word/WordPage.vue'),
    ])
  signal.throwIfAborted()
  const bytes = await readOfficeBytes(app, file)
  signal.throwIfAborted()
  const document = await openDocx(bytes, printParserYield(signal))
  signal.throwIfAborted()
  const model = await wordPageModel(document)
  if (signal.aborted || !model.blocks.length) return
  const owner = new MarkdownRenderChild(output)
  ctx.addChild(owner)
  mountKit(
    output.createDiv(),
    {
      setup() {
        provide(PRINT_MODE, true)
        return () => h(WordPage, { model: { ...model, readOnly: file.name } })
      },
    },
    null,
    { owner }
  )
  await nextTick()
}

export async function printDocumentEmbeds(
  root: HTMLElement,
  app: App,
  ctx: MarkdownPostProcessorContext
): Promise<void> {
  const resolve = (link: string, source: string) =>
    app.metadataCache.getFirstLinkpathDest(link, source)
  const controller = new AbortController()
  const owner = new MarkdownRenderChild(root)
  const urls = new Set<string>()
  let unloaded = false
  const win = root.ownerDocument.defaultView ?? window
  const release = () => {
    unloaded = true
    controller.abort()
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
  }
  win.addEventListener('pagehide', release, { once: true })
  owner.register(() => {
    win.removeEventListener('pagehide', release)
    release()
  })
  const budget = { remaining: 24 }
  let remainingInputBytes = 32 * 1024 * 1024
  const saveImage = async (canvas: HTMLCanvasElement) => {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9)
    )
    if (!blob || unloaded || controller.signal.aborted) throw new Error('Print page unavailable')
    const url = URL.createObjectURL(blob)
    urls.add(url)
    return url
  }
  ctx.addChild(owner)
  const render = async (embed: HTMLElement) => {
    const raw = embedLink(embed)
    const [path, fragment] = raw.split('#', 2)
    const format = /[.](pdf|docx|xlsx|xlsm)$/i.exec(path)?.[1].toLowerCase()
    if (!format || !root.contains(embed)) return
    const file = resolve(path, attachmentSource(root, embed, ctx.sourcePath, resolve))
    const place = parsePlaceSubpath(fragment)
    const page = place && 'page' in place ? place.page : undefined
    const output = root.ownerDocument.win.createDiv(`abele-print-${format}-embed`)
    const target = file ? file.path + raw.slice(path.length) : raw
    output.createEl('a', {
      cls: 'abele-print-attachment',
      text: file?.name ?? (path.split('/').at(-1) || path),
      attr: {
        href: `obsidian://open?vault=${encodeURIComponent(app.vault.getName())}&file=${encodeURIComponent(target)}`,
      },
    })
    embed.replaceWith(output)
    if (!file || file.extension.toLowerCase() !== format) return
    try {
      if (file.stat.size > remainingInputBytes) {
        output.createEl('p', { text: t('pdf.previewIncomplete', { part: file.name }) })
        return
      }
      remainingInputBytes -= file.stat.size
      if (format === 'docx') {
        if (!fragment && budget.remaining > 0) {
          budget.remaining--
          await renderWord(app, file, output, ctx, controller.signal)
        } else if (!fragment) output.createEl('p', { text: t('pdf.documentPreviewOmitted') })
        return
      }
      if (format === 'xlsx' || format === 'xlsm') {
        if (fragment) return
        const [{ readOfficeBytes }, { openXlsx }, { printWorkbook }] = await Promise.all([
          import('@/ooxml/vaultAdapter'),
          import('@/spreadsheet/package'),
          import('./printWorkbook'),
        ])
        controller.signal.throwIfAborted()
        const bytes = await readOfficeBytes(app, file)
        controller.signal.throwIfAborted()
        const book = await openXlsx(bytes, true, printParserYield(controller.signal))
        const sheets = output.createDiv('abele-print-workbook')
        await printWorkbook(sheets, book, controller.signal, budget)
        return
      }
      if (fragment && page === undefined) return
      await renderPdf(app, file, output, page, controller.signal, budget, saveImage)
    } catch (error) {
      if (unloaded) return
      output.createEl('p', { text: t('pdf.previewIncomplete', { part: file.name }) })
      console.debug('Abele: PDF attachment preview failed', error)
    }
  }
  const work = async () => {
    for (const embed of Array.from(root.querySelectorAll<HTMLElement>('.internal-embed[src]'))) {
      if (controller.signal.aborted) break
      try {
        await render(embed)
      } catch (error) {
        if (!controller.signal.aborted) console.debug('Abele: PDF attachment preview failed', error)
      }
    }
  }
  try {
    await waitForPrintWork(root, work(), undefined, controller.signal)
  } finally {
    controller.abort()
  }
}
