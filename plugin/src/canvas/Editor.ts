/**
 * Human interaction over the existing shared document. Every change applies in memory at once,
 * one undo step each; writing the file is batched by the write scheduler, later and less often.
 *
 * The editor owns what is picked, the tool in hand and the gesture's draft, and turns every action
 * into one step. Its parts own the rest: `editorPanel` the buttons and fields, `cardText` the words
 * being written on a card, `insert` the clipboard and what lands, `documentWrites` the file.
 */
import { nanoid } from 'nanoid'
import { followViewWindow, isDomElement } from '@/helpers/viewDocument'
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import { WIDTHS } from '../drawing/model'
import type { Thickness } from '../ink/thickness'
import { CanvasCardText } from './cardText'
import { clipOf, copyOps } from './core/copy'
import { editCanvas, type CanvasOperation, type NodeInput } from './core/edit'
import { allInkEntries, inkEntries } from './core/ink'
import {
  canvasFingerprint,
  parentsOf,
  SHAPES,
  type CanvasGraph,
  type Rect,
  type Shape,
} from './core/model'
import { pickedOn, type CanvasPicked } from './core/picked'
import { linesOf } from './core/primitives'
import { hitNode, moveIds } from './core/selection'
import type { CanvasSession, GraphTransform } from './core/session'
import { canvasVisibility } from './core/visibility'
import type { CanvasWriteSchedule } from './core/writeScheduler'
import { CanvasDocumentWrites } from './documentWrites'
import { canvasKey, frameAround } from './editorKeys'
import { CanvasEditorPanel, type CanvasField } from './editorPanel'
import {
  CanvasInput,
  CARD_SIZE,
  connectionAt,
  OPPOSITE,
  type CanvasDrop,
  type CanvasInputTool,
} from './input'
import { CanvasInsert, freePlace } from './insert'
import type { CanvasViewer } from './Viewer'

export type { CanvasField } from './editorPanel'

export interface CanvasEditorDocument {
  session: CanvasSession
  file: { path: string }
  draftPath: string | null
  error: string | null
  recovery: unknown
  state: { native: boolean; conflict: boolean }
  writes: { flush(): Promise<boolean> } | null
  beginDraft(): void
  updateDraft(transform: GraphTransform): void
  finishDraft(): void
  cancelDraft(): void
  undoLocal(): void
  redoLocal(): void
  discardDraft(): void
  releaseWriter(retainPending?: boolean): void
  /** Redraws every view of the document, its status line included. */
  notify?(): void
}
export interface CanvasEditorPorts {
  document(): CanvasEditorDocument | null
  /** Writes the document's unwritten human work to its file. */
  publish(document: CanvasEditorDocument): Promise<unknown>
  /** When unwritten work is written; tests shorten it. */
  schedule?: CanvasWriteSchedule
  /** When typed card text becomes a step and is written; tests lengthen or shorten it. */
  textSchedule?: CanvasWriteSchedule
  pickFile(): Promise<string | null>
  pickLink(): Promise<string | null>
  confirmDiscard(): Promise<boolean>
  handoffChoice(): Promise<'stay' | 'retain' | 'discard'>
  notice(message: string): void
  /**
   * Saves a pasted or dropped file next to the canvas's attachments and gives back its path in
   * the vault, or null when nothing could be saved.
   */
  saveAttachment?(name: string, data: ArrayBuffer): Promise<string | null>
  /** The headings of a note, for showing one part of it on a card. */
  noteHeadings?(path: string): Promise<{ heading: string; level: number }[]>
  /** Makes a new note beside the canvas holding these words, and gives back its path. */
  createNote?(name: string, text: string): Promise<string | null>
  /** What a drop from the host's own file list carries, as paths in the vault. */
  droppedPaths?(event: DragEvent): string[]
}
/** The picked things' actions that need no field of their own. */
export type CanvasAction =
  | 'duplicate'
  | 'copy'
  | 'front'
  | 'back'
  | 'delete-with-contents'
  | 'turn-into-note'
/** The gap between what is copied and its copy, which stands beside it to the right. */
const COPY_GAP = 40

const FINGER_KEY = 'abele-canvas-finger-draws'
const readFingerDraws = (): boolean => {
  try {
    return window.localStorage?.getItem(FINGER_KEY) === '1'
  } catch {
    return false
  }
}
const writeFingerDraws = (on: boolean): void => {
  try {
    window.localStorage?.setItem(FINGER_KEY, on ? '1' : '0')
  } catch {
    /* A device that keeps nothing simply asks again next time. */
  }
}

