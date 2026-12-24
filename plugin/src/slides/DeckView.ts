import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import {
  EditableFileView,
  Notice,
  Platform,
  Scope,
  setIcon,
  type TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from 'obsidian'
import { DeckViewer } from './core/DeckViewer'
import { DeckFollower } from './core/DeckFollower'
import { parseDeck } from './core/markdown'
import { noteDeckSource, noteMedia, noteRenderer } from './adapter'
import { liveRenderer } from './liveAdapter'
import { DECK_VIEW_TYPE, sourceLeaves } from './opening'
import { desktopFullscreen, leaveWindowFullscreen } from './fullscreen'
import { mobilePresentation } from './mobilePresentation'
import { Presentation } from './core/Presentation'
import { PresenterView } from './core/PresenterView'
import type { Deck } from './core/model'
import { addFileChatAction } from '@/commands/fileChatAction'

// Runtime-only bootstraps: a new audience leaf must not activate slide zero during file loading.
const audienceBootstraps = new WeakSet<WorkspaceLeaf>()

/** Read-only file adapter: only the source editor writes, never the viewer's preview buffer. */
export class DeckView extends EditableFileView {
  viewer: DeckViewer | null = null
  presenter: PresenterView | null = null
  show: Presentation | null = null
  private audience: DeckView | null = null
  private starting: Promise<void> | null = null
  private readonly follower: DeckFollower
  private updateTimer = 0
  private lastSource: string | null = null
  private positioning = 0

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.scope = new Scope(this.app.scope)
    // Let the viewer receive its own keys instead of the app's arrow/space shortcuts.
    for (const key of [
      'ArrowRight',
      'ArrowLeft',
      'ArrowDown',
      'ArrowUp',
      'PageDown',
      'PageUp',
      'Home',
      'End',
      ' ',
      'Escape',
    ])
      this.scope.register([], key, (event) => {
        if (this.presenter) this.presenter.handleKey(event)
        else this.viewer?.handleKey(event)
        if (
          !event.defaultPrevented &&
          event.key === 'Escape' &&
          leaveWindowFullscreen(this.contentEl)
        ) {
          event.preventDefault()
          event.stopPropagation()
        }
        return event.defaultPrevented ? false : undefined
      })
    this.follower = new DeckFollower(
      noteDeckSource(this.app, () => this.file),
      (deck) => {
        this.lastSource = null
        this.applyDeck(deck)
      }
    )
    this.register(() => this.follower.stop())
    this.registerEvent(
      this.app.workspace.on('editor-change', (editor, view) => {
        if (!this.file || view.file?.path !== this.file.path) return
        this.follower.invalidate()
        window.clearTimeout(this.updateTimer)
        this.updateTimer = window.setTimeout(() => this.preview(editor.getValue()), 120)
      })
    )
    this.register(() => window.clearTimeout(this.updateTimer))
  }

  getViewType(): string {
    return DECK_VIEW_TYPE
  }
  getDisplayText(): string {
    return this.file?.basename ?? t('streamC.5d5ee15775006a81')
  }
  getIcon(): string {
    return 'presentation'
  }
  canAcceptExtension(_extension: string): boolean {
    // A deck is selected by presentationFileOpening per file, never by extension alone.
    // Otherwise Obsidian reuses this renderer for ordinary notes linked from the chat,
    // explorer or another note, and even for explicitly requested Markdown source editing.
    return false
  }

  private clear(): void {
    this.show?.end()
    this.follower.invalidate()
    window.clearTimeout(this.updateTimer)
    this.viewer?.destroy()
    this.viewer = null
    this.lastSource = null
  }

  async onOpen(): Promise<void> {
    await super.onOpen()
    addFileChatAction(this)
    this.ensureViewer()
    if (!Platform.isMobile) return
    // The body overlay outlives its tab's DOM visibility. Release it when navigation
    // leaves this view, not only when Obsidian eventually unloads the file or tab.
    const end = () => {
      this.show?.end()
      this.viewer?.exitPresenting()
    }
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (leaf !== this.leaf) end()
      })
    )
    this.registerEvent(
      this.app.workspace.on('layout-change', () => {
        if (
          this.leaf.view !== this ||
          !this.containerEl.isConnected ||
          this.containerEl.offsetParent === null
        )
          end()
      })
    )
  }
  async onClose(): Promise<void> {
    this.follower.stop()
    this.clear()
    await super.onClose()
  }
  async onLoadFile(file: TFile): Promise<void> {
    this.file = file
    this.ensureViewer()
    await this.follower.refresh()
    await this.viewer?.ready
  }
  async onUnloadFile(file: TFile): Promise<void> {
    this.clear()
    await super.onUnloadFile(file)
  }

  private preview(data: string): void {
    if (!this.viewer || data === this.lastSource) return
    this.follower.replace(parseDeck(data))
    this.lastSource = data
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), slide: this.viewer?.index ?? 0 }
  }
  async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
    const position = typeof state.slide === 'number'
    if (position) {
      this.positioning++
      this.viewer?.suspendMedia(true)
    }
    try {
      // FileView loads the file before applying state. New viewers also inherit this pause
      // so no earlier slide can run or ask consent while the requested position is pending.
      await super.setState(state, result)
      if (position) await this.viewer?.go(state.slide as number)
    } finally {
      if (position && --this.positioning === 0 && !audienceBootstraps.has(this.leaf) && !this.show)
        this.viewer?.suspendMedia(false)
    }
  }

  private ensureViewer(): void {
    if (this.viewer) return
    this.contentEl.classList.add('abele-deck-tab')
    this.viewer = new DeckViewer(
      this.contentEl,
      liveRenderer(
        this.app,
        () => this.file?.path ?? '',
        noteRenderer(this.app, () => this.file?.path ?? '')
      ),
      noteMedia(this.app, () => this.file?.path ?? ''),
      {
        fullscreen: !Platform.isMobile,
        fullscreenHost: desktopFullscreen(this.contentEl),
        keyboardHost: (handle) => {
          // An overlay no longer belongs to the leaf whose scope Obsidian activates.
          // Push a scope explicitly so its earlier window hotkey listener routes to us.
          const scope = new Scope(this.app.scope)
          const doc = this.viewer?.root.ownerDocument ?? this.contentEl.ownerDocument
          scope.register(null, null, (event) => {
            if ((event.target as Node | null)?.ownerDocument !== doc) return
            handle(event)
            return event.defaultPrevented ? false : undefined
          })
          // Audience and presenter can live in different windows. Only the focused
          // window owns the overlay scope; other windows retain their leaf shortcuts.
          let active = false
          const enter = () => {
            if (active) return
            active = true
            this.app.keymap.pushScope(scope)
          }
          const leave = () => {
            if (!active) return
            active = false
            this.app.keymap.popScope(scope)
          }
          const win = doc.defaultView
          win?.addEventListener('focus', enter)
          win?.addEventListener('blur', leave)
          if (doc.hasFocus()) enter()
          return () => {
            win?.removeEventListener('focus', enter)
            win?.removeEventListener('blur', leave)
            leave()
          }
        },
        presentationHost: Platform.isMobile
          ? mobilePresentation(this.contentEl.ownerDocument.defaultView)
          : undefined,
        onExit: () => this.show?.end(),
        onNotes: () => {
          if (Platform.isMobile) void this.startPresenter()
        },
        icon: setIcon,
      }
    )
    if (audienceBootstraps.has(this.leaf) || this.positioning > 0) this.viewer.suspendMedia(true)
    this.viewer
      .button(t('streamC.a95eb1424971b166'), () => void this.startPresenter(), 'presentation')
      .classList.add('abele-deck-presenter-action')
    this.viewer
      .button(t('streamC.8bd49b656a35b091'), () => void this.edit(false), 'code-2')
      .classList.add('abele-deck-editor-action')
    this.viewer
      .button(t('streamC.a8d62d0179b99467'), () => void this.edit(true), 'columns-2')
      .classList.add('abele-deck-editor-action')
  }

  private applyDeck(deck: Deck): void {
    void this.viewer?.setDeck(deck)
    void this.presenter?.setDeck(deck)
    if (this.presenter) this.audience?.follower.replace(deck)
  }

  /** Desktop uses an app-owned popout; mobile keeps a local full-window presenter. */
  startPresenter(): Promise<void> {
    if (this.starting !== null) return this.starting
    if (this.show || !this.viewer?.model || !this.file) {
      this.presenter?.root.focus()
      return Promise.resolve()
    }
    const pending = this.openPresenter()
    this.starting = pending
    void pending.finally(() => {
      if (this.starting === pending) this.starting = null
    })
    return pending
  }

  private async openPresenter(): Promise<void> {
    const viewer = this.viewer
    const deck = viewer.model
    const file = this.file
    viewer.exitPresenting()
    const show = new Presentation(deck.slides.length, viewer.index)
    this.show = show
    viewer.follow(show)
    viewer.suspendMedia(true)
    viewer.root.hidden = true
    this.presenter = new PresenterView(
      this.contentEl,
      show,
      liveRenderer(
        this.app,
        () => this.file?.path ?? '',
        noteRenderer(this.app, () => this.file?.path ?? '')
      ),
      noteMedia(this.app, () => this.file?.path ?? ''),
      Platform.isMobile
    )
    let popout: WorkspaceLeaf | null = null
    const doc = this.contentEl.ownerDocument
    const end = () => show.end()
    doc.defaultView?.addEventListener('beforeunload', end)
    show.onEnd(() => {
      doc.defaultView?.removeEventListener('beforeunload', end)
      this.show = null
      this.presenter?.destroy()
      this.presenter = null
      this.audience = null
      viewer.unfollow()
      viewer.root.hidden = false
      viewer.suspendMedia(false)
      popout?.detach()
      viewer.root.focus()
    })
    try {
      await this.presenter.setDeck(deck)
      if (show.ended || Platform.isMobile) return
      popout = this.app.workspace.openPopoutLeaf()
      audienceBootstraps.add(popout)
      try {
        await popout.setViewState({
          type: DECK_VIEW_TYPE,
          state: { file: file.path },
          active: true,
        })
      } finally {
        audienceBootstraps.delete(popout)
      }
      if (show.ended) {
        popout.detach()
        return
      }
      const audience = popout.view
      if (!(audience instanceof DeckView) || !audience.viewer)
        throw new Error(t('screens.tabs.audienceFailed'))
      this.audience = audience
      audience.show = show
      audience.viewer.follow(show)
      audience.viewer.root.classList.add('abele-deck-audience')
      audience.viewer.button(
        t('streamC.c461dbb2bab7d8bc'),
        () => void audience.viewer?.present(true)
      )
      const audienceDoc = audience.contentEl.ownerDocument
      audienceDoc.defaultView?.addEventListener('beforeunload', end)
      show.onEnd(() => {
        audienceDoc.defaultView?.removeEventListener('beforeunload', end)
        audience.show = null
        audience.viewer?.exitPresenting()
      })
      await audience.viewer.setDeck(deck)
      if (show.ended) return
      audience.viewer.suspendMedia(false)
      await audience.viewer.present(false)
      if (!show.ended) {
        this.app.workspace.setActiveLeaf(this.leaf, { focus: true })
        this.presenter?.root.focus()
      }
    } catch (error) {
      show.end()
      new Notice(
        t('streamC.f0f0032c562542dc', {
          v1: errorWords(error),
        })
      )
    }
  }

  private async edit(beside: boolean): Promise<void> {
    if (!this.file) return
    const target = beside ? this.app.workspace.createLeafBySplit(this.leaf, 'vertical') : this.leaf
    sourceLeaves.add(target)
    await target.setViewState({
      type: 'markdown',
      state: { file: this.file.path, mode: 'source' },
      active: true,
    })
  }
}
