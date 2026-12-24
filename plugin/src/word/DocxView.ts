import { workspaceTab } from '../helpers/workspaceTab'
import { t } from '@/i18n'
import { errorWords, saidWords } from '@/i18n/saidWords'
import {
  FileView,
  Notice,
  Platform,
  TFile,
  type Plugin,
  type Tasks,
  type WorkspaceLeaf,
} from 'obsidian'
import { h, nextTick, shallowReactive, type VNode } from 'vue'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import { applyWordEdit, type WordEdit } from './edit'
import { readOfficeBytes } from '@/ooxml/vaultAdapter'
import { sameBytes } from '@/ooxml/write'
import { loadWordBytes, vaultWordResources, writeWordChange } from './vaultAdapter'
import type { WordPackage } from './package'
import { wordPageModel } from './pageAdapter'
import {
  allParagraphs,
  type WordDraft,
  type WordPageModel,
  type WordSaveState,
  type WordUnsaved,
} from './pageModel'
import { movedByEdit } from './movedParagraphs'
import { placeDrafts } from './readAgain'
import { noticeWithActions } from '@/components/obsidian/notice'
import { pageControlsTitle } from './controlsTitle'
import { insertSize, linkAsk, pictureSize } from './pageDialogs'
import { WordPicturePicker, isPicture } from './WordPicturePicker'
import Modal from '@/components/obsidian/Modal.vue'
import WordPage from './WordPage.vue'
import WordDetails from './WordDetails.vue'
import WordLinkPrompt from './WordLinkPrompt.vue'
import './word.css'