export class CanvasEditor {
  private selected = new Set<string>()
  private multiple = false
  private tool: CanvasInputTool = 'select'
  private readonly panel: CanvasEditorPanel
  private readonly inputAdapter: CanvasInput
  private geometry: { document: CanvasEditorDocument; generation: number; path: string } | null =
    null
  private readonly words: CanvasCardText
  /** A connection let go over empty canvas, waiting for what to make at its end. */
  private drop: CanvasDrop | null = null
  /** A pen has touched this canvas, so it is a device with a Pencil. */
  private penSeen = false
  /** On a device with a Pencil, whether a finger draws too; kept on this device. */
  private fingerDraws = readFingerDraws()
  /** A frame whose name is being written on its label. */
  private naming: string | null = null
  /** A connection or line whose label is being written on the line itself. */
  private labelling: string | null = null
  /** The find bar is open over the canvas. */
  private finding = false
  /** Space held down: the hand, whatever tool is in hand, until it is let go. */
  private spaceHeld = false
  private readonly insert: CanvasInsert
  /** Strokes drawn while the last change was being written, added one by one after it. */
  private held: CanvasOperation[] = []
  private waiting = false
  private destroyed = false
  private readonly writes: CanvasDocumentWrites
  private readonly off: (() => void)[] = []
  private readonly watchers = new Set<() => void>()
  /**
   * The editor as toolbars drawn apart from its own rows of buttons see it: an action is pressed
   * by its label and read back with whether it may run now and whether it is on, so every rule of
   * when an action may run stays here.
   */
  readonly controls = {
    watch: (fn: () => void): (() => void) => {
      this.watchers.add(fn)
      return () => this.watchers.delete(fn)
    },
    tool: (): CanvasInputTool => (this.spaceHeld ? 'pan' : this.tool),
    state: (label: string) => {
      const b = this.panel.buttons.get(label)
      return b
        ? { disabled: b.disabled, hidden: b.hidden, on: b.getAttribute('aria-pressed') === 'true' }
        : { disabled: true, hidden: true, on: false }
    },
    press: (label: string): void => this.panel.buttons.get(label)?.click(),
    value: (field: CanvasField): string => this.panel.field(field).value,
    set: (field: CanvasField, value: string): void => {
      this.panel.field(field).value = value
      // Chrome menus edit the hidden fields without focusing the properties panel.
      // Keep those pending values until Apply reads them.
      this.refresh(false)
    },
    picked: (): CanvasPicked => pickedOn(this.graph(), this.selected),
    editing: (): string | null => this.editing,
    textField: (): HTMLTextAreaElement => this.panel.text,
    /** The frame whose name is being written, so its label opens for writing. */
    naming: (): string | null => this.naming,
    name: (id: string | null): void => {
      this.naming = id
      if (!id) this.regainKeys()
      this.refresh()
    },
    renameFrame: (id: string, label: string): Promise<void> => this.frameOp(id, 'rename', label),
    /** The connection or line whose label is open for writing on the line. */
    labelling: (): string | null => this.labelling,
    editLabel: (id: string | null): void => {
      this.labelling = id
      if (!id) this.regainKeys()
      if (id) this.selected = new Set([id])
      this.refresh()
    },
    saveLabel: (id: string, label: string): Promise<void> => this.saveLabel(id, label),
    /** Whether the find bar is open, and opening or closing it. */
    finding: (): boolean => this.finding,
    setFinding: (on: boolean): void => {
      this.finding = on
      if (!on) this.viewer.el.focus({ preventScroll: true })
      this.refresh()
    },
    /** Picks one thing found and brings it into view. */
    show: (id: string): void => this.show(id),
    /** Takes a tool in hand, as its key or its button does. */
    useTool: (tool: CanvasInputTool): void => this.useTool(tool),
    /** The headings of the picked note, for showing one part of it. */
    headings: (path: string): Promise<{ heading: string; level: number }[]> =>
      this.ports.noteHeadings?.(path) ?? Promise.resolve([]),
    /** Shows one part of a note on its card, from a heading on; empty shows the whole note. */
    showPart: (id: string, subpath: string): Promise<void> => this.showPart(id, subpath),
    /** Adds one part of a note as a card of its own beside the note's card. */
    addPart: (id: string, subpath: string): Promise<void> => this.addPart(id, subpath),
    /** The heading the picked note's card has scrolled to, if it has scrolled past one. */
    foldFrame: (id: string, collapsed: boolean): Promise<void> =>
      this.frameOp(id, collapsed ? 'collapse' : 'expand'),
    /**
     * What the picked things' "more" menu does: a copy beside them, the canvas's own JSON on the
     * clipboard, stacking, and taking a frame away together with what is inside it.
     */
    act: (action: CanvasAction): Promise<void> => this.act(action),
    /** A note on the canvas shows one part of itself, a heading or a block, or all of it. */
    setSubpath: (id: string, subpath: string): Promise<void> =>
      this.patchNode(id, { subpath: subpath || undefined }),
    /** A card pinned in place is picked but not carried or resized by hand. */
    setPinned: (id: string, pinned: boolean): Promise<void> =>
      this.patchNode(id, { abele: { pinned: pinned || undefined } }),
    /** A note shows Abele's header and footer inside its card, or not, whatever the canvas's default. */
    setPanels: (id: string, shown: boolean): Promise<void> =>
      this.patchNode(id, { abele: { panels: shown } }),
    /** Whether the canvas's notes show Abele's header and footer when a card has no choice of its own. */
    notePanels: (): boolean => this.ports.document()?.session.graph.abele?.notePanels === true,
    setNotePanels: (on: boolean): void => {
      const document = this.ready()
      document.beginDraft()
      try {
        document.updateDraft((graph) => ({
          ...graph,
          abele: { ...graph.abele, notePanels: on },
        }))
        document.finishDraft()
      } catch (error) {
        if (document.session.draftActive) document.cancelDraft()
        throw error
      }
      this.writes.changed(document)
    },
    /** A connection let go over nothing, waiting to be told what to make there. */
    drop: (): CanvasDrop | null => this.drop,
    /** Makes a card, a note or a shape at the end of the dropped connection, or nothing. */
    dropAdd: (kind: 'card' | 'note' | 'shape' | null): Promise<void> => this.dropAdd(kind),
    /** A pen has touched the canvas, so a finger moves it rather than drawing unless told to. */
    pencil: (): boolean => this.penSeen,
    fingerDraws: (): boolean => this.fingerDraws,
    setFingerDraws: (on: boolean): void => {
      this.fingerDraws = on
      writeFingerDraws(on)
      this.refresh()
    },
    /** A card, frame or line is being carried or drawn right now. */
    gesturing: (): boolean => !!this.geometry,
    /** The frame a card being carried would land in. */
    landing: (): string | null => this.inputAdapter.landing(),
  }

