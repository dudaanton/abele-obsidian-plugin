import { MarkdownRenderChild, type MarkdownPostProcessorContext } from 'obsidian'
import { h, nextTick, provide, reactive } from 'vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { mountKit } from '@/components/obsidian/mount'
import { isPrintMode, PRINT_MODE, PRINT_TASKS } from './printMode'
import { printReady, trackPrintTask, waitForPrintWork } from './printReady'
import { GlobalStore } from '@/stores/GlobalStore'
import { renderPrintBases } from '@/bases/PrintView'
import { printAttachmentLinks } from './printAttachments'
import { printDocumentEmbeds } from './printDocumentEmbeds'

const handled = new WeakSet<HTMLElement>()

/** Export renders the entire note once, with no source sections or editor widgets. */
export async function printNoteChrome(
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext
): Promise<void> {
  if (
    !isPrintMode(el) ||
    !el.parentElement?.classList.contains('print') ||
    !el.matches('.markdown-rendered') ||
    handled.has(el)
  )
    return
  handled.add(el)
  // The host can render the export under a dark workspace. Scope light theme variables to it.
  el.parentElement.classList.add('theme-light')
  // The host appends our returned promise only after this function returns. Snapshot its
  // existing processor promises now, so the final pass never waits on itself.
  const pending =
    (ctx as MarkdownPostProcessorContext & { promises?: Promise<unknown>[] }).promises?.slice() ??
    []
  await waitForPrintWork(el, Promise.allSettled(pending))
  await Promise.allSettled([renderPrintBases(el)])
  if (AbeleConfig.getInstance().pdfIncludeHeaderFooter) {
    const controller = new AbortController()
    try {
      await waitForPrintWork(el, renderChrome(el, ctx, controller))
    } catch (error) {
      console.debug('Abele: PDF header or footer could not be rendered', error)
    } finally {
      // The export can proceed even if an entity is still loading. Prevent a late mount.
      controller.abort()
    }
  }
  const { app } = GlobalStore.getInstance()
  await printDocumentEmbeds(el, app, ctx)
  await printReady(el)
  printAttachmentLinks(el, ctx.sourcePath, app.vault.getName(), (link, source) =>
    app.metadataCache.getFirstLinkpathDest(link, source)
  )
}

async function renderChrome(
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  controller: AbortController
): Promise<void> {
  const [{ Header }, { Footer }, { default: HeaderView }, { default: FooterView }] =
    await Promise.all([
      import('@/entities/Header'),
      import('@/entities/Footer'),
      import('@/components/Header.vue'),
      import('@/components/Footer.vue'),
    ])
  if (controller.signal.aborted) return
  const header = reactive(new Header({ id: 'pdf-header', filePath: ctx.sourcePath }))
  const footer = reactive(new Footer({ id: 'pdf-footer', filePath: ctx.sourcePath }))
  const owner = new MarkdownRenderChild(el)
  owner.register(() => {
    controller.abort()
    header.cleanup()
    footer.cleanup()
  })
  ctx.addChild(owner)
  await Promise.all([header.load(), footer.load()])
  if (controller.signal.aborted) return
  const relations = footer.noteRelations
  await Promise.all(
    [
      ...relations.notes.values(),
      ...relations.tasks.values(),
      ...relations.logs.values(),
      ...relations.transactions.values(),
      ...relations.timeEntries.values(),
    ].map((entry) => entry.load())
  )
  if (controller.signal.aborted) return
  for (const [component, props, position] of [
    [HeaderView, { header }, 'header'],
    [FooterView, { footer }, 'footer'],
  ] as const) {
    const host = el.ownerDocument.win.createDiv()
    host.className = `abele-print-chrome abele-print-${position}`
    if (position === 'header') el.prepend(host)
    else el.append(host)
    mountKit(
      host,
      {
        setup() {
          provide(PRINT_MODE, true)
          provide(PRINT_TASKS, (task) => trackPrintTask(host, task))
          return () => h(component, props)
        },
      },
      null,
      { owner }
    )
    if (position === 'header') {
      const { app } = GlobalStore.getInstance()
      const file = app.vault.getFileByPath(ctx.sourcePath)
      const metadata = file && app.metadataCache.getFileCache(file)?.frontmatter
      if (metadata?.type === 'task') {
        const list = host.appendChild(el.ownerDocument.win.createEl('dl'))
        const config = AbeleConfig.getInstance()
        for (const key of new Set([
          'date',
          'dateTime',
          'due',
          'dueTime',
          'completed',
          'recurrence',
          config.taskPriorityProperty || 'priority',
          config.taskLabelProperty || 'labels',
        ])) {
          if (metadata[key] === undefined) continue
          list.appendChild(el.ownerDocument.win.createEl('dt')).textContent = key
          list.appendChild(el.ownerDocument.win.createEl('dd')).textContent = String(metadata[key])
        }
      }
    }
  }
  await nextTick()
}
