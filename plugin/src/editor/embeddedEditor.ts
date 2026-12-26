/**
 * Obsidian's own note editor, standing in a field of one of our forms.
 *
 * The editor a note is written in — live preview, the `[[` suggester, link highlighting, the
 * formatting commands, undo, and on a phone the toolbar above the keyboard — is not offered to
 * plugins. It is reached the way the Kanban plugin and many others have reached it for years:
 * ask Obsidian for the embed it makes for `![[note]]`, let that embed build its editor, and
 * take the class of that editor. From there the class is ours to construct anywhere.
 *
 * All of it is Obsidian's insides, undocumented and free to change with any update. So every
 * step is guarded and the answer is `null` when anything is not where it was: the field that
 * gets `null` is a plain text box instead. The e2e tier asks for the class on every run
 * (`noteField.e2e.test.ts`), so a change on their side shows up as a red test here rather than
 * as a field that quietly lost its editor on the owner's phone.
 *
 * What stands in the field has no file. That is on purpose: our own editor extensions — the
 * task header, galleries, footnotes, comment markers — each look the file up and do nothing
 * without one, so none of them draws inside a form.
 */
import { followViewWindow } from '@/helpers/viewDocument'
import { isolateHistory } from '@codemirror/commands'
import { Prec, type Annotation, type Extension } from '@codemirror/state'
import { EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view'
import { Scope, type App } from 'obsidian'

/** What the borrowed editor looks like from here: only the parts this module touches. */
interface BorrowedEditor {
  app: App
  owner: EditorOwner
  editor: { cm: EditorView; focus(): void; getValue(): string }
  editorEl: HTMLElement
  containerEl?: HTMLElement
  scope?: Scope
  set(value: string, clear?: boolean): void
  get(): string
  load?(): void
  unload?(): void
  destroy?(): void
  onUpdate(update: unknown, changed: boolean): void
  buildLocalExtensions(): Extension[]
}

interface EditorOwner {
  app: App
  onMarkdownScroll(): void
  getMode(): string
  editMode?: unknown
  editor?: unknown
}

type EditorClass = new (app: App, container: HTMLElement, owner: EditorOwner) => BorrowedEditor

interface EmbedRegistry {
  embedByExtension?: Record<
    string,
    (
      context: { app: App; containerEl: HTMLElement; state: Record<string, unknown> },
      file: unknown,
      subpath: string
    ) => {
      editable: boolean
      showEditor(): void
      editMode?: object
      load?(): void
      unload?(): void
    }
  >
}

interface Workspace {
  activeEditor: unknown
  on(name: 'active-leaf-change', callback: () => void): unknown
  offref(ref: unknown): void
  /** Suggesters push their own scopes, whose parent is the app rather than this field. */
  editorSuggest?: { suggests: { scope: Scope }[] }
}

interface KeymapWithScopes {
  pushScope(scope: unknown): void
  popScope(scope: unknown): void
}

let cached: EditorClass | null | undefined

/**
 * The CodeMirror view standing in each host, for the e2e tier: a window behind others cannot
 * be typed into, so the tests write through the view.
 */
export const embeddedViews = new WeakMap<HTMLElement, EditorView>()

/** Forgets the class found, for a test that swaps the app underneath. */
export function resetEmbeddedEditorCache(): void {
  cached = undefined
}

/**
 * The class Obsidian writes notes with, or `null` when it cannot be found. Looked up once: the
 * embed it is taken from is built and thrown away, which is not free.
 */
export function getMarkdownEditorClass(app: App): EditorClass | null {
  if (cached !== undefined) return cached
  cached = null
  try {
    const registry = (app as unknown as { embedRegistry?: EmbedRegistry }).embedRegistry
    const makeEmbed = registry?.embedByExtension?.md
    if (typeof makeEmbed !== 'function') return null
    const embed = makeEmbed({ app, containerEl: activeWindow.createDiv(), state: {} }, null, '')
    try {
      // Component.unload does nothing until load has run. The discovery editor otherwise
      // leaves native workspace listeners holding its CodeMirror extensions and our bundle.
      embed.load?.()
      embed.editable = true
      embed.showEditor()
      const editMode = embed.editMode
      const proto = editMode ? Object.getPrototypeOf(Object.getPrototypeOf(editMode)) : null
      const ctor = proto?.constructor as EditorClass | undefined
      // The two things everything below relies on; a class without them is not the editor.
      if (typeof ctor !== 'function') return null
      if (typeof proto.buildLocalExtensions !== 'function' || typeof proto.set !== 'function') {
        return null
      }
      cached = ctor
    } finally {
      embed.unload?.()
    }
  } catch (error) {
    console.debug('[Abele] Note editor not available for forms:', error)
    cached = null
  }
  return cached
}

export function isEmbeddedEditorAvailable(app: App): boolean {
  return getMarkdownEditorClass(app) !== null
}

export interface EmbeddedEditorOptions {
  value: string
  onChange?: (value: string) => void
  /** Mod+Enter: what a form does with it is save. */
  onSubmit?: () => void
  /** A containing dialog may route Escape through its dirty-dismissal guard. */
  onEscape?: () => void
  /** Focus left the field — where a text box would say `change`. */
  onBlur?: () => void
  /** The field took the focus. */
  onFocus?: () => void
  /**
   * More keys the field answers before the note editor and Obsidian's hotkeys do, in
   * CodeMirror's notation (`Shift-Enter`). `run` says whether the key was taken.
   */
  keys?: { key: string; run: () => boolean }[]
  /**
   * The keys of the place the field sits in — a pane's. While the field has the focus its own
   * scope is the one Obsidian asks, and without this the pane's keys went unheard there.
   */
  parentScope?: Scope
  placeholder?: string
  /** More of the field's own drawing — the composer's reply chips. */
  extensions?: Extension[]
}

export interface EmbeddedEditor {
  get(): string
  set(value: string): void
  focus(): void
  /** Focus with the cursor after the last character. */
  focusEnd(): void
  /** Where the cursor is, as an offset into the text. */
  cursor(): number
  selection(): { from: number; to: number }
  replace(from: number, to: number, insert: string, cursor: number): void
  /** Some of the text is selected. */
  hasSelection(): boolean
  /** Focus with the cursor at an offset into the text. */
  focusAt(offset: number): void
  /** The editor's own content element — what the keyboard comes up for. */
  readonly contentEl: HTMLElement
  destroy(): void
}

/** Link text in the editor, rendered or raw. A tap on it would open the note behind the dialog. */
const LINK = '.cm-hmd-internal-link, .cm-link, .cm-url, a.internal-link, a.external-link'

/**
 * Builds the note editor in `host`, or returns `null` when Obsidian's editor cannot be
 * borrowed. Destroy it with the dialog: it holds a keymap scope and, while focused, the
 * workspace's idea of which editor is active.
 */
export function createEmbeddedEditor(
  app: App,
  host: HTMLElement,
  options: EmbeddedEditorOptions
): EmbeddedEditor | null {
  const Base = getMarkdownEditorClass(app)
  if (!Base) return null

  const workspace = (app as unknown as { workspace: Workspace }).workspace
  const keys = (app as unknown as { keymap: KeymapWithScopes }).keymap
  let previousActive: unknown = undefined
  let scopePushed = false
  let toolbarPress = false
  let disposed = false
  const suggestionKeys: { scope: Scope; binding: ReturnType<Scope['register']> }[] = []
  const submit = () => {
    options.onSubmit?.()
    return false
  }

  class FormEditor extends Base {
    /** No file: every extension of ours that needs one stays silent in a form. */
    get file(): null {
      return null
    }

    // The note editor pads its bottom so the last line can scroll to the middle of a pane.
    // In a field that is only empty space under the text.
    updateBottomPadding(): void {}

    onUpdate(update: unknown, changed: boolean): void {
      super.onUpdate(update, changed)
      if (changed) options.onChange?.(this.get())
    }

    buildLocalExtensions(): Extension[] {
      const extensions = super.buildLocalExtensions()
      if (options.placeholder) extensions.push(placeholderExt(options.placeholder))
      extensions.push(...(options.extensions ?? []))
      extensions.push(
        Prec.highest(
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                options.onSubmit?.()
                return !!options.onSubmit
              },
            },
            ...(options.onEscape
              ? [
                  {
                    key: 'Escape',
                    run: () => {
                      options.onEscape?.()
                      return true
                    },
                  },
                ]
              : []),
            ...(options.keys ?? []).map(({ key, run }) => ({ key, run: () => run() })),
          ])
        )
      )
      extensions.push(
        Prec.highest(
          EditorView.domEventHandlers({
            focus: () => {
              activate()
              options.onFocus?.()
              return false
            },
            blur: () => {
              deactivate()
              giveBack()
              options.onBlur?.()
              return false
            },
          })
        )
      )
      return extensions
    }
  }

  let controller: BorrowedEditor
  try {
    controller = new FormEditor(app, host, {
      app,
      onMarkdownScroll: () => {},
      getMode: () => 'source',
    })
    // What the editor commands and the suggester look for on whatever is active.
    controller.owner.editMode = controller
    controller.owner.editor = controller.editor
    if (options.onSubmit || options.onEscape || options.parentScope) {
      // Obsidian's window-capture hotkeys run before CodeMirror and before a form's
      // capture listener. Shadow follow-link here, in the scope it consults first.
      const scope = new Scope(options.parentScope ?? controller.scope ?? app.scope)
      if (options.onSubmit) scope.register(['Mod'], 'Enter', submit)
      if (options.onEscape)
        scope.register([], 'Escape', () => {
          options.onEscape?.()
          return false
        })
      controller.scope = scope
    }
    controller.load?.()
    controller.set(options.value ?? '', true)
  } catch (error) {
    console.debug('[Abele] Note editor could not be built in a form:', error)
    return null
  }

  const toolbar = () =>
    (app as unknown as { mobileToolbar?: { update(): void } | null }).mobileToolbar ?? null

  /**
   * Makes this field the editor Obsidian's phone toolbar works on. The toolbar shows while
   * `workspace.activeEditor.editor.hasFocus()` — nothing more — and its buttons run the
   * editor commands against that same `activeEditor`. The borrowed editor's own focus handler
   * already sets it; this says it again whenever something may have taken it away while the
   * field kept its focus: a leaf becoming active clears it, and the keyboard coming up is when
   * the toolbar is placed.
   */
  function claimToolbar(): void {
    // The field with the keyboard focus is where the person is typing, whatever became active
    // around it: a note leaf becoming active hands Obsidian's active editor to that note even
    // while the field keeps the focus, and the toolbar and its commands then worked on a note
    // nobody was typing in. A note that takes the focus itself ends this here.
    if (!controller.editor.cm.hasFocus) return
    if (workspace.activeEditor !== controller.owner) {
      previousActive = workspace.activeEditor
      workspace.activeEditor = controller.owner
    }
    toolbar()?.update()
  }

  const KEYBOARD_EVENTS = ['keyboardWillShow', 'keyboardDidShow'] as const
  let leafRef: unknown = null
  let listenWin: Window | null = null

  function activate(): void {
    if (workspace.activeEditor !== controller.owner) {
      previousActive = workspace.activeEditor
      workspace.activeEditor = controller.owner
    }
    if (!scopePushed && controller.scope) {
      keys.pushScope(controller.scope)
      scopePushed = true
      // A cursor inside a wikilink opens the link suggester, which pushes a scope
      // bypassing the field's. Give that scope the same submit key, only while
      // this field is focused; its normal Enter and click handling stay untouched.
      if (options.onSubmit) {
        for (const { scope } of workspace.editorSuggest?.suggests ?? []) {
          suggestionKeys.push({ scope, binding: scope.register(['Mod'], 'Enter', submit) })
        }
      }
    }
    if (!leafRef) {
      leafRef = workspace.on('active-leaf-change', () => claimToolbar())
      listenWin = host.ownerDocument.defaultView
      for (const name of KEYBOARD_EVENTS) listenWin?.addEventListener(name, claimToolbar)
    }
    toolbar()?.update()
  }

  /**
   * The field is Obsidian's active editor only while it has the focus. Once it loses it, the
   * field lets go, so that a command from the palette or a hotkey acts on the note the person
   * is in, not on a field typed in a moment ago. A field that lives on, like the chat's
   * composer, kept it: "Insert image gallery" wrote into the chat instead of the note.
   *
   * Letting go is clearing it. Obsidian's `activeEditor` answers with the active note whenever
   * nothing else was set, and it refuses to be set to a note — a note written back into it was
   * ignored, and the field stayed. Only an editor that is not a note (another field, still on
   * screen) is put back by name.
   */
  function giveBack(): void {
    // A toolbar press may blur the field before its formatting command runs. That command
    // still belongs to this field, not the note underneath the dialog.
    if (toolbarPress || workspace.activeEditor !== controller.owner) return
    workspace.activeEditor = null
    const previous = previousActive as { editor?: { cm?: EditorView } } | null | undefined
    if (previous && previous !== controller.owner && previous.editor?.cm?.dom?.isConnected) {
      workspace.activeEditor = previous
    }
  }

  function deactivate(): void {
    for (const { scope, binding } of suggestionKeys.splice(0)) scope.unregister(binding)
    if (scopePushed) {
      keys.popScope(controller.scope)
      scopePushed = false
    }
    if (leafRef) {
      workspace.offref(leafRef)
      leafRef = null
      for (const name of KEYBOARD_EVENTS) listenWin?.removeEventListener(name, claimToolbar)
      listenWin = null
    }
  }

  // A link in the text is there to be written, not followed: following it would open the note
  // behind the dialog. The tap puts the cursor where it landed instead.
  const onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null
    if (!target?.closest(LINK)) return
    event.preventDefault()
    event.stopPropagation()
    const cm = controller.editor.cm
    const pos = cm.posAtCoords({ x: event.clientX, y: event.clientY })
    if (pos != null) cm.dispatch({ selection: { anchor: pos } })
    cm.focus()
  }
  host.addEventListener('click', onClick, true)
  const onToolbarPress = (event: Event) => {
    if (!(event.target as Element | null)?.closest?.('.mobile-toolbar')) return
    if (workspace.activeEditor !== controller.owner) {
      if (!host.contains(host.ownerDocument.activeElement)) return
      activate()
    }
    toolbarPress = true
    // Keep the keyboard and native selection in place through the touch. Moving the toolbar
    // on blur can swallow its click; restoring the owner alone does not preserve selection.
    // Cancelling a touch pointer suppresses WebKit's compatibility click. Prevent only
    // mouse focus transfer; touch ownership is held through its click without cancelling it.
    if (
      event.type === 'mousedown' ||
      (event.type === 'pointerdown' && (event as PointerEvent).pointerType !== 'touch')
    )
      event.preventDefault()
  }
  const finishToolbarPress = () => {
    if (!toolbarPress) return
    queueMicrotask(() => {
      if (disposed) return
      toolbarPress = false
      if (!controller.editor.cm.hasFocus) giveBack()
    })
  }
  const stopToolbar = followViewWindow(host, ({ document: doc }) => {
    doc.addEventListener('pointerdown', onToolbarPress, true)
    doc.addEventListener('mousedown', onToolbarPress, true)
    doc.addEventListener('touchstart', onToolbarPress, true)
    doc.addEventListener('click', finishToolbarPress, true)
    doc.addEventListener('pointercancel', finishToolbarPress, true)
    return () => {
      toolbarPress = false
      doc.removeEventListener('pointerdown', onToolbarPress, true)
      doc.removeEventListener('mousedown', onToolbarPress, true)
      doc.removeEventListener('touchstart', onToolbarPress, true)
      doc.removeEventListener('click', finishToolbarPress, true)
      doc.removeEventListener('pointercancel', finishToolbarPress, true)
    }
  })
  embeddedViews.set(host, controller.editor.cm)

  return {
    get: () => controller.get(),
    set: (value: string) => controller.set(value, false),
    focus: () => controller.editor.focus(),
    focusEnd: () => {
      const cm = controller.editor.cm
      cm.dispatch({ selection: { anchor: cm.state.doc.length } })
      cm.focus()
    },
    selection: () => controller.editor.cm.state.selection.main,
    replace: (from: number, to: number, insert: string, cursor: number) => {
      controller.editor.cm.dispatch({
        changes: { from, to, insert },
        selection: { anchor: cursor },
        userEvent: 'input.paste',
        annotations: isolateHistory.of('full') as unknown as Annotation<unknown>,
      })
    },
    cursor: () => controller.editor.cm.state.selection.main.head,
    hasSelection: () => controller.editor.cm.state.selection.ranges.some((r) => !r.empty),
    focusAt: (offset: number) => {
      const cm = controller.editor.cm
      cm.dispatch({ selection: { anchor: Math.min(offset, cm.state.doc.length) } })
      cm.focus()
    },
    get contentEl() {
      return controller.editor.cm.contentDOM
    },
    destroy: () => {
      disposed = true
      toolbarPress = false
      stopToolbar()
      host.removeEventListener('click', onClick, true)
      deactivate()
      giveBack()
      try {
        controller.unload?.()
        controller.destroy?.()
      } catch (error) {
        console.debug('[Abele] Note editor teardown:', error)
      }
      host.empty()
    },
  }
}