  constructor(
    readonly viewer: CanvasViewer,
    private readonly ports: CanvasEditorPorts
  ) {
    this.writes = new CanvasDocumentWrites(
      viewer.el,
      {
        document: () => this.ports.document(),
        publish: (document) => this.ports.publish(document),
        settleText: (document) => {
          if (this.words.owns(document)) this.words.settle()
        },
        fail: (error) => this.fail(error),
        refresh: () => this.refresh(),
      },
      ports.schedule
    )
    this.panel = new CanvasEditorPanel(viewer, {
      cancelGesture: () => this.inputAdapter.cancel(),
      setTool: (tool) => (this.tool = tool),
      takeTool: (tool) => this.useTool(tool),
      takeInkTool: (tool) => {
        this.inputAdapter.cancel()
        this.selected.clear()
        this.tool = tool
        this.multiple = false
        this.refresh()
      },
      toggleMultiple: () => {
        this.multiple = !this.multiple
        this.refresh()
      },
      addText: (shape) => this.addText(shape),
      editText: () => this.editText(),
      pick: (kind) => this.pick(kind),
      pickPictures: () => this.insert.pickPictures(),
      openPicked: () => {
        const node = this.node()
        if (node) viewer.openNode(node)
      },
      remove: () => this.remove(),
      group: (ungroup) => this.group(ungroup),
      inkAction: (action) => this.inkAction(action),
      applyShape: () => this.applyShape(),
      applyConnection: () => this.applyConnection(),
      history: (direction) => this.history(direction),
      retry: () => this.retry(),
      discard: () => this.discard(),
      fail: (error) => this.fail(error),
      refresh: () => this.refresh(),
      listen: (el, type, fn) => this.listen(el, type, fn),
    })
    this.words = new CanvasCardText(this.panel.text, {
      document: () => this.ports.document(),
      textSchedule: ports.textSchedule,
      update: (document, ops) => this.update(document, ops),
      changed: (document) => this.writes.changed(document),
      // The words are settled by whoever asks.
      flush: () => this.writes.flush(),
      writeFailing: () => this.writeFailing,
      waiting: () => this.waiting,
      destroyed: () => this.destroyed,
      focusCanvas: () => this.viewer.el.focus({ preventScroll: true }),
      fail: (error) => this.fail(error),
      refresh: () => this.refresh(),
      listen: (el, type, fn) => this.listen(el, type, fn),
    })
    this.inputAdapter = new CanvasInput(viewer, {
      tool: () => (this.spaceHeld ? 'pan' : this.tool),
      brush: (tool) => ({
        color: this.panel.inkColor.value,
        size: WIDTHS[(tool ?? this.tool) === 'marker' ? 'marker' : 'pen'][
          this.panel.inkSize.value as Thickness
        ],
      }),
      pencil: () => ({ eraser: 'eraser', fingerDraws: this.fingerDraws }),
      sawPen: () => {
        this.penSeen = true
        this.refresh()
      },
      enabled: () => this.canGesture(),
      holds: () => {
        const document = this.ports.document()
        return (
          this.waiting &&
          !this.destroyed &&
          !this.editing &&
          !!document &&
          !document.state.native &&
          !document.error &&
          !document.session.conflict
        )
      },
      hold: (op) => {
        this.held.push(op)
        // The last change may have been written while this stroke was still being drawn.
        if (!this.waiting) void this.addHeld()
      },
      selection: () => this.selected,
      select: (ids) => {
        this.selected = ids
        this.refresh()
      },
      multiple: () => this.multiple,
      begin: () => {
        try {
          const document = this.ready()
          this.geometry = {
            document,
            generation: document.session.generation,
            path: document.file.path,
          }
          document.beginDraft()
          this.geometry.generation = document.session.generation
          this.refresh()
          return true
        } catch (error) {
          this.geometry = null
          this.fail(error)
          return false
        }
      },
      valid: () => this.validGeometry(),
      complete: (ops) => {
        void this.completeGeometry(ops).catch((error) => this.fail(error))
      },
      cancel: () => this.cancelGeometry(),
      invalid: (error) => this.fail(error),
      dropped: (drop) => {
        this.drop = drop
        this.refresh()
      },
      placed: (kind, rect) => {
        try {
          this.addText(kind === 'shape' ? (this.panel.shape.value as Shape) : undefined, rect)
          // Put down by an edge, it is brought whole into view so its words can be written.
          this.viewer.reveal(rect)
        } catch (error) {
          this.fail(error)
        }
      },
      copied: (ids, dx, dy) => {
        void this.insert.copyBy(ids, dx, dy).catch((error) => this.fail(error))
      },
    })
    viewer.onDoubleTap = (event) => this.doubleTap(event)
    // A canvas opened in its tab takes the keys at once, so its letters work before any click,
    // unless something else already has them.
    queueMicrotask(() => {
      const doc = viewer.el.ownerDocument
      if (
        !this.destroyed &&
        viewer.el.isConnected &&
        (!doc.activeElement || doc.activeElement === doc.body)
      )
        viewer.el.focus({ preventScroll: true })
    })
    viewer.onWheel = (event) => this.wheel(event)
    this.listen(viewer.el, 'keyup', (event) => {
      if ((event as KeyboardEvent).key === ' ' && this.spaceHeld) {
        this.spaceHeld = false
        viewer.stage.classList.remove('is-panning')
        this.refresh()
      }
    })
    this.listen(viewer.el, 'blur', () => {
      if (this.spaceHeld) {
        this.spaceHeld = false
        viewer.stage.classList.remove('is-panning')
        this.refresh()
      }
    })
    this.insert = new CanvasInsert(viewer, ports, {
      selected: () => this.selected,
      writing: () => !!(this.editing || this.naming || this.labelling),
      canGesture: () => this.canGesture(),
      apply: (ops, select) => this.apply(ops, select),
      fail: (error) => this.fail(error),
      listen: (el, type, fn) => this.listen(el, type, fn),
    })
    viewer.onSelect = (node) => {
      if (this.waiting) return
      // Tapping the canvas ends text editing, as leaving a note does; the text is written.
      if (this.editing) {
        if (this.composing) return
        void this.words.finish()
      }
      this.selected = new Set(node ? [node.id] : [])
      this.refresh()
    }
    viewer.onEditorKey = (event) => this.key(event)
    // Leaving the window or the app writes at once: a phone may stop it in the background.
    this.off.push(
      followViewWindow(viewer.el, (win) => {
        // Work whose write failed waits for the person's own Retry or Discard.
        const leave = (hidden = false): void => {
          if (!this.writeFailing) void this.flush(hidden)
        }
        const blurred = () => leave()
        const hidden = () => {
          if (win.document.visibilityState === 'hidden') leave(true)
        }
        win.addEventListener('blur', blurred)
        win.document.addEventListener('visibilitychange', hidden)
        return () => {
          win.removeEventListener('blur', blurred)
          win.document.removeEventListener('visibilitychange', hidden)
        }
      })
    )
    viewer.onFingersTap = (fingers) =>
      this.panel.buttons.get(fingers === 2 ? 'Undo canvas change' : 'Redo canvas change')?.click()
    this.refresh()
  }
  private listen(el: HTMLElement, type: string, fn: EventListener): void {
    el.addEventListener(type, fn)
    this.off.push(() => el.removeEventListener(type, fn))
  }
  private fail(error: unknown): void {
    this.ports.notice(
      t('streamC.f7b9ae50b6f30312', {
        v1: saidWords(error instanceof Error ? error.message : 'Local failure'),
      })
    )
    this.refresh()
  }
  private graph(): CanvasGraph {
    return this.ports.document()?.session.graph ?? { nodes: [], edges: [] }
  }
  /** The card whose words are being written. */
  private get editing(): string | null {
    return this.words.editing
  }
  /** A word on it is still being composed. */
  private get composing(): boolean {
    return this.words.composing
  }
  private node(graph?: CanvasGraph) {
    return this.selected.size === 1
      ? (graph ?? this.graph()).nodes.find((node) => this.selected.has(node.id))
      : undefined
  }
  /**
   * A new local change may start: unwritten earlier changes and a write in flight do not stop
   * it. A conflict, an uncertain or failed agent write, a rename in progress or native Canvas do.
   */
  private editable(document: CanvasEditorDocument | null): boolean {
    const session = document?.session
    return (
      !!document &&
      !this.destroyed &&
      !this.waiting &&
      !document.state.native &&
      !document.state.conflict &&
      !document.error &&
      !document.recovery &&
      !session.conflict &&
      !session.publicationOutcome &&
      !session.draftActive &&
      // Someone else's write (an agent's) is landing; local edits would not build on it.
      !session.foreignPublication &&
      (!session.dirty || document.draftPath === document.file.path)
    )
  }
  /** The last write of this document failed and its work waits for Retry or Discard. */
  get writeFailing(): boolean {
    return this.writes.failing
  }
  /**
   * Writes all unwritten work now, the words typed so far with it; false when some is still only
   * in memory. With no later to wait for (quitting, a phone's app put away), a word still being
   * composed goes too.
   */
  flush(leaving = false): Promise<boolean> {
    if (this.words.owns(this.ports.document())) this.words.settle(leaving)
    return this.writes.flush()
  }
  private canGesture(): boolean {
    return !this.editing && (this.editable(this.ports.document()) || this.validGeometry())
  }
  private validGeometry(): boolean {
    const g = this.geometry
    // The gesture's own draft; a write of earlier changes landing meanwhile does not end it.
    return (
      !!g &&
      this.ports.document() === g.document &&
      g.path === g.document.file.path &&
      g.document.session.draftActive &&
      !g.document.session.conflict &&
      !g.document.state.conflict &&
      !g.document.state.native &&
      !g.document.error
    )
  }
  private cancelGeometry(): void {
    const g = this.geometry
    this.geometry = null
    if (g?.document.session.draftActive) g.document.cancelDraft()
  }
  private async completeGeometry(ops: CanvasOperation[]): Promise<void> {
    const g = this.geometry
    if (!this.validGeometry()) {
      this.cancelGeometry()
      return
    }
    this.geometry = null
    try {
      this.update(g.document, ops)
      for (const op of ops) {
        if (op.op === 'connect') this.selected = new Set([op.edge.id])
        if (op.op === 'add_line') this.selected = new Set([op.line.id])
        // A connection or line drawn with its tool, the hand goes back to picking, as in
        // Excalidraw and tldraw: the next press picks what was just drawn.
        if (
          (op.op === 'connect' || op.op === 'add_line') &&
          ['connect', 'line', 'arrow'].includes(this.tool)
        )
          this.tool = 'select'
        const frame =
          op.op === 'add_node' && op.node.kind === 'group'
            ? op.node.id
            : op.op === 'group'
              ? op.id
              : null
        if (frame) {
          // A frame just drawn is named at once, and the hand goes back to picking.
          this.selected = new Set([frame])
          this.naming = frame
          this.tool = 'select'
        }
      }
      g.document.finishDraft()
    } catch (error) {
      if (g.document.session.draftActive) g.document.cancelDraft()
      throw error
    }
    this.writes.changed(g.document)
  }
  private ready(): CanvasEditorDocument {
    const document = this.ports.document()
    if (!this.editable(document))
      throw new Error('Canvas is busy or has retained pending work; settle it before editing')
    if (this.viewer.step !== null) this.viewer.go(null, false)
    return document
  }
  private update(document: CanvasEditorDocument, ops: CanvasOperation[]): void {
    document.updateDraft((graph) => editCanvas(graph, ops).graph)
  }
  /** Whether these edits would leave the canvas any different; edits that do not are no step. */
  private changes(document: CanvasEditorDocument, ops: CanvasOperation[]): boolean {
    const graph = document.session.graph
    return canvasFingerprint(editCanvas(graph, ops).graph) !== canvasFingerprint(graph)
  }
  /** One local change, one undo step, written with the next batch. */
  private commit(document: CanvasEditorDocument, ops: CanvasOperation[]): void {
    document.beginDraft()
    try {
      this.update(document, ops)
      document.finishDraft()
    } catch (error) {
      if (document.session.draftActive) document.cancelDraft()
      throw error
    }
    this.writes.changed(document)
  }
  private addText(shape?: Shape, at?: Rect): void {
    const document = this.ready(),
      id = nanoid(),
      place = at ?? {
        ...freePlace(this.viewer, document.session.graph, 260, 160),
        width: 260,
        height: 160,
      },
      parent = frameAround(document.session.graph, place)
    document.beginDraft()
    this.words.own(document)
    this.update(document, [
      {
        op: 'add_node',
        node: {
          id,
          kind: shape ? 'shape' : 'text',
          shape,
          ...(shape && this.panel.shapeColor.value ? { color: this.panel.shapeColor.value } : {}),
          label: '',
          ...place,
          // Put down inside a frame, it is in that frame.
          ...(parent ? { parent } : {}),
        },
      },
    ])
    this.selected = new Set([id])
    this.tool = 'select'
    this.panel.palette.hidden = true
    this.words.show(id, this.node()?.text ?? '')
  }
  private editText(): void {
    const document = this.ports.document(),
      node = this.node()
    if (node?.type !== 'text' || !this.editable(document)) return
    document.beginDraft()
    this.words.own(document)
    this.words.show(node.id, node.text ?? '')
  }
  private async saving(action: () => Promise<unknown>): Promise<void> {
    this.waiting = true
    this.refresh()
    try {
      await action()
    } finally {
      this.waiting = false
      this.refresh()
      if (this.held.length) void this.addHeld()
    }
  }
  /** The next stroke drawn while a change was being written, added as a step of its own. */
  private async addHeld(): Promise<void> {
    const op = this.held.shift()
    if (!op || op.op !== 'add_ink') return
    try {
      this.commit(this.ready(), [op])
    } catch (error) {
      for (const lost of [op, ...this.held.splice(0)])
        if (lost.op === 'add_ink') this.inputAdapter.released(lost.stroke.id)
      return this.fail(error)
    }
    this.inputAdapter.released(op.stroke.id)
    if (this.held.length) void this.addHeld()
  }
  private async retry(): Promise<void> {
    const document = this.ports.document()
    if (!document || this.waiting || !this.writes.writable(document)) return
    await this.flush()
  }
  private async pick(kind: 'file' | 'link'): Promise<void> {
    const original = this.ready(),
      path = original.file.path
    let value: string | null = null
    await this.saving(async () => {
      value = await (kind === 'file' ? this.ports.pickFile() : this.ports.pickLink())
    })
    if (!value) return
    const document = this.ports.document()
    if (original.file.path !== path || document?.file.path !== path)
      throw new Error('Canvas changed while the picker was open; pick again')
    // The picker carries only a new card, not a snapshot to replay. Saves and reloads can
    // advance the generation; build on the current graph after checking it is still editable.
    this.ready()
    const node: NodeInput = {
      id: nanoid(),
      kind: kind === 'file' ? 'note' : 'link',
      ...freePlace(this.viewer, document.session.graph),
      ...(kind === 'file' ? { file: value } : { url: value }),
    }
    this.commit(document, [{ op: 'add_node', node }])
    this.selected = new Set([node.id])
    this.refresh()
  }
  private async applyShape(): Promise<void> {
    const document = this.ready(),
      node = this.node()
    if (node?.type !== 'text') return
    const ops: CanvasOperation[] = [
      {
        op: 'update',
        id: node.id,
        patch: {
          color: this.panel.shapeColor.value,
          styleAttributes: { shape: this.panel.shape.value },
        },
      },
    ]
    if (!this.changes(document, ops)) return
    this.commit(document, ops)
  }
  private connection(graph?: CanvasGraph) {
    if (this.selected.size !== 1) return undefined
    graph ??= this.graph()
    return (
      graph.edges.find((e) => this.selected.has(e.id)) ??
      linesOf(graph).find((l) => this.selected.has(l.id))
    )
  }
  private async applyConnection(): Promise<void> {
    const document = this.ready(),
      element = this.connection()
    if (!element) return
    if (!this.panel.isCurrent(element))
      throw new Error('Connection changed; select it again before applying its style')
    const patch = this.panel.connectionPatch(element)
    if (!Object.keys(patch).length) {
      this.panel.releaseLabel()
      return
    }
    const ops: CanvasOperation[] = [{ op: 'update', id: element.id, patch }]
    if (!this.changes(document, ops)) return
    // Release the keyboard before draft notifications disable the field.
    this.panel.releaseLabel()
    this.commit(document, ops)
    this.panel.applied(this.connection())
  }
  private async inkAction(action: 'color' | 'detach' | 'attach'): Promise<void> {
    const document = this.ready(),
      graph = document.session.graph,
      entries = allInkEntries(graph).filter((e) => this.selected.has(e.stroke.id)),
      cards = graph.nodes.filter((n) => this.selected.has(n.id)),
      target = this.panel.inkAttachment.value || (cards.length === 1 ? cards[0].id : '')
    const ops: CanvasOperation[] =
      action === 'color'
        ? [
            ...entries.map((e) => ({
              op: 'update_ink' as const,
              id: e.stroke.id,
              patch: { color: this.panel.inkColor.value },
            })),
            ...graph.nodes
              .filter((n) => this.selected.has(n.id))
              .map((n) => ({
                op: 'update' as const,
                id: n.id,
                patch: { color: this.panel.inkColor.value },
              })),
          ]
        : entries
            .filter((e) => action === 'attach' || e.node)
            .map((e) => ({
              op: 'attach_ink',
              id: e.stroke.id,
              ...(action === 'attach' ? { node: target } : {}),
            }))
    if (!ops.length || (action === 'attach' && !target)) return
    if (!this.changes(document, ops)) return
    this.commit(document, ops)
  }
  private async remove(): Promise<void> {
    const document = this.ready()
    if (!this.selected.size) return
    // A card takes its ink and its connections with it.
    const graph = document.session.graph
    const owned = new Set([
      ...allInkEntries(graph)
        .filter((e) => e.node && this.selected.has(e.node.id))
        .map((e) => e.stroke.id),
      ...graph.edges
        .filter((e) => this.selected.has(e.fromNode) || this.selected.has(e.toNode))
        .map((e) => e.id),
    ])
    this.commit(
      document,
      [...this.selected].filter((id) => !owned.has(id)).map((id) => ({ op: 'remove', id }))
    )
    this.selected.clear()
    this.refresh()
  }
  private async group(ungroup = false): Promise<void> {
    const document = this.ready(),
      node = this.node()
    if (ungroup ? node?.type !== 'group' : this.selected.size < 1) return
    const id = ungroup ? node.id : nanoid()
    document.beginDraft()
    try {
      this.update(document, [
        ungroup
          ? { op: 'ungroup', id }
          : { op: 'group', id, label: 'Frame', ids: [...this.selected] },
      ])
      this.selected = new Set(ungroup ? [] : [id])
      document.finishDraft()
    } catch (error) {
      if (document.session.draftActive) document.cancelDraft()
      throw error
    }
    if (!ungroup) this.naming = id
    this.writes.changed(document)
  }
  /**
   * The card made at the loose end of a connection stands with its near edge where it was let go,
   * the connection joined to that edge, and a text card or shape opens for its words at once.
   */
  private async dropAdd(kind: 'card' | 'note' | 'shape' | null): Promise<void> {
    const drop = this.drop
    this.drop = null
    if (!drop || !kind || !this.validGeometry()) {
      this.cancelGeometry()
      return this.refresh()
    }
    let file: string | null = null
    if (kind === 'note') {
      file = await this.ports.pickFile()
      if (!file || !this.validGeometry()) {
        this.cancelGeometry()
        return this.refresh()
      }
    }
    const size = kind === 'note' ? { width: 320, height: 240 } : { width: 240, height: 100 },
      toSide = OPPOSITE[drop.side],
      { x, y } = drop.point
    const at = {
      x: Math.round(
        toSide === 'left' ? x : toSide === 'right' ? x - size.width : x - size.width / 2
      ),
      y: Math.round(
        toSide === 'top' ? y : toSide === 'bottom' ? y - size.height : y - size.height / 2
      ),
    }
    const id = nanoid()
    const node: NodeInput =
      kind === 'note'
        ? { id, kind: 'note', file: file, ...at, ...size }
        : {
            id,
            kind: kind === 'shape' ? 'shape' : 'text',
            ...(kind === 'shape' ? { shape: this.panel.shape.value as Shape } : {}),
            label: '',
            ...at,
            ...size,
          }
    await this.completeGeometry([
      { op: 'add_node', node },
      {
        op: 'connect',
        edge: { id: nanoid(), fromNode: drop.source, fromSide: drop.side, toNode: id, toSide },
      },
    ])
    this.selected = new Set([id])
    // The new card stands clear of the tools, so its words can be written in view.
    this.viewer.reveal({ ...at, ...size })
    if (kind !== 'note') this.editText()
    else this.refresh()
  }
  private async act(action: CanvasAction): Promise<void> {
    const graph = this.ports.document()?.session.graph
    if (!graph || !this.selected.size) return
    const picked = graph.nodes.filter((n) => this.selected.has(n.id))
    if (action === 'copy') {
      await this.insert.copy()
      return
    }
    if (action === 'turn-into-note') return this.turnIntoNote()
    const document = this.ready()
    let ops: CanvasOperation[]
    let after: Set<string> | null = null
    if (action === 'front' || action === 'back') {
      ops = [{ op: 'order', ids: [...this.selected], place: action }]
    } else if (action === 'delete-with-contents') {
      const all = moveIds(graph, new Set(picked.map((n) => n.id)))
      // Inner cards first, so no frame's removal promotes a child that is about to go too.
      const parents = parentsOf(graph),
        depth = (id: string) => {
          let d = 0
          for (let p = parents.get(id); p; p = parents.get(p)) d++
          return d
        }
      ops = [...all].sort((a, b) => depth(b) - depth(a)).map((id) => ({ op: 'remove', id }))
      after = new Set()
    } else {
      // A copy of what is picked, frames with what is inside them and the connections among
      // them, standing beside it to the right, so a copied frame never lands on its original.
      const clip = clipOf(graph, this.selected),
        box = pickedOn(this.graph(), this.selected).rect
      if (!box) return
      const copy = copyOps(clip, box.width + COPY_GAP, 0)
      ops = copy.ops
      after = copy.picked
    }
    if (!ops.length) return
    this.commit(document, ops)
    if (after) this.selected = after
    this.refresh()
  }
  /** One change to one card, as a step of its own; one that changes nothing is no step. */
  private async patchNode(id: string, patch: Record<string, unknown>): Promise<void> {
    const document = this.ready(),
      ops: CanvasOperation[] = [{ op: 'update', id, patch }]
    if (!this.changes(document, ops)) return this.refresh()
    this.commit(document, ops)
  }

