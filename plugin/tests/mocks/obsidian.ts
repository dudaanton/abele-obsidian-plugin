import { load as yamlLoad } from 'js-yaml'
import { StateField } from '@codemirror/state'
import { fakePrism } from './prism'

/**
 * Minimal stand-in for the `obsidian` module.
 *
 * Vitest aliases `obsidian` to this file, so production code that does
 * `import { TFile } from 'obsidian'` gets these classes — which means `instanceof`
 * checks in the code under test work against fixtures built by `tests/helpers/fakeVault.ts`.
 *
 * Only the surface actually touched by the code under test is implemented. Anything
 * else is deliberately absent so that a test reaching for an unmodelled API fails loudly
 * instead of silently passing against a stub.
 */

export abstract class TAbstractFile {
  path = ''
  name = ''
  parent: TFolder | null = null
}

export class TFile extends TAbstractFile {
  basename = ''
  extension = ''
  stat = { ctime: 0, mtime: 0, size: 0 }
}

export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = []

  isRoot(): boolean {
    return this.path === '/' || this.path === ''
  }
}

/**
 * Obsidian installs these two on every markdown editor: whether the pane is in live preview,
 * and which file it holds. Every editor extension in this plugin reads both, so a test that
 * builds an `EditorState` supplies them with `field.init(...)`. The defaults are what an
 * editor that had neither would report, which is the safe answer: render nothing.
 */
export const editorLivePreviewField = StateField.define<boolean>({
  create: () => false,
  update: (value) => value,
})

export const editorInfoField = StateField.define<{
  file: TFile | null
  editor?: { cm?: unknown }
}>({
  create: () => ({ file: null }),
  update: (value) => value,
})

/**
 * The editor a state belongs to. Obsidian installs it on every editor it makes, the note's own
 * and the small ones it opens inside a table cell — which share the note's `editorInfoField`,
 * so this is what tells them apart.
 */
export const editorEditorField = StateField.define<unknown>({
  create: () => null,
  update: (value) => value,
})

/**
 * A context menu that is built and never shown: what `useMenu` needs to exist for a component
 * with a menu button to mount. The choices are kept so a test can read what would be offered.
 */
export class MenuItem {
  isLabel = false
  setIsLabel(isLabel: boolean): this {
    this.isLabel = isLabel
    return this
  }
  title = ''
  icon = ''
  checked: boolean | null = null
  handler: (() => void) | null = null
  section = ''
  setChecked(checked: boolean | null): this {
    this.checked = checked
    return this
  }
  setTitle(title: string): this {
    this.title = title
    return this
  }
  setIcon(icon: string): this {
    this.icon = icon
    return this
  }
  disabled = false
  warning = false
  setDisabled(disabled = true): this {
    this.disabled = disabled
    return this
  }
  setWarning(warning = true): this {
    this.warning = warning
    return this
  }
  setSection(section: string): this {
    this.section = section
    return this
  }
  onClick(handler: () => void): this {
    this.handler = handler
    return this
  }
}

export class Menu {
  items: MenuItem[] = []
  setUseNativeMenu(): this {
    return this
  }
  addItem(build: (item: MenuItem) => void): this {
    const item = new MenuItem()
    build(item)
    this.items.push(item)
    return this
  }
  addSeparator(): this {
    return this
  }
  showAtPosition(): this {
    return this
  }
  showAtMouseEvent(): this {
    return this
  }
  hideCallbacks: (() => void)[] = []
  onHide(callback: () => void): void {
    this.hideCallbacks.push(callback)
  }
  hide(): this {
    for (const callback of this.hideCallbacks.splice(0)) callback()
    return this
  }
}

// Server-backed tests run in Node and install a visibility-only document stand-in.
import { Window as TestWindow } from 'happy-dom'
let noticeFallback: Document | undefined
function noticeDocument(): Document {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function')
    return document
  return (noticeFallback ??= new TestWindow().document as unknown as Document)
}

export class Notice {
  /**
   * Every notice raised, in order. A notice is often the whole of what a code path does for
   * the user — "script not found" changes nothing else — so tests need to see them.
   * Clear it in a test's setup: nothing else does.
   */
  static readonly shown: string[] = []

  private readonly doc = noticeDocument()
  readonly containerEl = this.doc.createElement('div')
  readonly messageEl = this.doc.createElement('div')

