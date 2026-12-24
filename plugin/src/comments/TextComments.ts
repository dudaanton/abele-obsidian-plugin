import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { viewDocument } from '@/helpers/viewDocument'
import { MarkdownView, Notice, Platform, SuggestModal, TFile, type App } from 'obsidian'
import { ChatStorage } from '@/ai/ChatStorage'
import {
  markerOf,
  newCommentId,
  parseMarkers,
  resolveQuote,
  stripMarkers,
} from '@/editor/commentMarkers'
import {
  dispatchCommentsChanged,
  type CommentInfo,
  type CommentInfoSource,
} from '@/editor/CommentPlugin'
import TextCommentDialog from '@/components/TextCommentDialog.vue'
import { mountKit } from '@/components/obsidian/mount'
import type { CommentSelection } from './service'
import { TextCommentService, type ThreadSnapshot } from './service'
import { VaultCommentRepository, vaultCommentDocuments } from './vaultRepository'

/** Vault/reactivity adapter; the core service remains usable without Obsidian or AI. */
export class TextComments implements CommentInfoSource {
  readonly repository: VaultCommentRepository
  readonly service: TextCommentService
  private readonly cache = new Map<string, ThreadSnapshot | null>()
  private readonly human = new Set<string>()
  private readonly loading = new Map<string, Promise<void>>()
  private readonly notes = new Set<string>()
  private readonly generations = new Map<string, number>()
  private readonly errors = new Set<string>()
  private readonly dialogs = new Map<() => void, Document>()
  private readonly closed = new WeakSet<Document>()
  private dead = false
  /** What was pressed last, so a thread opened from its mark stands by that mark. */
  private pressed: Element | null = null
  private readonly documents = new Set<Document>()

  listen(doc: Document) {
    this.closed.delete(doc)
    this.documents.add(doc)
    doc.addEventListener('pointerdown', this.onPress, true)
  }

  unlisten(doc: Document) {
    this.closed.add(doc)
    for (const [close, owner] of this.dialogs) if (owner === doc) close()
    if (!this.documents.delete(doc)) return
    doc.removeEventListener('pointerdown', this.onPress, true)
    if (this.pressed?.ownerDocument === doc) this.pressed = null
  }

  readonly onPress = (e: PointerEvent) => {
    const target = e.target as Node | null
    this.pressed = target?.instanceOf(Element) ? target : null
  }

