import { t } from '@/i18n'
import {
  Notice,
  setIcon,
  setTooltip,
  TextFileView,
  WorkspaceLeaf,
  TFile,
  TextComponent,
  Scope,
} from 'obsidian'
import { EditorView, lineNumbers, keymap } from '@codemirror/view'
import type { Annotation, Extension } from '@codemirror/state'
import { ChangeSet, Compartment, EditorState, Text } from '@codemirror/state'
import { diff } from '@codemirror/merge'
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands'
import { SearchQuery, setSearchQuery } from '@codemirror/search'
import { SearchCursor } from '@codemirror/search'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { css, html, javascript, json, xml, yaml } from '@/editor/languageRuntime'
import { h, reactive } from 'vue'
import SelectionBar from '@/components/obsidian/SelectionBar.vue'
import { mountKit } from '@/components/obsidian/mount'
import { ASK, ADD, NOTE } from '@/components/obsidian/selectionActions'
import { chatCodeSelection, insertCodeSelection, type CodeSelection } from './codeSelectionHost'
import { isScriptPath } from '@/scripting/scriptPath'
import { noteLocalScriptWrite } from '@/scripting/ScriptTrust'
import { mountFileChats, type FileChatsModel } from './codeViewChats'
import { codeEditing } from '@/editor/codeEditing'
import { codeSyntax } from '@/components/codeSyntax'
import EmptyState from '@/components/obsidian/EmptyState.vue'
import Button from '@/components/obsidian/Button.vue'
import { formatBytes } from '@/helpers/displayFormat'
import {
  codeEncoding,
  decodeCode,
  EDIT_BYTES,
  DECORATION_BYTES,
  encodeCode,
  equalCodeBytes,
  maybeBinary,
  normalizeCodeLines,
  restoreCodeLines,
} from './codeFile'
import { readCodeFile } from './codeFileDisk'

export const CODE_VIEW_TYPE = 'abele-code'

const langByExt: Record<string, () => Extension> = {
  json: json,
  base: yaml,
  js: javascript,
  ts: () => javascript({ typescript: true }),
  css: css,
  html: html,
  xml: xml,
  svg: xml,
  yaml: yaml,
  yml: yaml,
}

function mergeCodeEdits(base: string, mine: string, disk: string): string {
  if (mine === disk) return disk
  const lines = (text: string) => Text.of(text.split('\n'))
  const changes = (text: string) =>
    ChangeSet.of(
      diff(base, text, { scanLimit: 500 }).map((change) => ({
        from: change.fromA,
        to: change.toA,
        insert: lines(text.slice(change.fromB, change.toB)),
      })),
      base.length
    )
  return changes(mine).map(changes(disk)).apply(lines(disk)).toString()
}

export class CodeView extends TextFileView {
  private editor: EditorView | null = null
  private readonly syntax = new Compartment()
  /**
   * Whether the tab holds text its file does not. Obsidian's `TextFileView` keeps the same field
   * under the same name and reads it when the file changes on disk: set, it merges the change
   * into this text; clear, it replaces the text. So it is cleared only once the text is written.
   */
  private dirty = false
  private suppressDirty = false
  private openedFile: TFile | null = null
  private bytes: Uint8Array | null = null
  private encoding: ReturnType<typeof codeEncoding> = 'utf8'
  private rawText = ''
  private readOnly = true
  private binaryConsent = false
  private loadRevision = 0
  private pendingLoad: Promise<void> = Promise.resolve()
  private pendingSave: Promise<void> = Promise.resolve()
  private writing = false
  private unmountStatus: (() => void) | null = null
  /**
   * The text has a change from outside merged into it that nobody has pressed Save on since.
   * Writing the file does not clear it: the host does that on its own.
   */
  private mergedOutside = false
  /** The file's text as this tab last took it from the disk or wrote it. */
  private takenText: string | null = null
  /** Save, in the tab's header beside Find, shown only while there is something to save. */
  private saveAction: HTMLElement | null = null
  /** Said once, not at every save, until a script typed here is confirmed again. */
  private toldUnconfirmed = false
  /**
   * The chats linked to the script in this tab, listed under the code as a note lists them in
   * its footer. One element for the life of the view, put back after the code whenever the
   * editor is rebuilt; its path is empty for anything that is not a script.
   */
  private chatsEl: HTMLElement | null = null
  private readonly chatsModel = reactive<FileChatsModel>({ path: '' })
  private unmountSelection: (() => void) | null = null
  private unmountChats: (() => void) | null = null