  constructor(public message: string | DocumentFragment) {
    this.containerEl.className = 'notice'
    this.containerEl.append(this.messageEl)
    this.messageEl.append(message)
    this.doc.body.append(this.containerEl)
    // Keep string history as before; rich messages retain the live buttons after the
    // fragment is consumed, just as Obsidian's message element does.
    Notice.shown.push(typeof message === 'string' ? message : (this.messageEl as unknown as string))
  }

  /** A notice that says what stage a long job is at rewrites itself. */
  setMessage(message: string): this {
    this.message = message
    this.messageEl.textContent = message
    Notice.shown.push(message)
    return this
  }

  hide(): void {
    this.containerEl.remove()
  }
}

export type EventRef = { id: string }

/** The app's language; the tests run in English. */
export function getLanguage(): string {
  return 'en'
}

/** Obsidian's own: the frontmatter's tags with a `#`, then the ones written in the body. */
export function getAllTags(cache: {
  frontmatter?: Record<string, unknown>
  tags?: { tag: string }[]
}): string[] {
  const raw = cache.frontmatter?.tags ?? cache.frontmatter?.tag
  const listed = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : []
  const own = listed.filter(Boolean).map((t) => (String(t).startsWith('#') ? String(t) : `#${t}`))
  return [...own, ...(cache.tags ?? []).map((t) => t.tag)]
}

/**
 * Mirrors Obsidian's own `normalizePath`: backslashes become slashes, runs of slashes
 * collapse into one, the outer ones go, a non-breaking or narrow no-break space becomes an
 * ordinary space, and the result is composed.
 *
 * The last two matter. They are why nothing in `ObsidianFileSystem` calls this function on a
 * path the engine handed it — a name would come back spelled differently from the one the
 * ledger holds — and a mock that only collapsed slashes could not tell anyone who put it back.
 */
export function normalizePath(path: string): string {
  return path
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/|\/$/g, '')
    .normalize('NFC')
}

export function stringifyYaml(value: unknown): string {
  return JSON.stringify(value)
}

/**
 * Obsidian's fuzzy match, as far as a test needs it: the query's letters in order, ignoring
 * case and spaces, anywhere in the text. A tighter match scores higher; no match is `null`.
 */
export function prepareFuzzySearch(
  query: string
): (text: string) => { score: number; matches: [number, number][] } | null {
  const letters = query.toLowerCase().replace(/\s+/g, '')
  return (text: string) => {
    const hay = text.toLowerCase()
    let at = -1
    let first = -1
    for (const ch of letters) {
      at = hay.indexOf(ch, at + 1)
      if (at < 0) return null
      if (first < 0) first = at
    }
    const span = first < 0 ? 0 : at - first + 1
    return { score: -(span - letters.length) - first / 100, matches: [] }
  }
}

/**
 * Obsidian's debounce. Tests never exercise the timing behaviour — they call the units that
 * do the work directly — so this passes calls straight through rather than deferring them,
 * which would leave timers dangling after a test finishes.
 */
export function debounce<T extends (...args: never[]) => unknown>(fn: T): T & { cancel(): void } {
  return Object.assign(fn, { cancel() {} })
}

/**
 * Obsidian sanitises with DOMPurify; the mock parses and trusts, which is what tests need.
 * Parsed rather than assigned to `innerHTML`, which the lint forbids even here.
 */
export function sanitizeHTMLToDom(html: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const fragment = document.createDocumentFragment()
  fragment.append(...Array.from(parsed.body.childNodes))
  return fragment
}

/**
 * The real thing, as far as a test is concerned.
 *
 * It used to be `JSON.parse`, which passes for the frontmatter fixtures written as JSON and
 * fails for everything that is actually YAML — a codeblock a person would type, for one.
 */
/** Where a note's properties are, as Obsidian says it: the YAML between the fences. */
export function getFrontMatterInfo(content: string): {
  exists: boolean
  frontmatter: string
  from: number
  to: number
  contentStart: number
} {
  const m = /^---\r?\n([\s\S]*?)\r?\n?---(?:\r?\n|$)/.exec(content)
  if (!m) return { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 }
  return {
    exists: true,
    frontmatter: m[1],
    from: 4,
    to: 4 + m[1].length,
    contentStart: m[0].length,
  }
}

export function parseYaml(raw: string): unknown {
  return yamlLoad(raw)
}

/**
 * Desktop by default. Components that adapt to a narrow screen measure their own element
 * rather than trusting this, so tests drive the layout through a ResizeObserver stub instead
 * of flipping a global flag.
 */
export const Platform = {
  isMobile: false,
  isDesktop: true,
  isDesktopApp: true,
  isMobileApp: false,
  isPhone: false,
  isTablet: false,
}