  constructor(readonly app: App) {
    this.repository = new VaultCommentRepository(app, () => ChatStorage.commentsFolder())
    this.service = new TextCommentService(
      this.repository,
      vaultCommentDocuments(app),
      () => new Date().toISOString(),
      newCommentId
    )
  }
  get(id: string): CommentInfo | undefined {
    if (!this.human.has(id)) return undefined
    const saved = this.cache.get(id)
    return {
      kind: 'human',
      quote: saved?.thread.anchor.quote,
      appearance: saved?.thread.appearance,
      state: this.errors.has(id) ? 'error' : 'idle',
      open: false,
      messages: saved?.thread.entries.length ?? 0,
    }
  }
  private readonly hasFile = (id: string): boolean =>
    this.app.vault.getAbstractFileByPath(this.repository.path(id)) instanceof TFile
  touch(note: string, ids: string[]): void {
    this.notes.add(note)
    for (const id of ids) {
      if (this.cache.has(id) || this.loading.has(id)) continue
      const generation = this.generations.get(id) ?? 0
      if (this.hasFile(id)) this.human.add(id)
      const task = this.repository
        .read(id)
        .then((saved) => {
          if (this.dead || generation !== (this.generations.get(id) ?? 0)) return
          this.cache.set(id, saved)
          if (saved) this.human.add(id)
          if (this.human.has(id)) dispatchCommentsChanged(note)
        })
        .catch((error) => {
          if (this.dead || generation !== (this.generations.get(id) ?? 0)) return
          this.cache.set(id, null)
          this.errors.add(id)
          console.error('[Abele] Could not read text comment', error)
          dispatchCommentsChanged(note)
        })
        .finally(() => {
          if (this.loading.get(id) === task) this.loading.delete(id)
        })
      this.loading.set(id, task)
    }
  }
  invalidate(id?: string): void {
    if (id) {
      this.generations.set(id, (this.generations.get(id) ?? 0) + 1)
      this.cache.delete(id)
      this.loading.delete(id)
      this.errors.delete(id)
    } else {
      for (const key of new Set([...this.cache.keys(), ...this.loading.keys()]))
        this.generations.set(key, (this.generations.get(key) ?? 0) + 1)
      this.cache.clear()
      this.loading.clear()
      this.errors.clear()
    }
    for (const note of this.notes) dispatchCommentsChanged(note)
  }
  followRename(oldPath: string, newPath: string): void {
    for (const note of [...this.notes]) {
      if (note !== oldPath && !note.startsWith(oldPath + '/')) continue
      this.notes.delete(note)
      this.notes.add(newPath + note.slice(oldPath.length))
    }
    this.invalidate()
  }
  async flushNote(note: string): Promise<void> {
    const saves: Promise<void>[] = []
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === note)
        saves.push(leaf.view.save())
    })
    await Promise.all(saves)
  }
  async open(ids: string[]): Promise<void> {
    const origin = this.origin()
    try {
      const threads = (await Promise.all(ids.map((id) => this.repository.read(id)))).filter(
        (saved): saved is ThreadSnapshot => !!saved
      )
      if (this.dead || this.closed.has(origin.doc)) return
      if (!threads.length) {
        new Notice(t('screens.commentAnchor.missing'))
        return
      }
      if (threads.length > 1) {
        if (origin.doc !== viewDocument()) return
        const show = (saved: ThreadSnapshot) => this.show({ origin, initial: saved })
        new (class extends SuggestModal<ThreadSnapshot> {
          getSuggestions() {
            return threads
          }
          renderSuggestion(saved: ThreadSnapshot, el: HTMLElement) {
            el.textContent = saved.thread.anchor.quote
          }
          onChooseSuggestion(saved: ThreadSnapshot) {
            void show(saved)
          }
        })(this.app).open()
        return
      }
      await this.show({ origin, initial: threads[0] })
    } catch (error) {
      new Notice(errorWords(error))
    }
  }
  async add(selection: CommentSelection, beforeWrite: () => Promise<void>): Promise<void> {
    const origin = this.origin()
    // Another entry on the same passage belongs to its existing thread, not another token.
    const markers = parseMarkers(selection.source, this.hasFile)
    for (const marker of markers) {
      if (marker.from < selection.from || marker.from > selection.to) continue
      for (const id of marker.ids) {
        const saved = await this.repository.read(id)
        if (
          saved &&
          saved.thread.anchor.note === selection.note &&
          resolveQuote(selection.source, marker, saved.thread.anchor.quote)?.from === selection.from
        ) {
          await this.show({ origin, initial: saved, beforeWrite })
          return
        }
      }
    }
    const linked = new Set(markers.flatMap((marker) => marker.ids))
    const quote = stripMarkers(selection.source.slice(selection.from, selection.to))
    for (const id of await this.repository.ids()) {
      if (linked.has(id)) continue
      let saved: ThreadSnapshot | null
      try {
        saved = await this.repository.read(id)
      } catch {
        continue
      }
      if (saved?.thread.anchor.note === selection.note && saved.thread.anchor.quote === quote) {
        await this.show({ origin, initial: saved, selection, beforeWrite })
        return
      }
    }
    await this.show({ origin, selection, beforeWrite })
  }
  private origin() {
    const doc = viewDocument()
    return { doc, anchor: this.anchor(doc) }
  }
  async show({
    origin: { doc, anchor } = this.origin(),
    ...options
  }: {
    origin?: ReturnType<TextComments['origin']>
    initial?: ThreadSnapshot
    selection?: CommentSelection
    beforeWrite?: () => Promise<void>
  }): Promise<void> {
    if (this.dead || this.closed.has(doc)) return
    const initial = options.initial
    let unresolved = false
    let orphan = false
    if (initial) {
      const file = this.app.vault.getAbstractFileByPath(initial.thread.anchor.note)
      const text = file instanceof TFile ? await this.app.vault.read(file) : ''
      if (this.dead || this.closed.has(doc)) return
      const marker = markerOf(text, initial.thread.id)
      orphan = !marker
      unresolved = !marker || !resolveQuote(text, marker, initial.thread.anchor.quote)
    }
    // A modal opens in the active window. Never send a stale request to a different one.
    if (!anchor && doc !== viewDocument()) return
    const host = doc.body.createDiv()
    const close = () => {
      if (!this.dialogs.delete(close)) return
      vue.unmount()
    }
    const note = initial?.thread.anchor.note ?? options.selection?.note ?? ''
    this.dialogs.set(close, doc)
    const vue = mountKit(
      host,
      TextCommentDialog,
      {
        service: this.service,
        ...options,
        unresolved,
        orphan,
        anchor,
        beforeWrite: options.beforeWrite ?? (() => this.flushNote(note)),
        changed: (saved: ThreadSnapshot | null) => {
          const id = saved?.thread.id ?? initial?.thread.id
          if (id) this.invalidate(id)
          dispatchCommentsChanged(note)
        },
        onClose: close,
      },
      { remove: true }
    )
  }
  /** Where the passage is: the selected words, else the mark that was pressed; a phone has
   * no place beside it and opens the sheet. The card lines up with the start of the text. */
  private anchor(
    doc: Document
  ): { doc: Document; left: number; top: number; bottom: number } | undefined {
    if (Platform.isPhone) return undefined
    const selection = doc.getSelection()
    const range = selection && !selection.isCollapsed ? selection.getRangeAt(0) : null
    const rects = range ? Array.from(range.getClientRects()) : []
    const pressed =
      this.pressed?.ownerDocument === doc
        ? this.pressed.closest('.abele-comment-marker, mark, .cm-line, p, li')
        : null
    const box =
      rects.length > 0
        ? { top: rects[0].top, bottom: rects[rects.length - 1].bottom }
        : pressed?.getBoundingClientRect()
    if (!box || (box.top === 0 && box.bottom === 0)) return undefined
    const node = range?.startContainer ?? pressed
    const line = (node?.instanceOf(Element) ? node : node?.parentElement)?.closest(
      '.cm-content, .markdown-preview-sizer, .markdown-rendered'
    )
    const left = line?.getBoundingClientRect().left ?? rects[0]?.left ?? 0
    return { doc, left, top: box.top, bottom: box.bottom }
  }
  destroy(): void {
    this.dead = true
    for (const doc of this.documents) this.unlisten(doc)
    for (const close of this.dialogs.keys()) close()
    this.cache.clear()
    this.notes.clear()
    this.loading.clear()
  }
}
