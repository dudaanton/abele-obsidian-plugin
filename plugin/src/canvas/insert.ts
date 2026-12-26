import { externalImageSize, unsupportedHeicNotice } from '@/media/importImageFile'
import { normalizeImageImport } from '@/media/imageImport'
/**
 * What comes onto a canvas from outside it or as a copy of itself: the clipboard, a drop, pictures
 * from this device, and where each of them lands.
 */
import { nanoid } from 'nanoid'
import { t } from '@/i18n'
import { clipOf, copyOps, parseClip } from './core/copy'
import type { CanvasOperation, NodeInput } from './core/edit'
import { bounds, type CanvasGraph } from './core/model'
import { linesOf } from './core/primitives'
import type { CanvasEditorPorts } from './Editor'
import { pastedUrl, PICTURE_TYPES, pictureSize } from './editorKeys'
import { CARD_SIZE } from './input'
import type { CanvasViewer } from './Viewer'

/**
 * Where something new of this size goes: the free place nearest the middle of what is shown,
 * clear of every card there, so a note inserted on a small screen never lands on a card.
 */
export function freePlace(
  viewer: CanvasViewer,
  graph: CanvasGraph | undefined,
  width = 260,
  height = 160
): { x: number; y: number } {
  const region = viewer.visible(),
    gap = 24,
    cx = region.x + region.width / 2 - width / 2,
    cy = region.y + region.height / 2 - height / 2
  const taken = (x: number, y: number) =>
    !!graph?.nodes.some(
      (n) =>
        n.type !== 'group' &&
        x < n.x + n.width + gap &&
        x + width + gap > n.x &&
        y < n.y + n.height + gap &&
        y + height + gap > n.y
    )
  // Whole in the view, clear of the tools across its top, with a margin at the edges.
  const margin = 16 / viewer.camera.zoom,
    top = region.y + viewer.insetTop / viewer.camera.zoom + margin,
    fits = width + 2 * margin <= region.width && height + 2 * margin <= region.height,
    shown = (x: number, y: number) =>
      !fits ||
      (x >= region.x + margin &&
        y >= top &&
        x + width <= region.x + region.width - margin &&
        y + height <= region.y + region.height - margin)
  // Rings of places round the middle, nearest first.
  const step = Math.max(40, Math.min(width, height) / 2)
  let best: { x: number; y: number } | null = null
  for (let ring = 0; ring <= 24 && !best; ring++)
    for (let i = -ring; i <= ring && !best; i++)
      for (const [dx, dy] of [
        [i, -ring],
        [i, ring],
        [-ring, i],
        [ring, i],
      ]) {
        const x = Math.round(cx + dx * step),
          y = Math.round(cy + dy * step)
        if (!taken(x, y) && shown(x, y)) {
          best = { x, y }
          break
        }
      }
  return best ?? { x: Math.round(cx), y: Math.round(cy) }
}
export interface CanvasInsertPorts {
  selected(): ReadonlySet<string>
  /** Words are being written on the canvas, so a paste is theirs. */
  writing(): boolean
  canGesture(): boolean
  /** One batch of edits as one step to undo, and what is picked after it. */
  apply(ops: CanvasOperation[], select?: Set<string>): Promise<void>
  fail(error: unknown): void
  listen(el: HTMLElement, type: string, fn: EventListener): void
}

export class CanvasInsert {
  /** Where the pointer last was over the canvas, in its own units: where a paste lands. */
  private pointerAt: [number, number] | null = null
  /** What was copied, kept here too, for a clipboard the page may not read back. */
  private clipboard = ''