  /** Renames, folds or unfolds one frame as a single step to undo. */
  private async frameOp(
    id: string,
    action: 'rename' | 'collapse' | 'expand',
    label?: string
  ): Promise<void> {
    if (action === 'rename') {
      this.naming = null
      this.regainKeys()
      // The name's field closes, and the frame's bar comes back over it, before the name is saved.
      this.refresh()
    }
    const document = this.ready(),
      frame = document.session.graph.nodes.find((n) => n.id === id && n.type === 'group')
    if (!frame) return this.refresh()
    const ops: CanvasOperation[] =
      action === 'rename'
        ? [{ op: 'update', id, patch: { label: label?.trim() || 'Frame' } }]
        : [{ op: 'collapse', id, collapsed: action === 'collapse' }]
    if (!this.changes(document, ops)) return this.refresh()
    this.commit(document, ops)
  }
  /** Undo and redo happen in memory at once; the result is written with the next batch. */
  private history(direction: 'undo' | 'redo'): void {
    const document = this.ready()
    if (direction === 'undo') document.undoLocal()
    else document.redoLocal()
    this.writes.changed(document)
  }
  private async discard(): Promise<void> {
    const document = this.ports.document()
    if (
      !document ||
      this.waiting ||
      this.composing ||
      document.session.publicationOutcome ||
      document.recovery ||
      (document.session.busy && !this.words.owns(document))
    )
      return
    const generation = document.session.generation
    await this.saving(async () => {
      if (!(await this.ports.confirmDiscard())) return
      if (
        this.destroyed ||
        this.ports.document() !== document ||
        document.session.generation !== generation
      )
        throw new Error('Canvas changed while confirmation was open; draft was kept')
      document.discardDraft()
      this.writes.settled(document)
      this.words.drop()
    })
  }
  /** The only human native exit: an explicit local retain/discard, never an implicit save. */
  async prepareNative(): Promise<boolean> {
    const document = this.ports.document()
    if (!document) return !this.waiting
    if (this.waiting || this.composing) return false
    this.inputAdapter.cancel()
    if (this.editing) this.words.end()
    // Native Canvas reads the file: write what is only in memory first.
    await this.writes.leave(document)
    if (this.destroyed || this.ports.document() !== document) return false
    if (document.session.busy) {
      this.ports.notice('Another canvas edit is active; finish it before opening native Canvas')
      return false
    }
    if (document.session.dirty) {
      const generation = document.session.generation,
        path = document.file.path
      let choice: 'stay' | 'retain' | 'discard' = 'stay'
      await this.saving(async () => {
        choice = await this.ports.handoffChoice()
      })
      if (
        this.destroyed ||
        this.ports.document() !== document ||
        document.session.generation !== generation ||
        document.file.path !== path ||
        choice === 'stay'
      )
        return false
      if (choice === 'discard') {
        if (document.session.publicationOutcome || document.recovery) {
          this.ports.notice(
            'Use Recover failed canvas change to review and discard this retained change first'
          )
          return false
        }
        document.discardDraft()
      }
    }
    document.releaseWriter(true)
    return true
  }
  refresh(syncProperties = true): void {
    if (this.destroyed) return
    this.inputAdapter?.validate()
    // What is in hand, for what the cards let through: with a pen nothing in a card answers.
    this.viewer.el.dataset.canvasTool = this.tool
    // Every read of the session's graph copies the whole canvas, and this runs on every typed
    // key: one copy serves all of it.
    const document = this.ports.document(),
      graph = this.graph(),
      node = this.node(graph),
      ids = new Set(
        [
          ...graph.nodes,
          ...graph.edges,
          ...linesOf(graph),
          ...inkEntries(graph).map((e) => e.stroke),
          // A connection being pulled, or loose and waiting for its menu, stays picked in the accent.
          ...(this.drop || this.geometry ? linesOf(this.viewer.graph) : []),
        ].map((e) => e.id)
      )
    this.selected = new Set([...this.selected].filter((id) => ids.has(id)))
    this.viewer.selection = this.selected
    this.viewer.writingLabel = this.labelling
    this.viewer.draw()
    this.writes.adopt(document)
    this.panel.render(
      {
        document,
        graph,
        selected: this.selected,
        node,
        connection: this.connection(graph),
        tool: this.tool,
        multiple: this.multiple,
        editing: !!this.editing,
        composing: this.composing,
        ownsDraft: this.words.owns(document),
        gesturing: !!this.geometry,
        waiting: this.waiting,
        blocked: !this.editable(document),
        retained: this.writes.retained(document),
        writable: !!document && this.writes.writable(document),
      },
      syncProperties
    )
    for (const fn of this.watchers) fn()
  }
  private key(event: KeyboardEvent): boolean {
    if (
      this.editing ||
      this.waiting ||
      this.naming ||
      this.labelling ||
      event.isComposing ||
      (isDomElement(event.target) && event.target.closest('button'))
    )
      return false
    if (event.key === ' ' && this.viewer.step === null) {
      // Held Space is the hand, whatever tool is in hand, as in every drawing app.
      if (!this.spaceHeld) {
        this.spaceHeld = true
        this.viewer.stage.classList.add('is-panning')
        this.refresh()
      }
      event.preventDefault()
      return true
    }
    if (event.key === 'Escape' && this.viewer.step === null) {
      this.inputAdapter.cancel()
      this.selected.clear()
      this.tool = 'select'
      this.refresh()
      event.preventDefault()
      return true
    }
    let label: string | null = null
    if (event.key === 'Enter' && this.node()?.type === 'group') {
      this.naming = this.node().id
      this.refresh()
      event.preventDefault()
      return true
    } else if (event.key === 'Enter' && this.connection()) {
      this.labelling = this.connection().id
      this.refresh()
      event.preventDefault()
      return true
    } else if (event.key === 'Enter') label = 'Edit card text'
    const command = label ? null : canvasKey(event, this.tool)
    if (!label && !command) return false
    // With nothing picked, or a walkthrough running, the arrows go through its steps.
    if (command?.kind === 'nudge' && (!this.selected.size || this.viewer.step !== null))
      return false
    event.preventDefault()
    event.stopPropagation()
    if (label) {
      this.panel.buttons.get(label)?.click()
      return true
    }
    const run = (work: () => unknown) => {
      try {
        void Promise.resolve(work()).catch((error) => this.fail(error))
      } catch (error) {
        this.fail(error)
      }
    }
    switch (command.kind) {
      case 'tool': {
        const tool = command.tool
        if (tool === 'note') this.panel.buttons.get('Add note or attachment')?.click()
        else if (tool === 'shape' && this.tool === 'shape') {
          // R again steps through the shapes, the slot wearing each in turn.
          const at = SHAPES.indexOf(this.panel.shape.value as Shape)
          this.panel.shape.value = SHAPES[(at + 1) % SHAPES.length]
          this.refresh()
        } else this.useTool(tool)
        break
      }
      case 'undo':
        this.panel.buttons.get('Undo canvas change')?.click()
        break
      case 'redo':
        this.panel.buttons.get('Redo canvas change')?.click()
        break
      case 'delete':
        this.panel.buttons
          .get(
            this.panel.buttons.get('Delete selected card')?.disabled
              ? 'Delete canvas selection'
              : 'Delete selected card'
          )
          ?.click()
        break
      case 'select-all': {
        const graph = this.ports.document()?.session.graph
        if (!graph) break
        this.selected = new Set([
          ...canvasVisibility(graph).visible.map((n) => n.id),
          ...graph.edges.map((e) => e.id),
          ...linesOf(graph).map((l) => l.id),
          ...inkEntries(graph)
            .filter((e) => !e.node)
            .map((e) => e.stroke.id),
        ])
        this.refresh()
        break
      }
      case 'duplicate':
        run(() => this.act('duplicate'))
        break
      case 'copy':
        run(() => this.insert.copy())
        break
      case 'cut':
        run(async () => {
          if (await this.insert.copy()) await this.remove()
        })
        break
      case 'front':
      case 'back':
        run(() => this.act(command.kind as 'front' | 'back'))
        break
      case 'fit':
        this.viewer.fit()
        break
      case 'fit-selection': {
        const rect = pickedOn(this.graph(), this.selected).rect
        if (rect) this.viewer.focusRegion(rect, true)
        break
      }
      case 'nudge':
        run(() => this.nudge(command.dx, command.dy))
        break
      case 'find':
        this.finding = true
        this.refresh()
        break
    }
    return true
  }
  /**
   * A text card's words become a note of their own, and the card the live note, in the same place
   * with the same connections: one step to undo on the canvas, the note itself left in the vault.
   */
  private async turnIntoNote(): Promise<void> {
    const node = this.node()
    if (node?.type !== 'text' || node.styleAttributes?.shape || !this.ports.createNote) return
    const text = node.text ?? ''
    const first = text
      .split('\n')
      .map((l) =>
        l
          .replace(/^[#>*\-\s]+/, '')
          .replace(/[*_`[\]]/g, '')
          .trim()
      )
      .find(Boolean)
    const name =
      (first ?? 'Untitled')
        .replace(/[\\/:*?"<>|#^]/g, ' ')
        .slice(0, 60)
        .trim() || 'Untitled'
    const file = await this.ports.createNote(name, text)
    if (!file) return
    await this.apply([
      { op: 'update', id: node.id, patch: { type: 'file', file, text: undefined } },
    ])
  }
  /**
   * After writing a name or a label the keys go back to the canvas, so the next Cmd+Z or letter
   * works at once; unless the keys have moved somewhere else on purpose.
   */
  private regainKeys(): void {
    // Looked at once the focus has settled: a click into another field during a blur has not
    // moved the focus yet.
    window.setTimeout(() => {
      const doc = this.viewer.el.ownerDocument,
        active = doc.activeElement
      if (this.destroyed || this.naming || this.labelling || this.editing) return
      const field = active?.closest?.('input,textarea,[contenteditable=true]')
      if (!active || active === doc.body || (this.viewer.el.contains(active) && !field))
        this.viewer.el.focus({ preventScroll: true })
    }, 0)
  }
  /** One thing picked and brought into view, at the zoom it is read at. */
  private show(id: string): void {
    const graph = this.ports.document()?.session.graph
    if (!graph) return
    this.selected = new Set([id])
    this.refresh()
    const rect = pickedOn(this.graph(), this.selected).rect
    if (!rect) return
    const v = this.viewer.visible()
    if (this.viewer.camera.zoom < 0.6 || rect.width > v.width || rect.height > v.height)
      this.viewer.focusRegion(
        { x: rect.x - 200, y: rect.y - 200, width: rect.width + 400, height: rect.height + 400 },
        true
      )
    else this.viewer.reveal(rect, { top: 120, bottom: 48, side: 48 })
  }
  private useTool(tool: CanvasInputTool): void {
    this.inputAdapter.cancel()
    if (['pen', 'marker', 'eraser', 'partial-eraser', 'lasso'].includes(tool)) this.selected.clear()
    this.tool = tool
    this.multiple = false
    this.refresh()
  }
  /** Picked things moved by an arrow key: one step to undo each press. */
  private async nudge(dx: number, dy: number): Promise<void> {
    const graph = this.ports.document()?.session.graph
    if (!graph) return
    // Connections follow their cards and cannot move on their own.
    const ids = [...this.selected].filter((id) => !graph.edges.some((e) => e.id === id))
    if (!ids.length) return
    await this.apply([{ op: 'move', ids, dx, dy }])
  }
  /** One batch of edits as one step to undo, published at once. */
  private async apply(ops: CanvasOperation[], select?: Set<string>): Promise<void> {
    const document = this.ready()
    if (!ops.length) return
    if (!this.changes(document, ops)) return this.refresh()
    this.commit(document, ops)
    if (select) this.selected = select
    this.refresh()
  }
  /** A field focused while the touch is still being handled, so a phone raises its keyboard. */
  private primer: HTMLTextAreaElement | null = null
  /**
   * iOS raises its keyboard only for a field focused during the touch itself; a label or a
   * frame's name is drawn a moment later. Focus moves on to it from this one with the keyboard up.
   */
  private primeKeyboard(): void {
    if (!this.primer) {
      const el = this.viewer.el.ownerDocument.createElementNS(
        'http://www.w3.org/1999/xhtml',
        'textarea'
      ) as HTMLTextAreaElement
      el.className = 'abele-canvas-keyboard-primer'
      el.setAttribute('aria-hidden', 'true')
      el.tabIndex = -1
      this.viewer.el.append(el)
      this.off.push(() => el.remove())
      this.primer = el
    }
    this.primer.focus({ preventScroll: true })
  }
  /**
   * A double click or double tap: write in the card, on the line or in the frame's name; on
   * empty canvas, or empty space inside a frame, a new card there.
   */
  private doubleTap(event: PointerEvent): void {
    const document = this.ports.document()
    if (
      !document ||
      this.waiting ||
      this.editing ||
      this.naming ||
      this.labelling ||
      this.spaceHeld ||
      this.tool !== 'select' ||
      !this.canGesture()
    )
      return
    const doc = this.viewer.el.ownerDocument
    const label = (doc.elementsFromPoint?.(event.clientX, event.clientY) ?? [])
      .map((el) => el.closest<HTMLElement>('[data-frame-id]'))
      .find(Boolean)
    if (label?.dataset.frameId) {
      this.selected = new Set([label.dataset.frameId])
      this.naming = label.dataset.frameId
      this.primeKeyboard()
      return this.refresh()
    }
    const r = this.viewer.stage.getBoundingClientRect(),
      cam = this.viewer.camera,
      x = (event.clientX - r.left) / cam.zoom + cam.x,
      y = (event.clientY - r.top) / cam.zoom + cam.y,
      graph = document.session.graph,
      node = hitNode(graph, x, y)
    if (!node || node.type === 'group') {
      const line = connectionAt(
        graph,
        { x, y },
        (event.pointerType === 'mouse' ? 10 : 22) / cam.zoom
      )
      if (line) {
        this.selected = new Set([line])
        this.labelling = line
        this.primeKeyboard()
        return this.refresh()
      }
    }
    if (node && node.type === 'text') {
      this.selected = new Set([node.id])
      this.refresh()
      return this.editText()
    }
    if (node && node.type !== 'group') return
    try {
      const rect = {
        x: Math.round(x - CARD_SIZE.width / 2),
        y: Math.round(y - CARD_SIZE.height / 2),
        ...CARD_SIZE,
      }
      this.addText(undefined, rect)
      this.viewer.reveal(rect)
    } catch (error) {
      this.fail(error)
    }
  }
  /** The wheel over a picked note reads on inside its card, until its words run out. */
  private wheel(event: WheelEvent): boolean {
    const r = this.viewer.stage.getBoundingClientRect(),
      cam = this.viewer.camera,
      x = (event.clientX - r.left) / cam.zoom + cam.x,
      y = (event.clientY - r.top) / cam.zoom + cam.y,
      graph = this.ports.document()?.session.graph
    const node = graph && hitNode(graph, x, y)
    if (!node || !this.selected.has(node.id) || node.type === 'group') return false
    const body = this.viewer.scroller(node.id)
    if (!body || body.scrollHeight <= body.clientHeight + 8) return false
    const dy = (event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY) / cam.zoom,
      before = body.scrollTop
    body.scrollTop = before + dy
    return body.scrollTop !== before || Math.abs(dy) < 1
  }
  private async saveLabel(id: string, label: string): Promise<void> {
    this.labelling = null
    this.regainKeys()
    const graph = this.ports.document()?.session.graph,
      element =
        graph?.edges.find((e) => e.id === id) ??
        linesOf(graph ?? { nodes: [], edges: [] }).find((l) => l.id === id)
    if (!element || (element.label ?? '') === label.trim()) return this.refresh()
    await this.apply([{ op: 'update', id, patch: { label: label.trim() } }])
  }
  private async showPart(id: string, subpath: string): Promise<void> {
    await this.apply([{ op: 'update', id, patch: { subpath: subpath || undefined } }])
  }
  private async addPart(id: string, subpath: string): Promise<void> {
    const node = this.ports.document()?.session.graph.nodes.find((n) => n.id === id)
    if (!node?.file) return
    const fresh = nanoid()
    await this.apply(
      [
        {
          op: 'add_node',
          node: {
            id: fresh,
            kind: 'note',
            file: node.file,
            ...(subpath ? { subpath } : {}),
            x: node.x + node.width + 60,
            y: node.y,
            width: node.width,
            height: Math.min(node.height, 300),
          },
        },
      ],
      new Set([fresh])
    )
  }
  destroy(): void {
    void this.close()
  }
  /** Closing writes what is only in memory. Resolves false when some of it could not be written. */
  close(): Promise<boolean> {
    if (this.destroyed) return Promise.resolve(true)
    const document = this.ports.document()
    this.inputAdapter.destroy()
    if (this.words.owns(document)) this.words.end()
    this.words.clearTimer()
    const written = document ? this.writes.leave(document) : Promise.resolve(true)
    this.writes.dispose()
    this.destroyed = true
    this.off.splice(0).forEach((fn) => fn())
    this.viewer.onSelect = undefined
    this.viewer.onEditorKey = undefined
    this.viewer.onFingersTap = undefined
    this.viewer.selection = new Set()
    this.panel.remove()
    return written
  }
}