  constructor(leaf: WorkspaceLeaf) {
    super(leaf)

    // Prevent Obsidian from intercepting keys that CodeMirror needs.
    // Returning undefined blocks the parent scope chain (HotkeyManager)
    // while letting the DOM event reach CodeMirror in bubble phase.
    this.scope = new Scope(this.app.scope)
    this.scope.register(['Mod'], '/', () => undefined)
    this.scope.register(['Mod'], 'f', () => undefined)
    this.scope.register(['Mod'], 's', () => undefined)
    this.scope.register([], 'Tab', () => undefined)
    this.scope.register(['Shift'], 'Tab', () => undefined)
    this.scope.register(['Mod'], 'z', () => undefined)
    this.scope.register(['Mod', 'Shift'], 'z', () => undefined)
    this.scope.register(['Mod'], 'a', () => undefined)
    this.scope.register(['Mod'], 'd', () => undefined)

    // Save and Find where a tab keeps what can be done with it, its header, as glyphs.
    this.saveAction = this.addAction('save', t('streamC.9d6e26c9ca138daa'), () => {
      void this.savePressed()
    })
    this.saveAction.toggle(false)
    this.addAction('search', t('streamC.0df49879fe2f3c6a'), () => this.toggleSearch())
  }

  /**
   * Saves, and when the text was edited in this tab and the file is a script, records it as
   * written on this device — so a script edited here stays confirmed; see `ScriptTrust.ts`.
   * Only an edit counts: a save of text this tab merely reloaded from a synced change would
   * otherwise confirm what arrived without anybody having written it. For the same reason text
   * with an outside change merged into it is recorded only when a person pressed Save here: the
   * host calls this by itself, with nothing to tell it by, when the tab closes, the app quits or
   * a phone puts it in the background.
   */
  async save(clear?: boolean): Promise<void> {
    await this.queueSave(clear, false)
  }

  /** Save pressed in this tab, on the button or the keyboard. */
  private async savePressed(): Promise<void> {
    await this.queueSave(undefined, true).catch(() => {})
  }

  private queueSave(clear: boolean | undefined, pressed: boolean): Promise<void> {
    const file = this.openedFile
    const recorded =
      !this.readOnly && this.dirty && (pressed || !this.mergedOutside)
        ? restoreCodeLines(this.rawText, this.getViewData())
        : null
    const saving = this.pendingSave
      .catch(() => {})
      .then(async () => {
        if (!file || this.openedFile !== file) return
        await this.write(file, recorded)
        if (clear && this.openedFile === file) {
          if (this.dirty) throw new Error(t('code.readFailed'))
          this.clear()
        }
      })
      .catch((error: unknown) => {
        console.error('[Abele] the file could not be saved', error)
        new Notice(
          t('streamC.7e1efe342c6d71de', {
            v1: String(error instanceof Error ? error.message : error),
          })
        )
        throw error
      })
    this.pendingSave = saving
    return saving
  }

