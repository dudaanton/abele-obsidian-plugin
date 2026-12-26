import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import {
  FileView,
  MarkdownRenderChild,
  MarkdownView,
  TFile,
  type App,
  type MarkdownPostProcessorContext,
  type Plugin,
} from 'obsidian'
import { ViewPlugin, type EditorView } from '@codemirror/view'
import { editorInfoField } from 'obsidian'
import type { StlViewer } from './viewer'
import { isPrintMode } from '@/markdown/printMode'
import { trackPrintTask, waitForPrintWork } from '@/markdown/printReady'
import './stl.css'

export const STL_VIEW_TYPE = 'abele-stl'
type ViewerFactory = (
  app: App,
  file: TFile,
  host: HTMLElement,
  status: HTMLElement,
  signal?: AbortSignal
) => Promise<StlViewer>
const createStlViewer: ViewerFactory = async (...args) =>
  (await import('./viewer')).createStlViewer(...args)
const claimed = new WeakSet<HTMLElement>()
const active = new Set<StlSurface>()
const waiting: StlSurface[] = []
const MAX_CONTEXTS = 8

export function pendingStlSurfaces(): number {
  return waiting.length
}

function startWaiting(): void {
  while (active.size < MAX_CONTEXTS && waiting.length) {
    const next = waiting.shift()
    if (next.isVisible() && !active.has(next)) next.activate()
  }
}

/** Visibility controls both creation and prompt disposal of the WebGL context. */
export class StlSurface {
  private observer: IntersectionObserver | null = null
  private viewer: StlViewer | null = null
  private generation = 0
  private visible = false
  private abort: AbortController | null = null
  readonly status: HTMLElement
  readonly stage: HTMLElement
  constructor(
    private readonly app: App,
    private readonly file: TFile,
    readonly host: HTMLElement,
    private readonly create: ViewerFactory = createStlViewer
  ) {
    host.addClass('abele-stl')
    this.stage = host.createDiv({ cls: 'abele-stl-stage' })
    this.status = host.createDiv({ cls: 'abele-stl-status', attr: { role: 'status' } })
  }
  start(): void {
    const Observer = this.host.ownerDocument.defaultView?.IntersectionObserver
    if (!Observer) {
      this.show(true)
      return
    }
    this.observer = new Observer(([entry]) => this.show(Boolean(entry?.isIntersecting)), {
      rootMargin: '100px',
    })
    this.observer.observe(this.host)
  }
  show(visible: boolean): void {
    if (visible === this.visible) return
    this.visible = visible
    const generation = ++this.generation
    if (!visible) {
      const queued = waiting.indexOf(this)
      if (queued !== -1) waiting.splice(queued, 1)
      this.abort?.abort()
      this.abort = null
      this.viewer?.dispose()
      this.viewer = null
      this.stage.empty()
      this.status.setText('')
      if (active.delete(this)) startWaiting()
      return
    }
    if (active.size >= MAX_CONTEXTS) {
      this.status.setText(t('screens.stl.waiting'))
      if (!waiting.includes(this)) waiting.push(this)
      return
    }
    this.activate(generation)
  }
  isVisible(): boolean {
    return this.visible
  }
  snapshot(file: TFile): string | undefined {
    if (this.file.path === file.path) return this.viewer?.snapshot?.()
  }
  activate(generation = this.generation): void {
    active.add(this)
    this.abort = new AbortController()
    void this.create(this.app, this.file, this.stage, this.status, this.abort.signal)
      .then((viewer) => {
        if (generation !== this.generation) viewer.dispose()
        else if (viewer.failed) {
          active.delete(this)
          startWaiting()
        } else this.viewer = viewer
      })
      .catch((error) => {
        if (generation !== this.generation) return
        this.status.setText(t('screens.stl.failed', { reason: saidWords(String(error)) }))
        active.delete(this)
        startWaiting()
      })
  }
  dispose(): void {
    this.observer?.disconnect()
    this.show(false)
    this.host.empty()
  }
}