/**
 * Obsidian adds these to `HTMLElement` itself rather than shipping them as helpers, and
 * components call them directly. happy-dom has no such thing, so they are installed here —
 * on import of this module, exactly as the real plugin API does it.
 */
if (typeof HTMLElement !== 'undefined' && !('empty' in HTMLElement.prototype)) {
  Object.defineProperties(HTMLElement.prototype, {
    empty: {
      value(this: HTMLElement) {
        while (this.firstChild) this.removeChild(this.firstChild)
      },
    },
    addClass: {
      value(this: HTMLElement, ...classes: string[]) {
        this.classList.add(...classes)
      },
    },
    removeClass: {
      value(this: HTMLElement, ...classes: string[]) {
        this.classList.remove(...classes)
      },
    },
    toggleClass: {
      value(this: HTMLElement, classes: string | string[], value: boolean) {
        for (const cls of Array.isArray(classes) ? classes : [classes]) {
          this.classList.toggle(cls, value)
        }
      },
    },
    /**
     * Obsidian's takes either a class name or the same `{ cls, text, attr }` info the element
     * factories take, and appends to `this` either way — `FootnotePlugin` and `CommentPlugin`
     * both build their Vue mount point with the object form.
     */
    createDiv: {
      value(this: HTMLElement, info?: ElInfo | string) {
        return buildEl(this.ownerDocument, 'div', { ...normalizeElInfo(info), parent: this })
      },
    },
    createSpan: {
      value(this: HTMLElement, info?: ElInfo | string) {
        return buildEl(this.ownerDocument, 'span', { ...normalizeElInfo(info), parent: this })
      },
    },
    createEl: {
      value(this: HTMLElement, tag: keyof HTMLElementTagNameMap, info?: ElInfo | string) {
        return buildEl(this.ownerDocument, tag, { ...normalizeElInfo(info), parent: this })
      },
    },
    /** Shows or hides the element, the way Obsidian's does: `display: none` or nothing. */
    toggle: {
      writable: true,
      configurable: true,
      value(this: HTMLElement, show: boolean) {
        this.style.display = show ? '' : 'none'
      },
    },
    /** Obsidian's inline style helpers: plain properties, and custom properties by name. */
    setCssStyles: {
      value(this: HTMLElement, styles: Record<string, string>) {
        Object.assign(this.style, styles)
      },
    },
    setCssProps: {
      value(this: HTMLElement, props: Record<string, string>) {
        for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value)
      },
    },
    detach: {
      value(this: HTMLElement) {
        this.parentElement?.removeChild(this)
      },
    },
    setText: {
      value(this: HTMLElement, text: string) {
        this.textContent = text
      },
    },
    /** Obsidian's `el.trigger(type)` — dispatches a bubbling event of that name. */
    trigger: {
      value(this: HTMLElement, type: string) {
        this.dispatchEvent(new Event(type, { bubbles: true }))
      },
    },
    /** Obsidian's delegated listener: `el.on(event, selector, handler)`. */
    on: {
      value(
        this: HTMLElement,
        event: string,
        selector: string,
        handler: (ev: Event, target: HTMLElement) => void
      ) {
        this.addEventListener(event, (ev: Event) => {
          const target = (ev.target as HTMLElement | null)?.closest(selector)
          if (target instanceof HTMLElement && this.contains(target)) handler(ev, target)
        })
      },
    },
    doc: {
      get(this: HTMLElement) {
        return this.ownerDocument
      },
    },
  })
}

/**
 * Obsidian augments `String` with `contains`, and plugin code uses it in place of `includes`.
 */
if (typeof String !== 'undefined' && !('contains' in String.prototype)) {
  Object.defineProperty(String.prototype, 'contains', {
    value(this: string, needle: string) {
      return this.includes(needle)
    },
  })
}

/**
 * Obsidian's element factories, which it installs as globals rather than exporting. Verified
 * against the running app: the bare `createEl`/`createDiv` build in the **main** document and
 * return the element detached unless `parent` is given, while `doc.win.createDiv()` builds in
 * that window's own document — which is why code that must land in a popout reaches through
 * `ownerDocument.win` instead of calling the global.
 */
type ElInfo = {
  cls?: string
  text?: string
  type?: string
  attr?: Record<string, string>
  parent?: Node
}

/** Both forms Obsidian accepts: a bare class name, or the full info object. */
function normalizeElInfo(info?: ElInfo | string): ElInfo {
  return typeof info === 'string' ? { cls: info } : (info ?? {})
}

function buildEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  info?: ElInfo | string
): HTMLElementTagNameMap[K] {
  const o: ElInfo = normalizeElInfo(info)
  const el = doc.createElement(tag)
  if (o.cls) el.classList.add(...o.cls.split(' '))
  if (o.text) el.textContent = o.text
  if (o.type) el.setAttribute('type', o.type)
  if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, v)
  if (o.parent) o.parent.appendChild(el)
  return el
}

function installElementFactories(win: Window & typeof globalThis): void {
  const doc = win.document
  const g = win as unknown as Record<string, unknown>
  g.createEl = (tag: keyof HTMLElementTagNameMap, info?: ElInfo | string) => buildEl(doc, tag, info)
  g.createDiv = (info?: ElInfo | string) => buildEl(doc, 'div', info)
  g.createSpan = (info?: ElInfo | string) => buildEl(doc, 'span', info)
  g.createFragment = () => doc.createDocumentFragment()
}

/**
 * Obsidian's cross-window type check. A popout window has its own `HTMLElement`, so a plain
 * `instanceof` against the main window's constructor is false there; `instanceOf` compares
 * against the constructor of the node's own window instead.
 */
if (typeof Node !== 'undefined' && !('instanceOf' in Node.prototype)) {
  Object.defineProperty(Node.prototype, 'instanceOf', {
    value(this: Node, type: { new (...args: never[]): unknown }) {
      const win = (this.ownerDocument ?? (this as unknown as Document)).defaultView
      const ctor = win ? (win as unknown as Record<string, unknown>)[type.name] : undefined
      return this instanceof type || (typeof ctor === 'function' && this instanceof ctor)
    },
  })
}

if (typeof window !== 'undefined') {
  installElementFactories(window)

  const g = globalThis as unknown as Record<string, unknown>
  g.activeWindow = window
  g.activeDocument = window.document

  /**
   * Every document Obsidian owns belongs to a window that carries the element factories, and
   * `doc.win.createDiv()` is how code builds an element in *that* window rather than the main
   * one. A document a test conjures up to stand in for a second window has no `defaultView`,
   * so one is synthesised here with the factories bound to it — otherwise the double would
   * report `null` for something the real app always provides.
   */
  // happy-dom's documents inherit from `HTMLDocument.prototype`, and `Document.prototype` is
  // not on their chain — so the property goes on the prototype the live document actually has.
  const documentPrototype = Object.getPrototypeOf(window.document) as object

  const synthesised = new WeakMap<Document, Record<string, unknown>>()

  const windowFor = (doc: Document): Record<string, unknown> => {
    let win = synthesised.get(doc)
    if (!win) {
      win = {
        document: doc,
        createEl: (tag: keyof HTMLElementTagNameMap, info?: ElInfo | string) =>
          buildEl(doc, tag, info),
        createDiv: (info?: ElInfo | string) => buildEl(doc, 'div', info),
        createSpan: (info?: ElInfo | string) => buildEl(doc, 'span', info),
      }
      synthesised.set(doc, win)
    }
    return win
  }

  if (!('win' in documentPrototype)) {
    Object.defineProperty(documentPrototype, 'win', {
      get(this: Document) {
        return this.defaultView ?? windowFor(this)
      },
    })
  }

  // Obsidian puts `win` on every node, not only on documents: code that must schedule a frame
  // or a timer in the window an element actually lives in reaches for `el.win` — which in a
  // popout is not the global one.
  if (!('win' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'win', {
      get(this: Node) {
        const doc = this.ownerDocument ?? (this as unknown as Document)
        return doc.defaultView ?? windowFor(doc)
      },
    })
  }
}

/**
 * Obsidian's type-ahead base for a text field. The real one owns the popup, its placement and
 * the keyboard; none of that is modelled here because none of it is the plugin's code any more.
 * What the plugin still owns — which values match, how one is drawn, what selecting does — is
 * driven directly by the tests.
 */
export abstract class AbstractInputSuggest<T> {
  limit = 100

  /**
   * Not part of Obsidian's API — the suggester attached to a field, for a test that has only the
   * rendered field and wants to type into it and take a line of the list.
   */
  static readonly attachedTo = new WeakMap<HTMLInputElement, AbstractInputSuggest<unknown>>()

  constructor(
    public app: unknown,
    protected textInputEl: HTMLInputElement
  ) {
    AbstractInputSuggest.attachedTo.set(textInputEl, this as AbstractInputSuggest<unknown>)
  }

