import { MarkdownRenderChild, MarkdownView, type MarkdownPostProcessorContext } from 'obsidian'
import AgentView from '@/components/chat/AgentView.vue'
import { mountKit } from '@/components/obsidian/mount'
import { VIEW_LANGUAGE } from '@/views/agentView'
import { cleanViewHtml } from '@/views/agentView'
import { isPrintMode } from '@/markdown/printMode'
import { GlobalStore } from '@/stores/GlobalStore'

const viewSources = new WeakMap<Element, string>()

function currentViewHtml(el: HTMLElement, source: string, sourcePath: string): string | undefined {
  if (!sourcePath || el.closest('.markdown-embed')) return
  const view = GlobalStore.getInstance().app.workspace.getActiveViewOfType(MarkdownView)
  if (view?.file?.path !== sourcePath) return
  const matches = Array.from(view.containerEl.querySelectorAll('.abele-note-html-view')).filter(
    (block) => viewSources.get(block) === source && !block.closest('.markdown-embed')
  )
  if (matches.length !== 1) return
  const frame = matches[0].querySelector<HTMLIFrameElement>('iframe.abele-agent-view__frame')
  return frame?.contentDocument?.body.innerHTML.trim() || undefined
}

/**
 * ```abele-view``` — a view an agent wrote in HTML, in its answer or in a note it filled in. One
 * renderer for both, so a view copied from the chat into a note looks the same there.
 */
class ViewRenderChild extends MarkdownRenderChild {
  constructor(
    el: HTMLElement,
    private readonly dispose: () => void
  ) {
    super(el)
  }

  onunload(): void {
    this.dispose()
  }
}

export function registerViewCodeblock(
  registerFn: (
    language: string,
    handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void
  ) => void
): void {
  registerFn(VIEW_LANGUAGE, (source, el, ctx) => {
    if (isPrintMode(el)) {
      el.classList.add('abele-print-view')
      const current = currentViewHtml(el, source, ctx.sourcePath)
      const parsed = new DOMParser().parseFromString(cleanViewHtml(current ?? source), 'text/html')
      for (const details of Array.from(parsed.body.querySelectorAll('details'))) details.open = true
      for (const item of Array.from(parsed.body.querySelectorAll<HTMLElement>('[style]'))) {
        const { overflow, overflowY } = item.style
        if (
          (overflowY || overflow)
            .split(' ')
            .some((value) => ['auto', 'scroll', 'hidden', 'clip'].includes(value))
        )
          item.style.removeProperty('height')
      }
      for (const plate of Array.from(
        parsed.body.querySelectorAll('.picture.is-missing[role="img"]')
      ))
        plate.textContent = plate.getAttribute('aria-label')
      if (!parsed.body.textContent?.trim() && !parsed.body.querySelector('img, table, hr')) {
        el.replaceChildren()
        el.createEl('pre').createEl('code', { text: source })
        return
      }
      el.replaceChildren(
        ...Array.from(parsed.body.childNodes).map((node) => el.ownerDocument.importNode(node, true))
      )
      return
    }
    const host = el.createDiv({ cls: 'abele-note-html-view' })
    viewSources.set(host, source)
    const mounted = mountKit(host, AgentView, { html: source })
    ctx.addChild(
      new ViewRenderChild(el, () => {
        viewSources.delete(host)
        mounted.unmount()
      })
    )
  })
}