export class StlFileView extends FileView {
  private surface: StlSurface | null = null
  getViewType(): string {
    return STL_VIEW_TYPE
  }
  getDisplayText(): string {
    return this.file?.name ?? t('screens.tabs.model')
  }
  getIcon(): string {
    return 'box'
  }
  async onLoadFile(file: TFile): Promise<void> {
    this.surface?.dispose()
    this.contentEl.empty()
    this.surface = new StlSurface(this.app, file, this.contentEl)
    this.surface.start()
  }
  async onUnloadFile(): Promise<void> {
    this.surface?.dispose()
    this.surface = null
  }
}

function embeddedStl(app: App, embed: HTMLElement, sourcePath: string): TFile | null {
  const link = (embed.getAttribute('src') ?? '').split('#')[0].split('|')[0]
  const file = app.metadataCache.getFirstLinkpathDest(link, sourcePath)
  return file instanceof TFile && ['stl', '3mf'].includes(file.extension.toLowerCase())
    ? file
    : null
}

export class StlEmbed extends MarkdownRenderChild {
  private surface: StlSurface | null = null
  private box: HTMLElement
  constructor(
    private readonly app: App,
    private readonly embed: HTMLElement,
    private readonly file: TFile
  ) {
    super(embed)
    claimed.add(embed)
    this.box = embed.ownerDocument.win.createDiv()
    this.box.className = 'abele-stl-embed'
    const pointers = new Map<number, { x: number; y: number }>()
    let dragged = false
    this.box.addEventListener(
      'pointerdown',
      (event) => {
        if (!pointers.size) dragged = false
        else dragged = true
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      },
      true
    )
    const track = (event: PointerEvent) => {
      const start = pointers.get(event.pointerId)
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) dragged = true
    }
    this.box.addEventListener('pointermove', track, true)
    this.box.addEventListener(
      'pointerup',
      (event) => {
        track(event)
        pointers.delete(event.pointerId)
      },
      true
    )
    this.box.addEventListener(
      'pointercancel',
      (event) => {
        dragged = true
        pointers.delete(event.pointerId)
      },
      true
    )
    // Let controls handle input first, then keep it out of the embed's link and editor.
    for (const type of ['pointerdown', 'mousedown', 'touchstart']) {
      this.box.addEventListener(type, (event) => event.stopPropagation())
    }
    for (const type of ['click', 'auxclick', 'dblclick'] as const) {
      this.box.addEventListener(type, (event) => {
        const opening = event.metaKey || event.ctrlKey || event.button === 1
        const control = (event.target as Element).closest('button')
        if (type !== 'dblclick' && opening && !dragged && !control) return
        event.stopPropagation()
        event.preventDefault()
      })
    }
  }
  onload(): void {
    this.embed.addClass('abele-stl-embed-source', 'is-loaded')
    const width = Number(
      this.embed.getAttribute('width') ||
        /\|(\d+)$/.exec(this.embed.getAttribute('src') ?? '')?.[1] ||
        this.embed.getAttribute('alt')
    )
    if (Number.isFinite(width) && width > 0) this.box.style.width = `${Math.min(width, 2000)}px`
    this.embed.replaceChildren(this.box)
    this.surface = new StlSurface(this.app, this.file, this.box)
    this.surface.start()
  }
  onunload(): void {
    this.surface?.dispose()
    this.surface = null
    this.box.remove()
    this.embed.removeClass('abele-stl-embed-source')
    claimed.delete(this.embed)
  }
}

function currentModelPicture(app: App, embed: HTMLElement, file: TFile, sourcePath: string) {
  const view = app.workspace.getActiveViewOfType(MarkdownView)
  if (view?.file?.path !== sourcePath || embed.parentElement?.closest('.markdown-embed')) return
  const src = embed.getAttribute('src')
  const models = Array.from(
    view.containerEl.querySelectorAll('.abele-stl-embed-source[src]')
  ).filter(
    (model) => model.getAttribute('src') === src && !model.parentElement?.closest('.markdown-embed')
  )
  if (models.length !== 1) return
  const surface = Array.from(active).find((candidate) => models[0].contains(candidate.host))
  try {
    return surface?.snapshot(file)
  } catch (error) {
    console.debug('Abele: current model viewport could not be captured', error)
  }
}