export const DOCX_VIEW_TYPE = 'abele-word'
interface WordPageHandle {
  leave(): void
  stay(left: WordEdit[][]): void
  unsaved(): WordUnsaved[]
  drafts(): WordDraft[]
  restore(words: WordDraft[]): void
}
/** What the page asks for with these it keeps until it is in the document, and gives back as `unsaved`. */
const KEPT_BY_PAGE: readonly WordEdit['operation'][] = [
  'replace',
  'insert',
  'paragraph_split',
  'paragraph_add',
]
export class DocxView extends FileView {
  document: WordPackage | null = null
  paragraph = 1
  private token = 0
  private editing = false
  private saving = false
  private externalChange = false
  /** The file is being let go: what was typed is on its way to it, and nothing reloads the page. */
  private closing = false
  /** Let go of for good, not only saved because the app may be about to go. */
  private unloading = false
  private vue: KitMount | null = null
  private page: WordPageHandle | null = null
  /** Why a change the page keeps nothing of was not saved while the file was being closed. */
  private lost = ''
  private controls: KitMount | null = null
  /** Closes the window open over the page, if one is. */
  private closeDialog: (() => void) | null = null
  private pending: Promise<void> = Promise.resolve()
  private abort = new AbortController()
  /** What each edit saved since the document was read did to the paragraphs' numbers. */
  private moves: ((paragraph: number) => number | null)[] = []
  private state = shallowReactive<{
    model: WordPageModel
    save: WordSaveState
    /** The file is no longer the version shown: it refuses every edit until it is read again. */
    outdated?: boolean
    /** Where the last saved edit moved the paragraphs of the page before it. */
    moved?: (paragraph: number) => number | null
  }>({
    model: { blocks: [], styles: [] },
    save: { state: 'idle' },
  })
  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile) void this.onDocumentModified(file)
      })
    )
    this.registerEvent(this.app.workspace.on('quit', (tasks) => this.onQuit(tasks)))
  }
  /** Quitting saves what is typed, as closing the tab does; the page works on if the app stays. */
  onQuit(tasks: Tasks): void {
    if (!this.document || this.closing) return
    tasks.add(async () => {
      const token = this.token
      const left = await this.saveBeforeClosing()
      // The page draws the last save before it is given back what is missing from it.
      await nextTick()
      if (token !== this.token || this.unloading) return
      this.closing = false
      this.lost = ''
      this.page?.stay(left.map(({ edits, since }) => this.moveEdits(edits, since)))
      if (this.externalChange && this.file) void this.onDocumentModified(this.file)
    })
  }
  /** Reloads the page for a change from outside; the page's own save, told of late, is not one. */
  async onDocumentModified(file: TFile): Promise<void> {
    if (file.path !== this.file?.path || this.saving || this.closing) return
    if (this.editing) {
      this.externalChange = true
      return
    }
    this.externalChange = false
    const token = this.token
    // A change queued by the same gesture is saved first, and is then the page's own.
    await this.pending
    if (token !== this.token) return
    const bytes = await readOfficeBytes(this.app, file).catch((): null => null)
    if (token !== this.token || this.saving || this.closing) return
    if (this.editing) {
      this.externalChange = true
      return
    }
    if (bytes && this.document && sameBytes(this.document.original, bytes)) return
    // Words that are not in the file yet would go with the page: it stays until they are.
    await nextTick()
    if (token !== this.token || this.saving || this.closing) return
    if (this.editing || this.page?.unsaved().length) {
      this.externalChange = true
      return
    }
    await this.onLoadFile(file)
  }
  getViewType() {
    return DOCX_VIEW_TYPE
  }
  getDisplayText() {
    return this.file?.name ?? t('streamC.10eea543983323e9')
  }
  getIcon() {
    return 'file-text'
  }
  private unmountPage(): void {
    this.vue?.unmount()
    this.vue = null
  }
  async onLoadFile(file: TFile): Promise<void> {
    const token = ++this.token
    this.abort?.abort()
    this.abort = new AbortController()
    this.saving = false
    this.closing = false
    this.unloading = false
    this.controls?.unmount()
    this.controls = null
    this.closeDialog = null
    this.unmountPage()
    this.document = null
    this.editing = false
    this.externalChange = false
    this.pending = Promise.resolve()
    this.moves = []
    this.lost = ''
    this.contentEl.empty()
    this.contentEl.addClass('abele-word')
    const status = this.contentEl.createDiv({
      text: t('streamC.fe5d6e07fa36eb22'),
      cls: 'abele-word-status',
      attr: { role: 'status' },
    })
    try {
      const doc = await loadWordBytes(await readOfficeBytes(this.app, file))
      if (token !== this.token) return
      this.document = doc
      await this.showDocument(doc, token)
      if (token === this.token) status.remove()
    } catch (error) {
      if (token !== this.token) return
      this.unmountPage()
      this.contentEl.empty()
      status.setText(
        `${this.document ? t('streamC.37449b696f21432e') : t('streamC.640c27da57faef42')}: ${errorWords(error)}`
      )
      this.contentEl.appendChild(status)
      if (this.document) {
        const text = this.contentEl.createDiv({ cls: 'abele-word-text' })
        for (const p of this.document.paragraphs)
          text.createDiv({ text: p.text, cls: 'abele-word-paragraph' })
      }
    }
  }
  async onUnloadFile(): Promise<void> {
    this.unloading = true
    await this.saveBeforeClosing()
    ++this.token
    this.abort.abort()
    this.controls?.unmount()
    this.controls = null
    this.closeDialog = null
    this.unmountPage()
    this.document = null
    this.contentEl.empty()
  }
  /** The open paragraph, the changes still queued and the paragraphs an earlier save failed on
   *  reach the file before it is let go of; a change that could not be saved is said, as the page that would show it is going.
   *  Returns the edits not made, those of a paragraph together, and how many were saved before. */
  private async saveBeforeClosing(): Promise<{ edits: WordEdit[]; since: number }[]> {
    this.closing = true
    this.page?.leave()
    await this.pending
    let reason = this.lost
    const words: string[] = []
    const left: { edits: WordEdit[]; since: number }[] = []
    // The page hears of the last save before it is asked what is still missing.
    await nextTick()
    // From the end of the document: what is left out of one paragraph moves none of the others.
    for (const { text, edits } of this.page?.unsaved() ?? []) {
      const failed = await this.saveInTurn(edits)
      if (!failed) continue
      reason = failed.reason
      words.unshift(text)
      left.push({ edits: failed.edits, since: this.moves.length })
    }
    if (!reason) return left
    const told = t('streamC.7e1efe342c6d71de', { v1: [saidWords(reason), ...words].join('\n') })
    // The words are nowhere else now: they stay on the screen until the person has seen them.
    if (words.length) new Notice(told, 0)
    else new Notice(told)
    return left
  }
  /** The same edits for the document as it is now, `since` telling what they were made for. The
   *  paragraphs they are about stand together, and what was saved after them is all before those. */
  private moveEdits(edits: WordEdit[], since: number): WordEdit[] {
    const first = edits[0].paragraph
    const now = this.place(first, since)
    if (now === null) return []
    return edits.map((edit) => ({ ...edit, paragraph: edit.paragraph + now - first }))
  }
  /** Saves edits each of which counts on the one before it, and stops at the first that cannot be:
   *  the paragraph the next one is for was not made then, and another has its number. A failure
   *  that passes is given one more try. Tells why it stopped and at which, when it did. */
  private async saveInTurn(
    edits: WordEdit[]
  ): Promise<{ reason: string; edits: WordEdit[] } | undefined> {
    for (const [i, edit] of edits.entries())
      try {
        await this.enqueue(edit, undefined, true).catch((error: Error) => {
          console.warn('[Abele] a Word change failed on closing, trying once more', error)
          return this.enqueue(edit, undefined, true)
        })
      } catch (error) {
        return { reason: (error as Error).message, edits: edits.slice(i) }
      }
    return undefined
  }
  /** Where a paragraph stands now, given its number when only the first `since` edits were in;
   *  null when an edit after them took it apart or away. */
  private place(paragraph: number, since: number): number | null {
    return this.moves
      .slice(since)
      .reduce<number | null>((number, move) => (number === null ? null : move(number)), paragraph)
  }
  /** Serialize emitted operations: a flush followed by formatting uses the saved package. The
   *  paragraph is the one it was made in, wherever the edits saved before it move that one.
   *  `kept` is one the page gives back as `unsaved` when it fails. */
  private enqueue(edit: WordEdit, since = this.moves.length, kept = false): Promise<void> {
    if (this.state.save.state === 'failed') this.state.save = { state: 'idle' }
    const token = this.token
    const signal = this.abort.signal
    const file = this.file
    const run = this.pending.then(async () => {
      if (token !== this.token || !file || this.file !== file || !this.document)
        throw new Error(t('screens.tabs.docGone'))
      if (Platform.isMobile) throw new Error(t('screens.tabs.docDesktop'))
      if (this.state.save.state === 'failed') throw new Error(this.state.save.reason)
      const paragraph = this.place(edit.paragraph, since)
      if (paragraph === null) throw new Error(t('screens.tabs.docRace'))
      edit = { ...edit, paragraph }
      const doc = this.document
      this.state.save = { state: 'saving' }
      this.saving = true
      try {
        const updated = await applyWordEdit(doc, edit, vaultWordResources(this.app))
        const next = await loadWordBytes(updated)
        const model = await wordPageModel(next)
        if (token !== this.token || this.file !== file) throw new Error(t('screens.tabs.docGone'))
        await this.write(file, doc.original, updated, signal)
        if (token !== this.token) return
        this.state.outdated = false
        const moved = movedByEdit(doc.paragraphs, next.paragraphs, edit)
        this.moves.push(moved)
        this.document = next
        this.state.moved = moved
        this.state.model = Platform.isMobile
          ? { ...model, readOnly: t('streamC.33aa26b75e194848') }
          : model
        this.state.save = { state: 'saved' }
      } finally {
        if (token === this.token) this.saving = false
      }
    })
    this.pending = run.catch((error) => {
      if (token !== this.token) return
      const reason = (error as Error).message
      this.state.save = { state: 'failed', reason }
      if (this.closing && !kept) this.lost = reason
    })
    return run
  }
  private async write(
    file: TFile,
    before: Uint8Array,
    updated: Uint8Array,
    signal: AbortSignal
  ): Promise<void> {
    try {
      await writeWordChange(this.app, file, before, updated, signal)
    } catch (error) {
      const now = await readOfficeBytes(this.app, file).catch((): null => null)
      // It got there, and only could not be read back at once.
      if (now && sameBytes(now, updated)) return
      if (this.file === file) this.state.outdated = !now || !sameBytes(now, before)
      throw error
    }
  }
  /** Shows the version on disk, with the words typed over the one before it put into the
   *  paragraphs that still read the same; the words of the others are shown to be copied. */
  async readAgain(): Promise<void> {
    const file = this.file
    const token = this.token
    await this.pending
    await nextTick()
    if (!file || token !== this.token || this.closing) return
    try {
      // The page stays, with everything typed, until there is another to show.
      await loadWordBytes(await readOfficeBytes(this.app, file))
    } catch (error) {
      if (token !== this.token) return
      this.state.save = { state: 'failed', reason: (error as Error).message }
      return
    }
    if (token !== this.token || this.closing || !this.page) return
    const before = allParagraphs(this.state.model)
    const drafts = this.page.drafts()
    await this.onLoadFile(file)
    // Another file was opened meanwhile, or nothing could be: no words have a place then.
    const page = this.file === file && this.document && !this.closing ? this.page : null
    const after = page ? allParagraphs(this.state.model) : []
    const { placed, lost } = placeDrafts(before, after, drafts)
    page?.restore(placed)
    if (lost.length) this.showWithoutPlace(lost.join('\n'))
  }
  /** Words that are nowhere else now: they stay on the screen, and can be taken from there. */
  private showWithoutPlace(text: string): void {
    const shown = noticeWithActions(t('word.no-place', { text }), [
      {
        text: t('streamC.e21f935f11d7e966'),
        tooltip: t('streamC.e21f935f11d7e966'),
        accent: true,
        run: () => {
          void navigator.clipboard.writeText(text).then(
            () => shown.hide(),
            (error) => console.warn('[Abele] the words could not be copied', error)
          )
        },
      },
    ])
  }
  /** One window over the page at a time. While it is open a change from outside waits, and
   *  closing it lets that change reload the page. */
  private openDialog(render: (close: () => void) => VNode): void {
    this.closeDialog?.()
    const host = this.contentEl.createDiv()
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      if (this.closeDialog === close) this.closeDialog = null
      app.unmount()
      if (this.controls === app) this.controls = null
      this.editing = false
      if (this.externalChange && this.file) void this.onDocumentModified(this.file)
    }
    const app = mountKit(host, { render: () => render(close) }, null, { remove: true })
    this.controls = app
    this.closeDialog = close
    this.editing = true
  }
  /** What the ribbon has no room for, about the paragraph or the picture chosen on the page. */
  private async advanced(pressed: number, picture = false): Promise<void> {
    const token = this.token
    const since = this.moves.length
    await this.pending
    if (token !== this.token || !this.document) return
    const paragraph = this.place(pressed, since)
    if (paragraph === null) return
    if (!allParagraphs(this.state.model).some((p) => p.number === paragraph)) return
    this.openDialog((close) =>
      h(
        Modal,
        {
          title: pageControlsTitle(this.state.model, paragraph, picture),
          phoneSheet: true,
          onClose: close,
        },
        {
          default: () =>
            h(WordDetails, {
              model: this.state.model,
              paragraph,
              pictureOnly: picture,
              readOnly: this.state.model.readOnly,
              onEdit: (edit: WordEdit) => {
                void this.enqueue(edit).catch(() => {})
                // A link or a size is changed in place; anything else changes what the rows are about.
                if (edit.operation !== 'link' && edit.operation !== 'image_resize') close()
              },
              onPickImage: (at: { paragraph: number; image: number }) => {
                close()
                this.choosePicture(t('streamC.c1008c3415807b95'), (path) => ({
                  operation: 'image_replace',
                  paragraph: at.paragraph,
                  image: at.image,
                  image_path: path,
                }))
              },
            }),
        }
      )
    )
  }
  /** The ribbon's link: the address for the words chosen on the page. */
  private async askLink(made: Omit<WordEdit, 'url'>): Promise<void> {
    const token = this.token
    const since = this.moves.length
    await this.pending
    if (token !== this.token || !this.document) return
    const paragraph = this.place(made.paragraph, since)
    if (paragraph === null) return
    const edit = { ...made, paragraph }
    const ask = linkAsk(this.state.model, edit)
    if (!ask) return
    this.openDialog((close) =>
      h(WordLinkPrompt, {
        words: ask.words,
        current: ask.current,
        onClose: close,
        onLink: (url: string) => {
          close()
          void this.enqueue({ ...edit, url }).catch(() => {})
        },
      })
    )
  }
  /** The ribbon's picture: one from the vault, put in at its own size, fitted to the page. */
  private pickImage(paragraph: number): void {
    this.choosePicture(t('streamC.05ad305c31af2781'), async (path) => {
      const { bytes } = await vaultWordResources(this.app).loadImage(path)
      return {
        operation: 'image_insert',
        paragraph,
        image_path: path,
        ...insertSize(pictureSize(bytes)),
      }
    })
  }
  private choosePicture(purpose: string, edit: (path: string) => WordEdit | Promise<WordEdit>) {
    const token = this.token
    const since = this.moves.length
    const files = this.app.vault
      .getFiles()
      .filter((file) => isPicture(file.path))
      .map((file) => ({ path: file.path }))
    new WordPicturePicker(this.app, files, purpose, (file) => {
      void Promise.resolve()
        .then(() => edit(file.path))
        .then(
          (change) => {
            if (token === this.token) return this.enqueue(change, since)
            // The document was read anew, or another took its place: the number means nothing.
            const reason = t('screens.tabs.pictureStale')
            new Notice(t('streamC.7e1efe342c6d71de', { v1: reason }))
          },
          (error: Error) => {
            console.warn('[Abele] the picture could not be read', error)
            this.state.save = { state: 'failed', reason: error.message }
          }
        )
        .catch(() => {})
    }).open()
  }
  protected async showDocument(doc: WordPackage, token = this.token): Promise<void> {
    const model = await wordPageModel(doc)
    if (token !== this.token) return
    this.state.moved = undefined
    this.state.model = Platform.isMobile
      ? { ...model, readOnly: t('streamC.33aa26b75e194848') }
      : model
    this.state.save = { state: 'idle' }
    this.state.outdated = false
    const host = this.contentEl.createDiv({ cls: 'abele-word-page-host' })
    this.vue = mountKit(host, {
      render: () =>
        h(WordPage, {
          ref: (page: unknown) => {
            this.page = page as WordPageHandle | null
          },
          model: this.state.model,
          save: this.state.save,
          outdated: this.state.outdated,
          moved: this.state.moved,
          onEdit: (edit: WordEdit) => {
            const kept = KEPT_BY_PAGE.includes(edit.operation)
            void this.enqueue(edit, undefined, kept).catch(() => {})
          },
          onAdvanced: (paragraph: number, picture: boolean) => {
            void this.advanced(paragraph, picture)
          },
          onPickImage: (paragraph: number) => {
            this.pickImage(paragraph)
          },
          onPickLink: (edit: Omit<WordEdit, 'url'>) => {
            void this.askLink(edit)
          },
          onReadAgain: () => {
            void this.readAgain()
          },
          onContext: (paragraph: number) => {
            this.paragraph = paragraph
          },
          onEditorState: (open: boolean) => {
            this.editing = open
            if (!open && this.externalChange && this.file && !this.saving && !this.closing)
              void this.onDocumentModified(this.file)
          },
        }),
    })
  }
}
export function registerWord(plugin: Plugin): void {
  plugin.registerView(DOCX_VIEW_TYPE, (leaf) => new DocxView(leaf))
  try {
    plugin.registerExtensions(['docx'], DOCX_VIEW_TYPE)
  } catch {
    console.warn('[Abele] .docx is already handled; use Open in Abele document viewer')
  }
  plugin.registerEvent(
    plugin.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension.toLowerCase() !== 'docx') return
      menu.addItem((item) =>
        item
          .setTitle(t('streamC.b5b5aa9484eeee9a'))
          .setIcon('file-text')
          .onClick(() => {
            void workspaceTab(plugin.app.workspace).setViewState({
              type: DOCX_VIEW_TYPE,
              state: { file: file.path },
              active: true,
            })
          })
      )
    })
  )
}