  /** Not part of Obsidian's API — the list the field would show for what is typed in it. */
  suggestionsNow(): T[] {
    const self = this as unknown as { getSuggestions(q: string): T[] }
    return self.getSuggestions(this.textInputEl.value)
  }

  setValue(value: string): void {
    this.textInputEl.value = value
  }

  getValue(): string {
    return this.textInputEl.value
  }

  open(): void {
    this.closed = false
  }

  close(): void {
    this.closed = true
  }

  /** Not part of Obsidian's API — lets a test assert that selecting dismissed the list. */
  closed = false

  abstract renderSuggestion(value: T, el: HTMLElement): void
  abstract selectSuggestion(value: T, evt?: MouseEvent | KeyboardEvent): void
}

/**
 * Obsidian's select and its search field. Each builds its element in the container it is
 * given, as the real one does, and `onChange` listens to that element — a `change` on the
 * select, an `input` on the field, which is what a suggester's pick fires — so a test can
 * drive either through the DOM exactly as a person would.
 */
export class DropdownComponent {
  selectEl: HTMLSelectElement

  constructor(containerEl: HTMLElement) {
    this.selectEl = containerEl.ownerDocument.createElement('select')
    this.selectEl.classList.add('dropdown')
    containerEl.appendChild(this.selectEl)
  }

  addOption(value: string, display: string): this {
    const option = this.selectEl.ownerDocument.createElement('option')
    option.value = value
    option.textContent = display
    this.selectEl.appendChild(option)
    return this
  }

  addOptions(options: Record<string, string>): this {
    for (const [value, display] of Object.entries(options)) this.addOption(value, display)
    return this
  }

  getValue(): string {
    return this.selectEl.value
  }

  setValue(value: string): this {
    this.selectEl.value = value
    return this
  }

  setDisabled(disabled: boolean): this {
    this.selectEl.disabled = disabled
    return this
  }

  onChange(callback: (value: string) => unknown): this {
    this.selectEl.addEventListener('change', () => void callback(this.selectEl.value))
    return this
  }
}

export class SearchComponent {
  inputEl: HTMLInputElement
  clearButtonEl: HTMLElement

  // Built as Obsidian builds it: the field and its clear button inside a search container.
  constructor(containerEl: HTMLElement) {
    const doc = containerEl.ownerDocument
    const container = doc.createElement('div')
    container.className = 'search-input-container'
    this.inputEl = doc.createElement('input')
    this.inputEl.type = 'search'
    this.clearButtonEl = doc.createElement('div')
    this.clearButtonEl.className = 'search-input-clear-button'
    container.append(this.inputEl, this.clearButtonEl)
    containerEl.appendChild(container)
  }

  getValue(): string {
    return this.inputEl.value
  }

  setValue(value: string): this {
    this.inputEl.value = value
    return this
  }

  setPlaceholder(placeholder: string): this {
    this.inputEl.placeholder = placeholder
    return this
  }

  setDisabled(disabled: boolean): this {
    this.inputEl.disabled = disabled
    return this
  }

  onChange(callback: (value: string) => unknown): this {
    this.inputEl.addEventListener('input', () => void callback(this.inputEl.value))
    return this
  }
}

/**
 * Obsidian's own HTTP, as a type only.
 *
 * Nothing here performs a request: the transport takes `requestUrl` as an argument, so a test
 * hands it a function of its own rather than reaching for the module. These are the shapes
 * that function speaks in.
 */
export interface RequestUrlParam {
  url: string
  method?: string
  contentType?: string
  body?: string | ArrayBuffer
  headers?: Record<string, string>
  throw?: boolean
}

export interface RequestUrlResponse {
  status: number
  headers: Record<string, string>
  arrayBuffer: ArrayBuffer
  json: unknown
  text: string
}

/**
 * The real one goes out through Obsidian rather than the WebView. Nothing under test may make
 * a request that leaves this process, so the export exists — code that imports it has to
 * resolve — and refuses to be called: a test that reaches this line meant to inject a `fetch`
 * of its own and did not.
 */
export function requestUrl(_request: RequestUrlParam): Promise<RequestUrlResponse> {
  throw new Error('requestUrl: a test must supply its own transport')
}

/** Draws a Lucide glyph into an element. Recorded as an attribute so tests can assert it. */
export function setIcon(el: HTMLElement, icon: string): void {
  el.setAttribute('data-icon', icon)
}

/** One of Obsidian's icons as an element, or null for a name it does not have. */
export function getIcon(icon: string): SVGSVGElement | null {
  if (icon.includes('no-such')) return null
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-icon', icon)
  return svg
}

