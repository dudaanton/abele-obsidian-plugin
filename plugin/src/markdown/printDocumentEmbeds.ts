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
import { renderPdf } from './printPdfEmbeds'

async function renderWord(
  app: App,
  file: TFile,
  output: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  signal: AbortSignal
) {
  const [{ readOfficeBytes }, { loadWordBytes }, { wordPageModel }, { default: WordPage }] =
    await Promise.all([
      import('@/ooxml/vaultAdapter'),
      import('@/word/vaultAdapter'),
      import('@/word/pageAdapter'),
      import('@/word/WordPage.vue'),
    ])
  signal.throwIfAborted()
  const bytes = await readOfficeBytes(app, file)
  signal.throwIfAborted()
  const document = await loadWordBytes(bytes)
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
  const work = Array.from(root.querySelectorAll<HTMLElement>('.internal-embed[src]')).map(
    async (embed) => {
      const raw = embedLink(embed)
      const [path, fragment] = raw.split('#', 2)
      const format = /[.](pdf|docx|xlsx|xlsm)$/i.exec(path)?.[1].toLowerCase()
      if (!format || !root.contains(embed)) return
      const file = resolve(path, attachmentSource(root, embed, ctx.sourcePath, resolve))
      const pageMatch = fragment?.match(/^page=([0-9]+)$/)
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
      if (format === 'docx') {
        if (!fragment) await renderWord(app, file, output, ctx, controller.signal)
        return
      }
      if (format === 'xlsx' || format === 'xlsm') {
        if (fragment) return
        const [{ readOfficeBytes }, { loadWorkbookBytes }, { printWorkbook }] = await Promise.all([
          import('@/ooxml/vaultAdapter'),
          import('@/spreadsheet/vaultAdapter'),
          import('./printWorkbook'),
        ])
        controller.signal.throwIfAborted()
        const bytes = await readOfficeBytes(app, file)
        controller.signal.throwIfAborted()
        const book = await loadWorkbookBytes(bytes, true)
        const sheets = root.ownerDocument.win.createDiv('abele-print-workbook')
        await printWorkbook(sheets, book, controller.signal)
        if (!controller.signal.aborted && sheets.childElementCount) output.append(sheets)
        return
      }
      if (fragment && !pageMatch) return
      const pages = root.ownerDocument.win.createDiv()
      await renderPdf(
        app,
        file,
        pages,
        pageMatch ? Number(pageMatch[1]) : undefined,
        controller.signal
      )
      if (!controller.signal.aborted) output.append(...Array.from(pages.children))
    }
  )
  try {
    await waitForPrintWork(root, Promise.allSettled(work))
  } finally {
    controller.abort()
  }
}