function printModel(app: App, embed: HTMLElement, file: TFile, ctx: MarkdownPostProcessorContext) {
  const owner = new MarkdownRenderChild(embed)
  const abort = new AbortController()
  claimed.add(embed)
  owner.register(() => {
    abort.abort()
    claimed.delete(embed)
  })
  ctx.addChild(owner)
  embed.replaceChildren()
  embed.classList.add('is-loaded', 'abele-print-model')
  const href = `obsidian://open?vault=${encodeURIComponent(app.vault.getName())}&file=${encodeURIComponent(file.path)}`
  embed.createEl('a', { text: file.name, attr: { href } })
  const current = currentModelPicture(app, embed, file, ctx.sourcePath)
  if (current?.startsWith('data:image/png;base64,')) {
    embed.createEl('img', { attr: { src: current, alt: file.name } })
    return
  }
  const stage = embed.ownerDocument.win.createDiv()
  const status = embed.ownerDocument.win.createDiv()
  const snapshot = createStlViewer(app, file, stage, status, abort.signal).then(async (viewer) => {
    try {
      if (viewer.texturesReady !== undefined)
        await waitForPrintWork(embed, viewer.texturesReady, 3000)
      if (abort.signal.aborted || viewer.failed) return
      const picture = viewer.snapshot?.({ width: 640, height: 420 })
      if (picture?.startsWith('data:image/png;base64,'))
        embed.createEl('img', { attr: { src: picture, alt: file.name } })
    } finally {
      viewer.dispose()
    }
  })
  trackPrintTask(
    embed,
    waitForPrintWork(embed, snapshot, 10_000).finally(() => abort.abort())
  )
}

export function stlEmbedProcessor(app: App) {
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
    const embeds = el.matches('.internal-embed[src]')
      ? [el]
      : Array.from(el.querySelectorAll<HTMLElement>('.internal-embed[src]'))
    for (const embed of embeds) {
      if (claimed.has(embed)) continue
      const file = embeddedStl(app, embed, ctx.sourcePath)
      if (!file) continue
      if (isPrintMode(embed)) printModel(app, embed, file, ctx)
      else ctx.addChild(new StlEmbed(app, embed, file))
    }
  }
}

function stlEmbedsInEditor(app: App, source: (view: EditorView) => string) {
  return (view: EditorView) => {
    const shown = new Map<HTMLElement, StlEmbed>()
    let frame = 0
    const scan = () => {
      frame = 0
      for (const [el, embed] of shown) {
        if (view.contentDOM.contains(el)) continue
        embed.unload()
        shown.delete(el)
      }
      for (const el of Array.from(
        view.contentDOM.querySelectorAll<HTMLElement>('.internal-embed[src]')
      )) {
        if (
          claimed.has(el) ||
          shown.has(el) ||
          el.parentElement?.closest('.cm-embed-block, .callout')
        )
          continue
        const file = embeddedStl(app, el, source(view))
        if (!file) continue
        const embed = new StlEmbed(app, el, file)
        embed.load()
        shown.set(el, embed)
      }
    }
    const schedule = () => {
      if (!frame) frame = view.dom.win.requestAnimationFrame(scan)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(view.contentDOM, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    })
    schedule()
    return {
      update: schedule,
      destroy: () => {
        observer.disconnect()
        if (frame) view.dom.win.cancelAnimationFrame(frame)
        for (const embed of shown.values()) embed.unload()
        shown.clear()
      },
    }
  }
}

export function registerStl(plugin: Plugin): void {
  plugin.registerView(STL_VIEW_TYPE, (leaf) => new StlFileView(leaf))
  // Mapping extensions and installing processors refresh open files and editors.
  const timer = window.setTimeout(() => {
    if (
      typeof plugin.registerExtensions !== 'function' ||
      typeof plugin.registerMarkdownPostProcessor !== 'function' ||
      typeof plugin.registerEditorExtension !== 'function'
    )
      return
    plugin.registerExtensions(['stl', '3mf'], STL_VIEW_TYPE)
    plugin.registerMarkdownPostProcessor(stlEmbedProcessor(plugin.app))
    plugin.registerEditorExtension(
      ViewPlugin.define(
        stlEmbedsInEditor(
          plugin.app,
          (view) => view.state.field(editorInfoField, false)?.file?.path ?? ''
        )
      )
    )
  }, 1000)
  plugin.register(() => window.clearTimeout(timer))
}
