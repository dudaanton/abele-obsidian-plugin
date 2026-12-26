import { t } from '@/i18n'
import { MarkdownPostProcessorContext, MarkdownRenderChild, MarkdownView } from 'obsidian'
import { parseMapBlock } from '@/helpers/mapConfig'
import { renderMap, type MapHandle } from '@/helpers/mapRender'
import { isPrintMode } from '@/markdown/printMode'
import { printMap } from '@/markdown/printMap'
import { trackPrintTask, waitForPrintWork } from '@/markdown/printReady'
import { GlobalStore } from '@/stores/GlobalStore'

const liveMaps = new WeakMap<Element, { source: string; handle: MapHandle | null }>()

function printMapViewport(el: HTMLElement, source: string, sourcePath: string): void {
  if (!sourcePath || el.closest('.markdown-embed')) return
  const view = GlobalStore.getInstance().app.workspace.getActiveViewOfType(MarkdownView)
  if (view?.file?.path !== sourcePath) return
  const matches = Array.from(view.containerEl.querySelectorAll('.abele-map')).filter(
    (map) => liveMaps.get(map)?.source === source && !map.closest('.markdown-embed')
  )
  if (matches.length !== 1) return
  const handle = liveMaps.get(matches[0])?.handle
  if (!handle?.snapshot) return
  const controller = new AbortController()
  const capture = handle.snapshot(controller.signal).then((picture) => {
    if (controller.signal.aborted || !picture?.src.startsWith('data:image/png;base64,')) return
    const figure = el.ownerDocument.win.createEl('figure', { cls: 'abele-print-map' })
    figure.createEl('img', { attr: { src: picture.src, alt: '' } })
    if (picture.attribution) figure.createEl('figcaption', { text: picture.attribution })
    el.prepend(figure)
  })
  trackPrintTask(
    el,
    waitForPrintWork(el, capture, 1000).finally(() => controller.abort())
  )
}

/**
 * ```abele-map``` — a map in a note.
 *
 * The block is the one way a map is written down, whether a person typed it or an agent put
 * it in a note it was filling in. The chat draws its own maps from tool results, but through
 * the same renderer, so there is one map in the plugin rather than two that drift.
 */
class MapRenderChild extends MarkdownRenderChild {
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

export function registerMapCodeblock(
  registerFn: (
    language: string,
    handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void
  ) => void
): void {
  registerFn('abele-map', (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    const parsed = parseMapBlock(source)

    if ('error' in parsed) {
      el.createDiv({ cls: 'abele-map-error', text: parsed.error })
      return
    }

    if (isPrintMode(el)) {
      printMap(el, parsed)
      printMapViewport(el, source, ctx.sourcePath)
      return
    }
    const container = el.createDiv({ cls: 'abele-map' })
    container.style.height = `${parsed.height}px`

    const live = { source, handle: null as MapHandle | null }
    liveMaps.set(container, live)
    let gone = false

    // The renderer loads MapLibre on demand, so the block can be scrolled out of the note —
    // and unloaded — before the map ever exists. Whichever finishes first wins.
    void renderMap(container, parsed)
      .then((made) => {
        if (gone) made.destroy()
        else live.handle = made
      })
      .catch((error: unknown) => {
        container.remove()
        const message = error instanceof Error ? error.message : t('screens.panels.unknownError')
        el.createDiv({
          cls: 'abele-map-error',
          text: t('screens.panels.mapError', { error: message }),
        })
      })

    ctx.addChild(
      new MapRenderChild(container, () => {
        gone = true
        liveMaps.delete(container)
        live.handle?.destroy()
      })
    )
  })
}