  private async write(file: TFile, recorded: string | null): Promise<void> {
    await this.pendingLoad
    if (this.openedFile !== file || this.readOnly || !this.dirty) return

    const path = file.path
    let confirmed = false
    let unconfirmed = false
    if (recorded !== null) {
      try {
        await noteLocalScriptWrite(path, recorded)
        confirmed = true
      } catch (error) {
        console.error('[Abele] a script written here could not be confirmed', error)
        unconfirmed = true
      }
    }

    await this.pendingLoad
    if (this.openedFile !== file || file.path !== path || this.readOnly || !this.bytes) return
    const revision = this.loadRevision
    const disk = await readCodeFile(this.app.vault, file, false)
    if (this.openedFile !== file || file.path !== path || revision !== this.loadRevision) return
    if (!disk.bytes || !equalCodeBytes(this.bytes, disk.bytes)) {
      await this.loadBytes(file, false)
      return
    }

    const text = this.getViewData()
    const source = restoreCodeLines(this.rawText, text)
    const bytes = encodeCode(source, this.encoding)
    if (decodeCode(bytes, this.encoding, false) !== source) {
      new Notice(t('code.encodingReadOnly'))
      this.readOnly = true
      this.buildEditor(text)
      this.showStatus(file, t('code.encodingReadOnly'), file.stat.size, false)
      return
    }

    this.writing = true
    try {
      await this.app.vault.modifyBinary(file, bytes.buffer)
    } finally {
      this.writing = false
    }
    this.bytes = bytes
    this.rawText = source
    this.takenText = text
    this.setDirty(this.getViewData() !== text)
    if (unconfirmed && !this.toldUnconfirmed) new Notice(t('scripts.saved-unconfirmed'), 0)
    if (unconfirmed || confirmed) this.toldUnconfirmed = unconfirmed
    if (confirmed && recorded === source) this.mergedOutside = false
  }

  getViewType() {
    return CODE_VIEW_TYPE
  }

  getDisplayText() {
    return this.file?.name ?? t('streamC.340f463033e0fd5d')
  }

  getIcon() {
    return 'code'
  }

  getViewData(): string {
    return this.editor?.state.doc.toString() ?? ''
  }

  setViewData(data: string, clear: boolean): void {
    const disk = this.takenText ?? data
    this.suppressDirty = true
    if (clear || !this.editor) {
      this.buildEditor(data)
    } else {
      this.editor.dispatch({
        changes: diff(this.getViewData(), data, { scanLimit: 500 }).map((change) => ({
          from: change.fromA,
          to: change.toA,
          insert: data.slice(change.fromB, change.toB),
        })),
        // A step of its own to undo, apart from whatever was typed a moment before it.
        annotations: isolateHistory.of('full') as unknown as Annotation<unknown>,
      })
    }
    // Merged with what was typed here, it is still to be written.
    const merged = !clear && data !== disk
    // A later change that replaces the saved text may still hold the one merged before it.
    this.mergedOutside = merged || (!clear && this.mergedOutside)
    this.setDirty(merged)
    this.suppressDirty = false
  }

  clear(): void {
    this.unmountStatus?.()
    this.unmountStatus = null
    this.unmountSelection?.()
    this.unmountSelection = null
    this.editor?.destroy()
    this.editor = null
    this.searchEl = null
    this.searchInput = null
    this.searchCountEl = null
    this.contentEl.empty()
  }

  async onLoadFile(file: TFile): Promise<void> {
    this.openedFile = file
    this.binaryConsent = false
    this.mergedOutside = false
    this.takenText = null
    this.bytes = null
    this.readOnly = true
    this.setDirty(false)
    this.clear()
    await this.refresh(file, true)
  }

  async onUnloadFile(file: TFile): Promise<void> {
    await this.save(true)
    if (this.openedFile !== file) return
    this.loadRevision++
    this.openedFile = null
    this.bytes = null
    this.chatsModel.path = ''
  }

  async onRename(file: TFile): Promise<void> {
    await super.onRename(file)
    this.chatsModel.path = isScriptPath(file.path) ? file.path : ''
    if (this.openedFile === file) {
      await this.refresh(file, false)
      this.editor?.dispatch({ effects: this.syntax.reconfigure(this.language()) })
    }
  }

