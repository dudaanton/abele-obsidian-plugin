/**
 * The editor's own rows of buttons and fields: what they are made of, what each button presses,
 * and how they show what the editor may do now. Toolbars drawn apart from them press these same
 * buttons and read these same fields.
 */
import { streamCUI } from '@/i18n/streamCLabels'
import { t } from '@/i18n'
import { allInkEntries } from './core/ink'
import { SHAPES, type CanvasEdge, type CanvasNode, type Shape } from './core/model'
import type { CanvasLine } from './core/primitives'
import { canvasVisibility } from './core/visibility'
import { THICKNESSES } from '../ink/thickness'
import type { CanvasEditorDocument } from './Editor'
import type { CanvasInputTool } from './input'
import type { CanvasViewer } from './Viewer'

/** Fields the editor reads its next action's values from, by what they hold. */
export type CanvasField =
  | 'ink-color'
  | 'ink-size'
  | 'shape'
  | 'shape-color'
  | 'label'
  | 'from-end'
  | 'to-end'
  | 'routing'
  | 'connection-color'

/** What the buttons press. */
export interface CanvasPanelActions {
  cancelGesture(): void
  /** Only changes what is in hand; `takeTool` also ends what the last tool was doing. */
  setTool(tool: CanvasInputTool): void
  takeTool(tool: CanvasInputTool): void
  /** A drawing tool in hand lets go of what was picked. */
  takeInkTool(tool: CanvasInputTool): void
  toggleMultiple(): void
  addText(shape?: Shape): void
  editText(): void
  pick(kind: 'file' | 'link'): Promise<void>
  pickPictures(): void
  openPicked(): void
  remove(): Promise<void>
  group(ungroup?: boolean): Promise<void>
  inkAction(action: 'color' | 'detach' | 'attach'): Promise<void>
  applyShape(): Promise<void>
  applyConnection(): Promise<void>
  history(direction: 'undo' | 'redo'): void
  retry(): Promise<void>
  discard(): Promise<void>
  fail(error: unknown): void
  refresh(): void
  listen(el: HTMLElement, type: string, fn: EventListener): void
}

/** What the rows show of the editor. */
export interface CanvasPanelView {
  document: CanvasEditorDocument | null
  selected: ReadonlySet<string>
  /** The one card, or the one connection or line, that is picked. */
  node: CanvasNode | undefined
  connection: CanvasEdge | CanvasLine | undefined
  tool: CanvasInputTool
  multiple: boolean
  /** A card's words are being written; composing, in the middle of a word. */
  editing: boolean
  composing: boolean
  /** The open draft is the words of the card being written here. */
  ownsDraft: boolean
  gesturing: boolean
  waiting: boolean
  /** No new local change may start now. */
  blocked: boolean
  /** Unwritten work that cannot simply be written, and whether it may be tried again. */
  retained: boolean
  writable: boolean
}

export class CanvasEditorPanel {
  readonly buttons = new Map<string, HTMLButtonElement>()
  readonly text: HTMLTextAreaElement
  readonly palette: HTMLElement
  readonly inkColor: HTMLSelectElement
  readonly inkSize: HTMLSelectElement
  readonly inkAttachment: HTMLSelectElement
  readonly shape: HTMLSelectElement
  readonly shapeColor: HTMLSelectElement
  private readonly bar: HTMLElement
  private readonly textRow: HTMLElement
  private readonly status: HTMLElement
  private readonly inkControls: HTMLElement
  private readonly inkSelectionControls: HTMLDetailsElement
  private readonly properties: HTMLDetailsElement
  private readonly label: HTMLInputElement
  private readonly fromEnd: HTMLSelectElement
  private readonly toEnd: HTMLSelectElement
  private readonly routing: HTMLSelectElement
  private readonly color: HTMLSelectElement
  /** The connection the properties were filled from, as it was then. */
  private propertyBaseline = ''
  private propertyId = ''