/** The icons Obsidian can draw. A few real Lucide ones, enough for a picker to show a grid. */
export function getIconIds(): string[] {
  return ['lucide-play', 'lucide-download', 'lucide-calendar', 'lucide-check']
}

/**
 * Obsidian's themed tooltip. The real one shows on hover and puts the text on `aria-label`,
 * which is what tests assert against — so this mirrors that rather than inventing an attribute.
 */
export function setTooltip(el: HTMLElement, tooltip: string): void {
  if (tooltip) el.setAttribute('aria-label', tooltip)
  else el.removeAttribute('aria-label')
}

/**
 * Enough of Obsidian's modal for components that mount one: a title, the two elements they
 * reach for, and open/close. `onClose` is overridden by callers, so `close()` calls it.
 */
export class Modal {
  containerEl: HTMLElement = document.createElement('div')
  modalEl: HTMLElement = document.createElement('div')
  titleEl: HTMLElement = document.createElement('div')
  contentEl: HTMLElement = document.createElement('div')
  titleText = ''
  isOpen = false
  /** The dialog's own keys, as Obsidian gives every modal. */
  scope: Scope = new Scope()

  constructor(public app?: unknown) {
    // Obsidian's own class names, so that code finding its dialog from inside finds it here.
    this.containerEl.className = 'modal-container'
    this.modalEl.className = 'modal'
    this.titleEl.className = 'modal-title'
    this.contentEl.className = 'modal-content'
    this.modalEl.append(this.titleEl, this.contentEl)
    this.containerEl.appendChild(this.modalEl)
  }

  setTitle(title: string): this {
    this.titleText = title
    this.titleEl.textContent = title
    return this
  }

  open(): void {
    this.isOpen = true
    document.body.appendChild(this.containerEl)
  }

  close(): void {
    this.isOpen = false
    this.containerEl.remove()
    this.onClose()
  }

  onClose(): void {}
}

/**
 * The pickers Obsidian builds on its modal — a plain list and a fuzzy-matched one. Nothing
 * here picks anything; they exist so that a module defining a subclass can be imported at
 * all, which is what any test mounting a component that offers a picker needs.
 */
export class SuggestModal<T> extends Modal {
  limit = 0
  emptyStateText = ''
  inputEl: HTMLInputElement = document.createElement('input')

  setPlaceholder(): void {}
  setInstructions(_instructions: { command: string; purpose: string }[]): void {}
  getSuggestions(_query: string): T[] | Promise<T[]> {
    return []
  }
  renderSuggestion(_value: T, _el: HTMLElement): void {}
  /** As Obsidian does it: the dialog closes, then the choice is handed on. */
  selectSuggestion(value: T, evt: MouseEvent | KeyboardEvent): void {
    this.close()
    this.onChooseSuggestion(value, evt)
  }
  onChooseSuggestion(_value: T, _evt: unknown): void {}
}

export class FuzzySuggestModal<T> extends SuggestModal<T> {
  getItems(): T[] {
    return []
  }
  getItemText(_item: T): string {
    return ''
  }
  onChooseItem(_item: T, _evt: unknown): void {}
}

type ScopeHandler = (evt: KeyboardEvent, ctx: { modifiers: string; key: string }) => unknown

/**
 * A keymap scope. `handleKey` walks it the way Obsidian's does: the first registration that
 * matches decides, a catch-all (no key, no modifiers) that answers nothing passes the key on,
 * and a scope with nothing to say hands it to its parent. Mod is Cmd on a Mac, Ctrl elsewhere.
 */
export class Scope {
  readonly bindings: Array<{ modifiers: string[] | null; key: string | null }> = []
  private readonly handlers = new Map<object, ScopeHandler>()

  constructor(public parent?: Scope) {}

  static compile(modifiers: string[]): string {
    const real = modifiers.map((m) =>
      m === 'Mod' ? ((Platform as { isMacOS?: boolean }).isMacOS ? 'Meta' : 'Ctrl') : m
    )
    return ['Ctrl', 'Meta', 'Alt', 'Shift'].filter((m) => real.includes(m)).join(',')
  }

  register(modifiers: string[] | null, key: string | null, handler: unknown): object {
    const binding = { modifiers, key }
    this.bindings.push(binding)
    this.handlers.set(binding, handler as ScopeHandler)
    return binding
  }

  unregister(binding: object): void {
    const at = this.bindings.indexOf(binding as (typeof this.bindings)[number])
    if (at >= 0) this.bindings.splice(at, 1)
    this.handlers.delete(binding)
  }