  // TextFileView registers this handler on the vault. Its text loader can decode
  // lossily and its writer always uses UTF-8, so both lifecycle paths use bytes here.
  onModify(file: TFile): void {
    if (!this.writing && this.openedFile === file) void this.refresh(file, false)
  }

  private refresh(file: TFile, reset: boolean): Promise<void> {
    this.pendingLoad = this.loadBytes(file, reset)
    return this.pendingLoad
  }

  private async loadBytes(file: TFile, reset: boolean): Promise<void> {
    const revision = ++this.loadRevision
    const path = file.path
    const current = () =>
      this.openedFile === file && revision === this.loadRevision && file.path === path
    try {
      const result = await readCodeFile(this.app.vault, file, this.binaryConsent)
      if (!current()) return
      const { bytes, size } = result
      if (!bytes) {
        this.showStatus(file, t('code.binaryQuestion'), size, true)
        return
      }
      const encoding = codeEncoding(bytes)
      const partial = bytes.length < size
      const binary = result.binary || maybeBinary(bytes, partial)
      if (binary && !this.binaryConsent) {
        this.showStatus(file, t('code.binaryQuestion'), size, true)
        return
      }
      const raw = decodeCode(bytes, encoding, !binary, partial)
      const incompatible = !partial && !equalCodeBytes(bytes, encodeCode(raw, encoding))
      const reason =
        this.binaryConsent || binary
          ? t(partial ? 'code.binaryPartial' : 'code.binaryReadOnly')
          : size > EDIT_BYTES
            ? t('code.largePartial')
            : incompatible
              ? t('code.encodingReadOnly')
              : ''
      const wasReadOnly = this.readOnly
      const previous = this.takenText
      const disk = normalizeCodeLines(raw)
      if (!reset && !reason && !wasReadOnly && previous === disk) {
        this.bytes = bytes
        this.encoding = encoding
        this.rawText = raw
        return
      }
      this.readOnly = !!reason
      this.bytes = reason ? null : bytes
      this.encoding = encoding
      this.rawText = raw
      this.takenText = disk
      const rebuild = reset || wasReadOnly || this.readOnly || !this.editor
      const text =
        !rebuild && previous !== null && this.dirty
          ? mergeCodeEdits(previous, this.getViewData(), disk)
          : disk
      this.setViewData(text, rebuild)
      if (reason) this.showStatus(file, reason, size, false)
      if (rebuild && !this.readOnly) this.showChats(file)
    } catch (error) {
      if (current()) {
        console.debug('[Abele] code file preview failed', error)
        this.clear()
        this.showStatus(file, t('code.readFailed'), file.stat.size, false)
      }
    }
  }

  private showStatus(file: TFile, message: string, size: number, question: boolean): void {
    this.readOnly = true
    this.bytes = null
    this.setDirty(false)
    if (question) this.clear()
    this.unmountStatus?.()
    const el = this.contentEl.createDiv()
    this.contentEl.prepend(el)
    const app = this.app as typeof this.app & { openWithDefaultApp?(path: string): Promise<void> }
    const status = mountKit(el, {
      render: () =>
        h(
          EmptyState,
          {
            title: question ? message : undefined,
            text: question ? formatBytes(size) : `${message} · ${formatBytes(size)}`,
          },
          {
            action: () => [
              ...(question
                ? [
                    h(Button, {
                      text: t('code.openAnyway'),
                      tooltip: t('code.openAnyway'),
                      onClick: () => {
                        this.binaryConsent = true
                        void this.refresh(file, true)
                      },
                    }),
                  ]
                : []),
              ...(typeof app.openWithDefaultApp === 'function'
                ? [
                    h(Button, {
                      text: t('code.openDefault'),
                      tooltip: t('code.openDefault'),
                      onClick: () => void app.openWithDefaultApp?.(file.path),
                    }),
                  ]
                : []),
            ],
          }
        ),
    })
    this.unmountStatus = () => {
      status.unmount()
      el.remove()
    }
  }