  constructor(
    viewer: CanvasViewer,
    private readonly actions: CanvasPanelActions
  ) {
    const doc = viewer.el.ownerDocument
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
      doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    this.bar = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div')
    this.bar.className = 'abele-canvas-controls abele-canvas-editor-controls'
    this.textRow = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div')
    this.textRow.className = 'abele-canvas-text-editor'
    this.text = doc.createElementNS(
      'http://www.w3.org/1999/xhtml',
      'textarea'
    ) as HTMLTextAreaElement
    this.text.rows = 4
    this.text.setAttribute('aria-label', t('streamC.fa05c70541d019b0'))
    this.textRow.append(this.text)
    this.status = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div')
    this.status.className = 'abele-canvas-status abele-canvas-editor-status'
    this.status.setAttribute('role', 'status')
    viewer.el.insertBefore(this.bar, viewer.stage)
    viewer.el.insertBefore(this.textRow, viewer.stage)
    viewer.el.insertBefore(this.status, viewer.stage)
    this.palette = make('div')
    this.palette.className = 'abele-canvas-controls abele-canvas-shape-controls'
    this.palette.hidden = true
    viewer.el.insertBefore(this.palette, viewer.stage)
    this.button('Shapes and connections', 'Shapes and lines', () => {
      actions.cancelGesture()
      this.inkControls.hidden = true
      actions.setTool('select')
      this.palette.hidden = !this.palette.hidden
      actions.refresh()
    })
    this.inkControls = make('div')
    this.inkControls.className = 'abele-canvas-controls abele-canvas-shape-controls'
    this.inkControls.hidden = true
    viewer.el.insertBefore(this.inkControls, viewer.stage)
    this.button('Canvas drawing tools', 'Drawing', () => {
      actions.cancelGesture()
      this.inkControls.hidden = !this.inkControls.hidden
      this.palette.hidden = true
      if (this.inkControls.hidden) actions.setTool('select')
      actions.refresh()
    })
    for (const [tool, label, text] of [
      ['pan', 'Navigate canvas', 'Navigate'],
      ['pen', 'Draw with pen', 'Pen'],
      ['marker', 'Draw with marker', 'Marker'],
      ['eraser', 'Erase whole strokes', 'Eraser'],
      ['partial-eraser', 'Erase part of strokes', 'Partial eraser'],
      ['lasso', 'Lasso canvas objects', 'Lasso'],
    ] as const)
      this.button(label, text, () => actions.takeInkTool(tool), this.inkControls)
    this.inkColor = this.select(this.inkControls, 'Canvas ink color', this.colorOptions())
    this.inkSize = this.select(
      this.inkControls,
      'Canvas ink thickness',
      THICKNESSES.map((t) => [t, t])
    )
    this.inkSize.value = 'medium'
    this.inkSelectionControls = make('details')
    this.inkSelectionControls.className = 'abele-canvas-ink-selection'
    const inkSummary = make('summary')
    inkSummary.textContent = t('streamC.b847ffdd0a1bfe55')
    this.inkSelectionControls.append(inkSummary)
    const inkActions = make('div')
    inkActions.className = 'abele-canvas-controls'
    this.inkSelectionControls.append(inkActions)
    this.inkControls.append(this.inkSelectionControls)
    this.button(
      'Toggle lasso multiple selection',
      'Select multiple',
      () => actions.toggleMultiple(),
      inkActions
    )
    this.button('Delete canvas selection', 'Delete', () => actions.remove(), inkActions)
    this.button('Group canvas selection', 'Group', () => actions.group(), inkActions)
    this.button('Ungroup canvas selection', 'Ungroup', () => actions.group(true), inkActions)
    this.button(
      'Recolor canvas selection',
      'Apply color',
      () => actions.inkAction('color'),
      inkActions
    )
    this.button('Detach selected ink', 'Detach ink', () => actions.inkAction('detach'), inkActions)
    this.inkAttachment = this.select(inkActions, 'Ink attachment card', [
      ['', 'Selected card or choose attachment'],
    ])
    this.button('Attach selected ink', 'Attach ink', () => actions.inkAction('attach'), inkActions)
    this.shape = this.select(
      this.palette,
      'Canvas shape',
      SHAPES.map((s) => [s, s.replace(/-/g, ' ')])
    )
    this.shapeColor = this.select(this.palette, 'Shape color', this.colorOptions())
    this.button('Apply selected shape', 'Change shape', () => actions.applyShape(), this.palette)
    this.button(
      'Add canvas shape',
      'Add shape',
      () => actions.addText(this.shape.value as Shape),
      this.palette
    )
    for (const [tool, label, text] of [
      ['select', 'Select canvas objects', 'Select'],
      ['frame', 'Draw frame', 'Frame'],
      ['connect', 'Draw connection', 'Connect'],
      ['line', 'Draw free line', 'Line'],
      ['arrow', 'Draw free arrow', 'Arrow'],
      ['card', 'Place text card', 'Card'],
      ['shape', 'Place canvas shape', 'Place shape'],
    ] as const)
      this.button(label, text, () => actions.takeTool(tool), this.palette)
    this.properties = make('details')
    this.properties.className = 'abele-canvas-connection-properties'
    const summary = make('summary')
    summary.textContent = t('streamC.481269723d697ba4')
    this.properties.append(summary)
    const fields = make('div')
    fields.className = 'abele-canvas-controls'
    this.properties.append(fields)
    this.label = make('input')
    this.label.type = 'text'
    this.label.setAttribute('aria-label', t('streamC.052e8911351abcd4'))
    this.label.placeholder = 'Connection label'
    fields.append(this.label)
    this.button('Apply connection style', 'Apply', () => actions.applyConnection(), fields)
    this.fromEnd = this.select(fields, 'Start arrow', [
      ['none', 'Start: no arrow'],
      ['arrow', 'Start: arrow'],
    ])
    this.toEnd = this.select(fields, 'End arrow', [
      ['none', 'End: no arrow'],
      ['arrow', 'End: arrow'],
    ])
    this.routing = this.select(fields, 'Connection routing', [
      ['bezier', 'Curved'],
      ['square', 'Elbow'],
      ['direct', 'Straight'],
    ])
    this.color = this.select(fields, 'Connection color', this.colorOptions())
    this.button(
      'Reverse connection arrows',
      'Reverse arrows',
      () => {
        const start = this.fromEnd.value
        this.fromEnd.value = this.toEnd.value
        this.toEnd.value = start
        return actions.applyConnection()
      },
      fields
    )
    viewer.el.insertBefore(this.properties, viewer.stage)
    this.button('Add text card', 'Text', () => actions.addText())
    this.button('Add note or attachment', 'File', () => actions.pick('file'))
    this.button('Add link', 'Link', () => actions.pick('link'))
    this.button('Add a picture', 'Picture', () => actions.pickPictures())
    this.button('Edit card text', 'Edit text', () => actions.editText())
    this.button('Open selected card', 'Open', () => actions.openPicked())
    this.button('Delete selected card', 'Delete', () => actions.remove())
    this.button('Toggle multiple selection', 'Select multiple', () => actions.toggleMultiple())
    this.button('Group selected cards', 'Group', () => actions.group())
    this.button('Ungroup selected group', 'Ungroup', () => actions.group(true))
    this.button('Undo canvas change', 'Undo', () => actions.history('undo'))
    this.button('Redo canvas change', 'Redo', () => actions.history('redo'))
    this.button('Retry save', 'Retry save', () => actions.retry())
    this.button('Discard local draft', 'Discard draft…', () => actions.discard())
  }
  private colorOptions(): [string, string][] {
    return [
      ['', 'Default color'],
      ...['1', '2', '3', '4', '5', '6'].map((v, i): [string, string] => [
        v,
        ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple'][i],
      ]),
    ]
  }
  private select(
    parent: HTMLElement,
    label: string,
    options: readonly (readonly [string, string])[]
  ): HTMLSelectElement {
    const select = parent.ownerDocument.createElementNS(
      'http://www.w3.org/1999/xhtml',
      'select'
    ) as HTMLSelectElement
    select.setAttribute('aria-label', streamCUI(label))
    select.title = streamCUI(label)
    for (const [value, text] of options) {
      const option = parent.ownerDocument.createElementNS(
        'http://www.w3.org/1999/xhtml',
        'option'
      ) as HTMLOptionElement
      option.value = value
      option.textContent = streamCUI(text)
      select.append(option)
    }
    parent.append(select)
    return select
  }
  private button(label: string, text: string, action: () => unknown, parent = this.bar): void {
    const button = this.bar.ownerDocument.createElementNS(
      'http://www.w3.org/1999/xhtml',
      'button'
    ) as HTMLButtonElement
    button.type = 'button'
    button.textContent = streamCUI(text)
    button.setAttribute('aria-label', streamCUI(label))
    button.title = streamCUI(label)
    parent.append(button)
    this.buttons.set(label, button)
    this.actions.listen(button, 'click', () => {
      if (button.disabled) return
      try {
        Promise.resolve(action()).catch((error) => this.actions.fail(error))
      } catch (error) {
        this.actions.fail(error)
      }
    })
  }
  field(field: CanvasField): HTMLSelectElement | HTMLInputElement {
    return {
      'ink-color': this.inkColor,
      'ink-size': this.inkSize,
      shape: this.shape,
      'shape-color': this.shapeColor,
      label: this.label,
      'from-end': this.fromEnd,
      'to-end': this.toEnd,
      routing: this.routing,
      'connection-color': this.color,
    }[field]
  }
  /** Whether the properties were filled from this connection as it still is. */
  isCurrent(element: CanvasEdge | CanvasLine): boolean {
    return JSON.stringify(element) === this.propertyBaseline
  }
  /** What the properties would change of this connection. */
  connectionPatch(element: CanvasEdge | CanvasLine): Record<string, unknown> {
    const patch: Record<string, unknown> = {}
    const changed = (key: string, value: string, previous: unknown) => {
      if (value !== previous) patch[key] = value
    }
    changed('label', this.label.value, element.label ?? '')
    changed('fromEnd', this.fromEnd.value, element.fromEnd ?? 'none')
    changed('toEnd', this.toEnd.value, element.toEnd ?? ('fromNode' in element ? 'arrow' : 'none'))
    if (this.color.value !== '__retain') changed('color', this.color.value, element.color ?? '')
    if ('fromNode' in element)
      changed('pathfindingMethod', this.routing.value, element.pathfindingMethod ?? 'bezier')
    return patch
  }
  /** Takes the keyboard away from the label. */
  releaseLabel(): void {
    this.label.blur()
  }
  /** The connection now is as the properties say. */
  applied(element: CanvasEdge | CanvasLine | undefined): void {
    this.propertyBaseline = JSON.stringify(element)
  }
  render(view: CanvasPanelView, syncProperties: boolean): void {
    const { document, selected, node, connection, tool, multiple, waiting, blocked, retained } =
        view,
      session = document?.session,
      graph = session?.graph,
      active = view.editing
    for (const label of [
      'Shapes and connections',
      'Add text card',
      'Add note or attachment',
      'Add link',
      'Add a picture',
      'Edit card text',
      'Open selected card',
      'Delete selected card',
      'Toggle multiple selection',
      'Group selected cards',
      'Ungroup selected group',
    ])
      this.buttons.get(label).hidden = !this.inkControls.hidden || active
    // While card text is typed these are disabled anyway. Folding them gives a phone's keyboard
    // back the canvas, which is what a tap ends the typing on (there is no Save button).
    this.buttons.get('Canvas drawing tools').hidden = active
    const ink = allInkEntries(graph ?? { nodes: [], edges: [] }).filter((e) =>
        selected.has(e.stroke.id)
      ),
      groupable =
        selected.size > 0 &&
        [...selected].every(
          (id) => graph?.nodes.some((n) => n.id === id) || ink.some((e) => e.stroke.id === id)
        )
    this.inkSelectionControls.hidden = tool !== 'lasso'
    const attachment = this.inkAttachment.value
    this.inkAttachment.replaceChildren()
    for (const [value, text] of [
      ['', 'Selected card or choose attachment'],
      ...canvasVisibility(graph ?? { nodes: [], edges: [] }).visible.map((n) => [
        n.id,
        n.type === 'group'
          ? n.label || 'Group'
          : n.type === 'text'
            ? n.text?.slice(0, 40) || 'Text card'
            : n.file || n.url || 'Card',
      ]),
    ]) {
      const option = this.inkAttachment.ownerDocument.createElementNS(
        'http://www.w3.org/1999/xhtml',
        'option'
      ) as HTMLOptionElement
      option.value = value
      option.textContent = text
      this.inkAttachment.append(option)
    }
    this.inkAttachment.value = attachment
    this.inkAttachment.disabled = blocked || !ink.length
    this.buttons.get('Toggle lasso multiple selection').disabled = blocked
    this.buttons
      .get('Toggle lasso multiple selection')
      .setAttribute('aria-pressed', String(multiple))
    this.buttons.get('Delete canvas selection').disabled = blocked || !selected.size
    this.buttons.get('Group canvas selection').disabled = blocked || !groupable
    this.buttons.get('Ungroup canvas selection').disabled = blocked || node?.type !== 'group'
    this.buttons.get('Recolor canvas selection').disabled = blocked || !groupable
    this.buttons.get('Detach selected ink').disabled = blocked || !ink.some((e) => e.node)
    this.buttons.get('Attach selected ink').disabled = blocked || !ink.length
    this.properties.hidden = !connection || active || !this.inkControls.hidden
    if (
      syncProperties &&
      connection &&
      (connection.id !== this.propertyId ||
        !this.properties.contains(this.properties.ownerDocument.activeElement))
    ) {
      this.propertyId = connection.id
      this.propertyBaseline = JSON.stringify(connection)
      this.label.value = connection.label ?? ''
      this.fromEnd.value = connection.fromEnd ?? 'none'
      this.toEnd.value = connection.toEnd ?? ('fromNode' in connection ? 'arrow' : 'none')
      // Unsupported Advanced Canvas routing and custom colours are retained unless explicitly changed.
      const retainOption = (select: HTMLSelectElement, value: string) => {
        if (!Array.from(select.options).some((o) => o.value === value)) {
          const option = select.ownerDocument.createElementNS(
            'http://www.w3.org/1999/xhtml',
            'option'
          ) as HTMLOptionElement
          option.value = value
          option.textContent = t('streamC.039954cf0fa6ff58')
          select.append(option)
        }
        select.value = value
      }
      retainOption(
        this.routing,
        'fromNode' in connection
          ? typeof connection.pathfindingMethod === 'string'
            ? connection.pathfindingMethod
            : 'bezier'
          : 'direct'
      )
      retainOption(
        this.color,
        connection.color && !/^[1-6]$/.test(connection.color)
          ? '__retain'
          : (connection.color ?? '')
      )
    }
    this.routing.disabled = blocked || !connection || !('fromNode' in connection)
    this.buttons.get('Apply selected shape').disabled = blocked || node?.type !== 'text'
    for (const field of [
      this.inkColor,
      this.inkSize,
      this.shape,
      this.shapeColor,
      this.label,
      this.fromEnd,
      this.toEnd,
      this.color,
    ])
      field.disabled = blocked
    for (const label of ['Apply connection style', 'Reverse connection arrows'])
      this.buttons.get(label).disabled = blocked || !connection
    for (const [name, label] of [
      ['pan', 'Navigate canvas'],
      ['pen', 'Draw with pen'],
      ['marker', 'Draw with marker'],
      ['eraser', 'Erase whole strokes'],
      ['partial-eraser', 'Erase part of strokes'],
      ['lasso', 'Lasso canvas objects'],
      ['select', 'Select canvas objects'],
      ['frame', 'Draw frame'],
      ['connect', 'Draw connection'],
      ['line', 'Draw free line'],
      ['arrow', 'Draw free arrow'],
    ] as const) {
      this.buttons.get(label).disabled = blocked
      this.buttons.get(label).setAttribute('aria-pressed', String(tool === name))
    }
    for (const label of [
      'Add text card',
      'Add note or attachment',
      'Add link',
      'Add a picture',
      'Add canvas shape',
    ])
      this.buttons.get(label).disabled = blocked
    this.buttons.get('Edit card text').disabled =
      !document ||
      waiting ||
      active ||
      node?.type !== 'text' ||
      !!document.error ||
      document.state.native ||
      blocked
    this.buttons.get('Open selected card').disabled =
      active || !node || !['file', 'link'].includes(node.type)
    this.buttons.get('Delete selected card').disabled = blocked || !selected.size
    this.buttons.get('Toggle multiple selection').disabled = blocked
    this.buttons.get('Toggle multiple selection').setAttribute('aria-pressed', String(multiple))
    this.buttons.get('Group selected cards').disabled =
      blocked ||
      selected.size < 2 ||
      [...selected].some((id) => !graph?.nodes.some((n) => n.id === id))
    this.buttons.get('Ungroup selected group').disabled = blocked || node?.type !== 'group'
    for (const direction of ['undo', 'redo'] as const)
      this.buttons.get(
        direction === 'undo' ? 'Undo canvas change' : 'Redo canvas change'
      ).disabled = blocked || !session?.localHistory[direction]
    this.textRow.hidden = !active
    const retry = this.buttons.get('Retry save'),
      discard = this.buttons.get('Discard local draft')
    // A live gesture is a preview, not retained work to retry/discard. On a narrow screen
    // these extra buttons wrap and move the stage underneath the captured pointer.
    // Text being typed is written as it goes, so a failed write offers Retry while typing too.
    retry.hidden =
      view.gesturing || !retained || !!document?.recovery || !!session?.publicationOutcome
    retry.disabled = waiting || !document || !view.writable
    discard.hidden =
      view.gesturing || !retained || !!document?.recovery || !!session?.publicationOutcome
    discard.disabled = waiting || view.composing || (!!session?.busy && !view.ownsDraft)
    const penHint = t('streamC.457e7e91a3fe2e28')
    const eraserHint = t('streamC.fcc47565254eaf00')
    this.status.textContent = view.gesturing
      ? tool === 'pen' || tool === 'marker'
        ? penHint
        : tool === 'eraser' || tool === 'partial-eraser'
          ? eraserHint
          : t('streamC.25a31d11602c91ed')
      : retained
        ? t('streamC.f279db8d921ff3d0') +
          (session.conflict || (document.draftPath && document.draftPath !== document.file.path)
            ? t('streamC.561e76edd2ead70e')
            : '') +
          (!document.draftPath && !document.recovery && !session.publicationOutcome
            ? t('streamC.3c773ee737f2e8f9')
            : '')
        : waiting
          ? t('streamC.48ea1c88b1564839')
          : selected.size
            ? selected.size === 1
              ? t('streamC.d4ade37b33886e61', {
                  v1: String(node?.type ?? (ink.length ? 'stroke' : 'connection')),
                })
              : t('streamC.bc70fd8cafb9d70f', { v1: String(selected.size) })
            : tool === 'lasso'
              ? t('streamC.d41bb075722fed4a')
              : tool === 'eraser' || tool === 'partial-eraser'
                ? eraserHint
                : tool === 'pen' || tool === 'marker'
                  ? penHint
                  : tool === 'connect'
                    ? t('streamC.8a08f7993bfe5d71')
                    : tool === 'line' || tool === 'arrow'
                      ? t('streamC.50b7e42bb305982a')
                      : ''
  }
  remove(): void {
    this.bar.remove()
    this.textRow.remove()
    this.status.remove()
    this.palette.remove()
    this.inkControls.remove()
    this.properties.remove()
  }
}