  handleKey(evt: KeyboardEvent, ctx: { modifiers: string; key: string }): unknown {
    for (const binding of this.bindings) {
      const { modifiers, key } = binding
      if (modifiers !== null && Scope.compile(modifiers) !== ctx.modifiers) continue
      if (key && key.toLowerCase() !== ctx.key.toLowerCase()) continue
      const answer = this.handlers.get(binding)?.(evt, ctx)
      if (answer !== undefined) return answer
      if (key !== null || modifiers !== null) return answer
    }
    return this.parent?.handleKey(evt, ctx)
  }
}

/**
 * Only `isModEvent`, as its documentation describes it: Mod (Cmd or Ctrl) or a middle click is a
 * tab, Mod+Alt a split, Mod+Alt+Shift a window. Cmd and Ctrl both count, whatever the platform.
 */
export class Keymap {
  static isModEvent(evt?: MouseEvent | KeyboardEvent | null): 'tab' | 'split' | 'window' | boolean {
    if (!evt) return false
    const mod = evt.metaKey || evt.ctrlKey
    if (!mod) return evt instanceof MouseEvent && evt.button === 1 ? 'tab' : false
    if (evt.altKey && evt.shiftKey) return 'window'
    if (evt.altKey) return 'split'
    return 'tab'
  }
}

// Structural placeholders — present so imports resolve; not behaviourally modelled.
export class App {}
export class Vault {}
export class MetadataCache {}
export class Editor {}
export class MarkdownView {}
/**
 * A leaf that remembers what it was asked to show. `setViewState` is what opens a view in
 * Obsidian; the fake records the state and lets a test attach the view it would have made.
 */
export class WorkspaceLeaf {
  view: unknown = null
  state: unknown = null
  detached = false
  async setViewState(state: { type: string; state?: unknown; active?: boolean }): Promise<void> {
    this.state = state
  }
  detach(): void {
    this.detached = true
  }
  getViewState(): unknown {
    return this.state
  }
}
export class Plugin {}
export class PluginSettingTab {}
export class Setting {}
/** Obsidian's button: a real `<button>` appended to its parent, and the setters it chains. */
export class ButtonComponent {
  buttonEl: HTMLButtonElement
  constructor(containerEl: HTMLElement) {
    this.buttonEl = containerEl.ownerDocument.createElement('button')
    containerEl.appendChild(this.buttonEl)
  }
  setButtonText(text: string): this {
    this.buttonEl.textContent = text
    return this
  }
  setCta(): this {
    this.buttonEl.classList.add('mod-cta')
    return this
  }
  setWarning(): this {
    this.buttonEl.classList.add('mod-warning')
    return this
  }
  setTooltip(text: string): this {
    this.buttonEl.setAttribute('aria-label', text)
    return this
  }
  setDisabled(disabled: boolean): this {
    this.buttonEl.disabled = disabled
    return this
  }
  onClick(handler: (evt: MouseEvent) => void): this {
    this.buttonEl.addEventListener('click', handler)
    return this
  }
}
/**
 * A component is a lifecycle handle: things that render into the DOM take one so their
 * children can be unloaded with them. Children are kept for real, as Obsidian keeps them — a
 * child added to a loaded component is loaded, unloading a component unloads its children
 * first, and `removeChild` unloads the one taken out — so a test can ask whether what a render
 * left behind was let go.
 */
export class Component {
  private _loaded = false
  private _children: Component[] = []
  load(): void {
    if (this._loaded) return
    this._loaded = true
    this.onload()
    for (const child of this._children.slice()) child.load()
  }
  unload(): void {
    if (!this._loaded) return
    this._loaded = false
    for (const child of this._children.splice(0)) child.unload()
    this.onunload()
  }
  onload(): void {}
  onunload(): void {}
  addChild<T>(child: T): T {
    const c = child as unknown as Component
    if (c instanceof Component) {
      this._children.push(c)
      if (this._loaded) c.load()
    }
    return child
  }
  removeChild<T>(child: T): T {
    const at = this._children.indexOf(child as unknown as Component)
    if (at !== -1) {
      this._children.splice(at, 1)
      ;(child as unknown as Component).unload()
    }
    return child
  }
  register(): void {}
  registerEvent(): void {}
  /** Listened to for real, so a test can press what a component draws. */
  registerDomEvent(
    el: EventTarget,
    type: string,
    cb: (e: Event) => unknown,
    options?: AddEventListenerOptions
  ): void {
    el.addEventListener(type, cb, options)
  }
}