  constructor(
    private readonly viewer: CanvasViewer,
    private readonly host: CanvasEditorPorts,
    private readonly ports: CanvasInsertPorts
  ) {
    ports.listen(viewer.stage, 'pointermove', (event) => {
      const e = event as PointerEvent,
        r = viewer.stage.getBoundingClientRect(),
        cam = viewer.camera
      this.pointerAt = [
        (e.clientX - r.left) / cam.zoom + cam.x,
        (e.clientY - r.top) / cam.zoom + cam.y,
      ]
    })
    ports.listen(viewer.el, 'paste', (event) => void this.paste(event as ClipboardEvent))
    ports.listen(viewer.stage, 'dragover', (event) => {
      const e = event as DragEvent
      if (!this.ports.canGesture()) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    })
    ports.listen(viewer.stage, 'drop', (event) => void this.dropIn(event as DragEvent))
  }
  /** The picked things on the clipboard, as Obsidian Canvas's own JSON, so it pastes anywhere. */
  async copy(): Promise<boolean> {
    const graph = this.host.document()?.session.graph
    if (!graph || !this.ports.selected().size) return false
    const clip = clipOf(graph, this.ports.selected()),
      count =
        clip.nodes.length +
        clip.edges.length +
        linesOf(clip).length +
        (Array.isArray(clip.abele?.ink) ? clip.abele.ink.length : 0)
    const text = JSON.stringify(clip, null, '\t')
    this.clipboard = text
    await this.viewer.el.ownerDocument.defaultView?.navigator.clipboard
      ?.writeText(text)
      .catch(() => {})
    this.host.notice(t('streamC.0e75a6d879b5ea3f', { v1: String(count) }))
    return true
  }
  /** Copies of picked things carried with Alt: they stand where they were let go. */
  async copyBy(ids: ReadonlySet<string>, dx: number, dy: number): Promise<void> {
    const graph = this.host.document()?.session.graph
    if (!graph) return
    const copy = copyOps(clipOf(graph, ids), dx, dy)
    await this.ports.apply(copy.ops, copy.picked)
  }
  /**
   * Pictures chosen from this device, saved beside the canvas's attachments as a pasted one is,
   * each a card at the middle of what is in sight.
   */
  pickPictures(): void {
    const input = this.viewer.el.ownerDocument.win.createEl('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.multiple = true
    // In the page while it is open: a detached field can lose the choice on some WebKit builds.
    input.className = 'abele-canvas-picture-input'
    input.hidden = true
    this.viewer.el.append(input)
    const done = () => input.remove()
    input.addEventListener('cancel', done)
    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? [])
      done()
      if (!files.length) return
      const v = this.viewer.visible()
      void this.place(files, '', [v.x + v.width / 2, v.y + v.height / 2]).catch((error) =>
        this.ports.fail(error)
      )
    })
    input.click()
  }
  /** Where something pasted or dropped lands: at the pointer, else in the middle of the view. */
  private landing(): [number, number] {
    if (this.pointerAt) {
      const v = this.viewer.visible(),
        [x, y] = this.pointerAt
      if (x >= v.x && y >= v.y && x <= v.x + v.width && y <= v.y + v.height) return [x, y]
    }
    const v = this.viewer.visible()
    return [v.x + v.width / 2, v.y + v.height / 2]
  }
  private async paste(event: ClipboardEvent): Promise<void> {
    const target = event.target as HTMLElement | null
    if (
      this.ports.writing() ||
      target?.closest?.('input,textarea,[contenteditable=true]') ||
      !event.clipboardData
    )
      return
    const data = event.clipboardData,
      files = Array.from(data.files),
      text = data.getData('text/plain')
    if (!files.length && !text && !this.clipboard) return
    event.preventDefault()
    try {
      await this.place(files, text || this.clipboard, this.landing())
    } catch (error) {
      this.ports.fail(error)
    }
  }
  private async dropIn(event: DragEvent): Promise<void> {
    if (!event.dataTransfer || !this.ports.canGesture()) return
    event.preventDefault()
    const r = this.viewer.stage.getBoundingClientRect(),
      cam = this.viewer.camera,
      at: [number, number] = [
        (event.clientX - r.left) / cam.zoom + cam.x,
        (event.clientY - r.top) / cam.zoom + cam.y,
      ]
    const paths = this.host.droppedPaths?.(event) ?? []
    try {
      if (paths.length) await this.addFiles(paths, at)
      else
        await this.place(
          Array.from(event.dataTransfer.files),
          event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain'),
          at
        )
    } catch (error) {
      this.ports.fail(error)
    }
  }
  /**
   * Files become cards of their own, saved beside the canvas's attachments first; a copy of
   * canvas cards lands with its middle at the point; a web address becomes a link card, and
   * other words a text card.
   */
  private async place(files: File[], text: string, at: [number, number]): Promise<void> {
    // Whole units, as everything put down by hand is.
    const x = Math.round(at[0]),
      y = Math.round(at[1])
    if (files.length) {
      if (!this.host.saveAttachment) throw new Error('Files cannot be saved here')
      const paths: string[] = [],
        sizes: { width: number; height: number }[] = []
      for (const file of files) {
        const ext = PICTURE_TYPES[file.type]
        const name =
          file.name && file.name !== 'image.png'
            ? file.name
            : `Pasted image ${stamp()}.${ext ?? 'png'}`
        const limit = externalImageSize()
        const incoming =
          limit === undefined ? { name, blob: file } : await normalizeImageImport(name, file, limit)
        if ('unconvertedHeic' in incoming && incoming.unconvertedHeic) {
          unsupportedHeicNotice(incoming.unconvertedHeic)
        }
        const data = await incoming.blob.arrayBuffer()
        const path = await this.host.saveAttachment(incoming.name, data)
        if (!path) continue
        paths.push(path)
        sizes.push(
          ext ? await pictureDimensions(data, incoming.blob.type) : { width: 320, height: 240 }
        )
      }
      return this.addFiles(paths, [x, y], sizes)
    }
    const clip = parseClip(text)
    if (clip && clip.nodes.length + (clip.abele ? 1 : 0)) {
      const box = clip.nodes.length ? bounds(clip.nodes) : { x, y, width: 0, height: 0 }
      const copy = copyOps(
        clip,
        Math.round(x - (box.x + box.width / 2)),
        Math.round(y - (box.y + box.height / 2))
      )
      return this.ports.apply(copy.ops, copy.picked)
    }
    const url = pastedUrl(text)
    const id = nanoid()
    const node: NodeInput = url
      ? { id, kind: 'link', url, x: x - 200, y: y - 120, width: 400, height: 240 }
      : {
          id,
          kind: 'text',
          label: text.trim(),
          x: x - CARD_SIZE.width / 2,
          y: y - CARD_SIZE.height / 2,
          ...CARD_SIZE,
        }
    if (!url && !text.trim()) return
    return this.ports.apply([{ op: 'add_node', node }], new Set([id]))
  }
  /** Files from the vault as cards side by side, the first with its middle at the point. */
  private async addFiles(
    paths: string[],
    [x, y]: [number, number],
    sizes: { width: number; height: number }[] = []
  ): Promise<void> {
    if (!paths.length) return
    let left = Math.round(x - (sizes[0]?.width ?? 320) / 2)
    const ops: CanvasOperation[] = [],
      ids = new Set<string>()
    paths.forEach((file, i) => {
      const size =
        sizes[i] ??
        (/\.md$/i.test(file) ? { width: 400, height: 400 } : { width: 320, height: 240 })
      const id = nanoid()
      ids.add(id)
      ops.push({
        op: 'add_node',
        node: { id, kind: 'note', file, x: left, y: Math.round(y - size.height / 2), ...size },
      })
      left += size.width + 40
    })
    await this.ports.apply(ops, ids)
  }
}

/** A picture's own size, read from its bytes by the browser, scaled to a card. */
async function pictureDimensions(
  data: ArrayBuffer,
  type: string
): Promise<{ width: number; height: number }> {
  if (typeof URL.createObjectURL !== 'function') return pictureSize(0, 0)
  const url = URL.createObjectURL(new Blob([data], { type }))
  try {
    const size = await new Promise<{ width: number; height: number }>((resolve) => {
      const image = new Image()
      const timer = window.setTimeout(() => resolve({ width: 0, height: 0 }), 3000)
      image.onload = () => {
        window.clearTimeout(timer)
        resolve({ width: image.naturalWidth, height: image.naturalHeight })
      }
      image.onerror = () => {
        window.clearTimeout(timer)
        resolve({ width: 0, height: 0 })
      }
      image.src = url
    })
    return pictureSize(size.width, size.height)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The local time as Obsidian names a pasted picture: 20261015093042. */
function stamp(): string {
  const d = new Date(),
    two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
}