  async onClose(): Promise<void> {
    if (this.openedFile) await this.onUnloadFile(this.openedFile)
    await super.onClose()
    this.clear()
    this.unmountChats?.()
    this.unmountChats = null
    this.chatsEl = null
  }

  private showChats(file: TFile): void {
    this.chatsModel.path = isScriptPath(file.path) ? file.path : ''
    if (!this.chatsEl) {
      this.chatsEl = createDiv({ cls: 'abele-code-chats' })
      this.unmountChats = mountFileChats(this.chatsEl, this.chatsModel)
    }
    this.contentEl.appendChild(this.chatsEl)
  }

  private setDirty(value: boolean) {
    this.dirty = value
    this.saveAction?.toggle(value)
  }

  private searchEl: HTMLElement | null = null
  private searchInput: HTMLInputElement | null = null
  private searchCountEl: HTMLElement | null = null

  private toggleSearch() {
    if (!this.searchEl) return
    const visible = !this.searchEl.hasClass('abele-code-search_hidden')
    this.searchEl.toggleClass('abele-code-search_hidden', visible)
    if (!visible) {
      // Pre-fill with selected text
      if (this.editor && this.searchInput) {
        const sel = this.editor.state.sliceDoc(
          this.editor.state.selection.main.from,
          this.editor.state.selection.main.to
        )
        if (sel && !sel.includes('\n')) {
          this.searchInput.value = sel
          this.doSearch(this.editor.state.selection.main.from)
        }
      }
      this.searchInput?.focus()
      this.searchInput?.select()
    } else {
      this.clearSearch()
    }
  }

  private doSearch(from?: number) {
    if (!this.editor || !this.searchInput) return
    const term = this.searchInput.value
    const query = new SearchQuery({ search: term, caseSensitive: false })
    this.editor.dispatch({ effects: setSearchQuery.of(query) })
    this.updateSearchCount()
    if (term) this.goToNext(from)
  }

  private goToNext(start?: number) {
    if (!this.editor || !this.searchInput?.value) return
    const doc = this.editor.state.doc
    const from = start ?? this.editor.state.selection.main.to
    const cursor = new SearchCursor(doc, this.searchInput.value, from)
    let result = cursor.next()
    if (result.done) {
      // Wrap around
      const wrap = new SearchCursor(doc, this.searchInput.value, 0)
      result = wrap.next()
    }
    if (!result.done) {
      this.editor.dispatch({
        selection: { anchor: result.value.from, head: result.value.to },
        scrollIntoView: true,
      })
    }
  }

  private goToPrev() {
    if (!this.editor || !this.searchInput?.value) return
    const doc = this.editor.state.doc
    const to = this.editor.state.selection.main.from
    const term = this.searchInput.value
    // SearchCursor only goes forward; collect all matches and pick the previous one
    const cursor = new SearchCursor(doc, term, 0)
    const matches: { from: number; to: number }[] = []
    while (!cursor.next().done) {
      matches.push({ from: cursor.value.from, to: cursor.value.to })
    }
    if (matches.length === 0) return
    const prev = matches.filter((m) => m.to <= to).pop() || matches[matches.length - 1]
    this.editor.dispatch({
      selection: { anchor: prev.from, head: prev.to },
      scrollIntoView: true,
    })
  }

  private updateSearchCount() {
    if (!this.editor || !this.searchCountEl || !this.searchInput) return
    const term = this.searchInput.value
    if (!term) {
      this.searchCountEl.textContent = ''
      return
    }
    const cursor = new SearchCursor(this.editor.state.doc, term, 0)
    let count = 0
    while (!cursor.next().done) count++
    this.searchCountEl.textContent =
      count > 0
        ? t('streamC.aa56c9d3302af396', { v1: String(count) })
        : t('streamC.a43619f321175f57')
  }