/** A component that owns an element; a post-processor hands one to `ctx.addChild`. */
export class MarkdownRenderChild extends Component {
  constructor(public containerEl: HTMLElement) {
    super()
  }
}

/**
 * A pane with a header and a body. Only the shape matters here: everything that renders into
 * one reaches for `containerEl.children[1]`, because that is where Obsidian puts the content
 * and `children[0]` is the header.
 */
export class ItemView extends Component {
  containerEl: HTMLElement
  /** The title bar above the content. Obsidian writes it once on load and never again. */
  titleEl: HTMLElement
  app: unknown

  constructor(public leaf: WorkspaceLeaf) {
    super()
    this.containerEl = document.createElement('div')
    const header = this.containerEl.appendChild(document.createElement('div'))
    this.titleEl = header.appendChild(document.createElement('div'))
    this.titleEl.className = 'view-header-title'
    this.containerEl.appendChild(document.createElement('div'))
  }

  /**
   * The layout round-trip. Obsidian's base keeps nothing; a view that wants something saved
   * overrides both and calls `super.setState` last, which is why the base has to exist.
   */
  async setState(_state: unknown, _result: unknown): Promise<void> {}
  async onOpen(): Promise<void> {}
  addAction(icon: string, title: string, callback: (event: MouseEvent) => unknown): HTMLElement {
    const action = this.containerEl.createDiv({ cls: 'clickable-icon' })
    action.setAttribute('aria-label', title)
    setIcon(action, icon)
    action.addEventListener('click', callback)
    return action
  }
  getState(): Record<string, unknown> {
    return {}
  }
  /** The tab's "more options" menu; the base adds Obsidian's own items, none of them wanted here. */
  onPaneMenu(_menu: unknown, _source: string): void {}
}

/** Obsidian's Bases view. Nothing here uses it; it only has to be a class to extend. */
export class BasesView {}

/** The editor Obsidian gives a plain-text file. Again, only the class is needed. */
export class FileView extends ItemView {}
export class EditableFileView extends FileView {}
export class TextFileView extends ItemView {}

/**
 * Markdown is rendered by Obsidian itself, so there is nothing here to reproduce — the text
 * is written in as text. That is enough for tests that ask what a component put on screen
 * and around it; how the markdown itself comes out is Obsidian's business.
 */
/** Registry only: rendering tests explicitly run processors on the DOM they construct. */
export const MarkdownPreviewRenderer = {
  postProcessors: [] as Array<(el: HTMLElement, ctx?: unknown) => unknown>,
  codeBlockPostProcessors: {} as Record<string, unknown>,
  registerPostProcessor(processor: (el: HTMLElement) => unknown, _order?: number) {
    this.postProcessors.push(processor)
  },
  unregisterPostProcessor(processor: (el: HTMLElement) => unknown) {
    this.postProcessors = this.postProcessors.filter((p) => p !== processor)
  },
}

export const MarkdownRenderer = {
  render: async (
    _app: unknown,
    markdown: string,
    el: HTMLElement,
    _sourcePath: string,
    _component: unknown
  ): Promise<void> => {
    el.setText(markdown)
  },
}

/**
 * Obsidian's bundled Mermaid, as `loadMermaid()` hands it over. Nothing is drawn: `render`
 * returns whatever a test puts in `mermaidStub.render`, which by default is a box of the size
 * the text names — `size 300x120` — so layout arithmetic has numbers to work with.
 */
export const mermaidStub = {
  calls: [] as string[],
  render: async (id: string, text: string): Promise<{ svg: string }> => {
    const size = /size (\d+)x(\d+)/.exec(text)
    const [w, h] = size ? [size[1], size[2]] : ['200', '100']
    return {
      svg: `<svg id="${id}" width="100%" viewBox="0 0 ${w} ${h}" style="max-width: ${w}px;"><defs><marker id="${id}_arrow"></marker></defs><g><path marker-end="url(#${id}_arrow)"></path></g></svg>`,
    }
  },
}

/** Obsidian's Prism, as `loadPrism()` hands it over: a few languages with a few rules. */
export async function loadPrism(): Promise<unknown> {
  return fakePrism
}

/** No PDF.js in a test: a PDF has no picture here. */
export async function loadPdfJs(): Promise<unknown> {
  return null
}

export async function loadMermaid(): Promise<unknown> {
  return {
    render: (id: string, text: string) => {
      mermaidStub.calls.push(text)
      return mermaidStub.render(id, text)
    },
  }
}