  private clearSearch() {
    if (!this.editor) return
    const query = new SearchQuery({ search: '' })
    this.editor.dispatch({ effects: setSearchQuery.of(query) })
    if (this.searchCountEl) this.searchCountEl.textContent = ''
  }

  private buildEditor(doc: string) {
    this.clear()

    const header = this.contentEl.createDiv({ cls: 'abele-code-header' })

    // Search bar (hidden by default)
    const search = header.createDiv({ cls: 'abele-code-search abele-code-search_hidden' })
    this.searchEl = search
    const searchComponent = new TextComponent(search)
    searchComponent.setPlaceholder(t('streamC.dec802b13c9c7f29'))
    searchComponent.inputEl.addClass('abele-code-search__input')
    this.searchInput = searchComponent.inputEl
    this.searchCountEl = search.createSpan({ cls: 'abele-code-search__count' })

    // Obsidian's own glyph buttons, each named by its tooltip.
    const glyph = (icon: string, name: string, run: () => void) => {
      const button = search.createDiv({ cls: 'clickable-icon abele-code-search__btn' })
      button.setAttr('role', 'button')
      button.setAttr('tabindex', '0')
      button.setAttr('aria-label', name)
      setIcon(button, icon)
      setTooltip(button, name)
      button.addEventListener('click', run)
      button.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          run()
        }
      })
    }
    glyph('arrow-up', t('streamC.a1ac3c3a93fa2373'), () => this.goToPrev())
    glyph('arrow-down', t('streamC.115967f77ac62494'), () => this.goToNext())
    glyph('x', t('streamC.4421ecff0746b96c'), () => this.toggleSearch())

    this.searchInput.addEventListener('input', () => this.doSearch())
    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        if (e.shiftKey) this.goToPrev()
        else this.goToNext()
      } else if (e.key === 'Escape') {
        this.toggleSearch()
      }
    })

    this.editor = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [
          lineNumbers(),
          history(),
          ...codeEditing(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          this.syntax.of(this.language()),
          EditorState.readOnly.of(this.readOnly),
          EditorView.editable.of(!this.readOnly),
          ...(this.readOnly || (this.bytes?.length ?? 0) > DECORATION_BYTES
            ? []
            : [EditorView.lineWrapping]),
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                void this.savePressed()
                return true
              },
            },
            {
              key: 'Mod-f',
              run: () => {
                this.toggleSearch()
                return true
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !this.suppressDirty && !this.readOnly) {
              this.setDirty(true)
            }
          }),
        ],
      }),
      parent: this.contentEl,
    })
    // `contentEl.empty()` above took the list of chats out with everything else.
    if (this.chatsEl) this.contentEl.appendChild(this.chatsEl)
    const scope = this.editor.dom
    const host = this.contentEl.createDiv()
    const bar = mountKit(host, {
      render: () =>
        h(SelectionBar, {
          scope,
          within: '.cm-content',
          actions: [ASK, ADD, NOTE],
          onPick: (action: string, words: CodeSelection) => {
            const path = this.file?.path
            if (!path || !words.from || !words.to) return
            const selection = {
              text: words.text,
              from: words.from,
              to: words.to,
              side: 'after' as const,
            }
            if (action === 'note') insertCodeSelection(this.app, path, selection)
            else if (action === 'ask' || action === 'add')
              void chatCodeSelection(action, path, selection).catch((error: unknown) => {
                console.error('[Abele] Code selection action failed:', error)
              })
          },
        }),
    })
    this.unmountSelection = bar.unmount
  }

  private language(): Extension {
    if (this.readOnly || (this.bytes?.length ?? 0) > DECORATION_BYTES) return []
    const file = this.openedFile ?? this.file
    const extension = file?.extension?.toLowerCase() ?? ''
    const factory = Object.hasOwn(langByExt, extension) ? langByExt[extension] : undefined
    return factory ? factory() : codeSyntax(file?.path ?? '')
  }
}
