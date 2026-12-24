import { genid } from '@/helpers/vueUtils'
import {
  GalleryImageEntry,
  findGalleryBlocks,
  parseImageLine,
  buildImageLine,
} from '@/helpers/galleryUtils'
import { GlobalStore } from '@/stores/GlobalStore'
import { getEditorForFile } from '@/helpers/vaultUtils'
import { TFile } from 'obsidian'
import { vaultUrl } from '@/helpers/vaultUrl'
import { externalLinkPath } from '@/sync/external/fileAccess'

export class Gallery {
  public readonly id: string
  /** The note this gallery is in, when it is a file; a rendered string of markdown has none. */
  public readonly file: TFile | null
  /** What image links resolve against when there is no file — the renderer's source path. */
  private readonly sourcePath: string
  /**
   * Where the component mounts, when the caller has the element in hand. The editor widget
   * is found by its id in the document instead; a renderer working in a detached element
   * would not be, so it hands the element over.
   */
  public readonly mountEl: HTMLElement | null
  public readonly images: GalleryImageEntry[]
  public readonly layout: string
  public readonly height: number
  public readonly bg: boolean
  /**
   * Drawn where there is no editor to write back to — reading mode, an embed, a script view.
   * The pictures and the viewer work; the header's add, edit, settings and delete do not exist,
   * rather than sitting there and doing nothing.
   */
  public readonly readonly: boolean
  private readonly resolveHeaderLine?: () => number | null

  /** Current file path (follows renames via TFile reference) */
  get filePath(): string {
    return this.file?.path ?? this.sourcePath
  }

  constructor(data: {
    id?: string
    file: TFile | null
    sourcePath?: string
    images: GalleryImageEntry[]
    layout: string
    height: number
    bg: boolean
    readonly?: boolean
    mountEl?: HTMLElement | null
    resolveHeaderLine?: () => number | null
  }) {
    this.id = data.id || genid()
    this.resolveHeaderLine = data.resolveHeaderLine
    this.readonly = data.readonly ?? false
    this.sourcePath = data.sourcePath ?? data.file?.path ?? ''
    this.mountEl = data.mountEl ?? null
    this.file = data.file
    this.images = data.images
    this.height = data.height
    this.bg = data.bg
    this.layout = data.layout
    this.height = data.height
    this.bg = data.bg
  }

  resolveImageUrl(image: GalleryImageEntry): string | null {
    if (image.type === 'remote') {
      return image.path
    }

    const { app } = GlobalStore.getInstance()
    const file = this.resolveImageFile(image)
    if (file) {
      return vaultUrl(app, file)
    }

    return null
  }

  resolveImageFile(image: GalleryImageEntry): TFile | null {
    if (image.type !== 'local') return null
    const { app } = GlobalStore.getInstance()
    const path = externalLinkPath(app, image.path, this.filePath)
    return path ? app.vault.getFileByPath(path) : null
  }

  private findBlockInText(lines: string[]): { headerLine: number; lastImageLine: number } | null {
    const blocks = findGalleryBlocks(lines)
    if (this.resolveHeaderLine) {
      const line = this.resolveHeaderLine()
      const block = blocks.find((candidate) => candidate.headerLine === line)
      return block ? { headerLine: block.headerLine, lastImageLine: block.lastLine } : null
    }

    // A settings write leaves the entity's options unchanged until it is rendered again.
    // Unique complete image content still identifies that block across header edits.
    const contentMatches = blocks.filter(
      (block) =>
        block.images.length === this.images.length &&
        block.images.every((image, index) => image.raw === this.images[index].raw)
    )
    const matches =
      contentMatches.length === 1
        ? contentMatches
        : contentMatches.filter(
            (block) =>
              block.layout === this.layout && block.height === this.height && block.bg === this.bg
          )
    const block = matches.length === 1 ? matches[0] : null
    return block ? { headerLine: block.headerLine, lastImageLine: block.lastLine } : null
  }

  /** Collect actual line numbers for each image (skipping empty lines) */
  private getImageLineNumbers(
    lines: string[],
    block: { headerLine: number; lastImageLine: number }
  ): number[] {
    const lineNums: number[] = []
    for (let j = block.headerLine + 1; j <= block.lastImageLine; j++) {
      if (lines[j].trim() === '' || !parseImageLine(lines[j])) continue
      lineNums.push(j)
    }
    return lineNums
  }

  /** Whether the note took it: false when this gallery is no longer in an open note. */
  addImage(imagePath: string): boolean {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return false

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return false

    const insertLine = block.lastImageLine
    const insertCh = lines[insertLine].length
    editor.replaceRange('\n' + `![[${imagePath}]]`, { line: insertLine, ch: insertCh })
    return true
  }

  /** Whether the note took them, as for `addImage`. */
  addImages(paths: string[]): boolean {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return false

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return false

    const insertLine = block.lastImageLine
    const insertCh = lines[insertLine].length
    const newLines = paths.map((p) => `![[${p}]]`).join('\n')
    editor.replaceRange('\n' + newLines, { line: insertLine, ch: insertCh })
    return true
  }

  removeImage(index: number) {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return

    const imageLines = this.getImageLineNumbers(lines, block)
    if (index < 0 || index >= imageLines.length) return

    const lineNum = imageLines[index]
    const from = { line: lineNum - 1, ch: lines[lineNum - 1].length }
    const to = { line: lineNum, ch: lines[lineNum].length }
    editor.replaceRange('', from, to)
  }

  updateDescription(index: number, description: string) {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return

    const imageLines = this.getImageLineNumbers(lines, block)
    if (index < 0 || index >= imageLines.length) return

    const lineNum = imageLines[index]
    const entry = parseImageLine(lines[lineNum])
    if (!entry) return

    entry.description = description
    const newLine = buildImageLine(entry)
    const from = { line: lineNum, ch: 0 }
    const to = { line: lineNum, ch: lines[lineNum].length }
    editor.replaceRange(newLine, from, to)
  }

  moveImage(index: number, direction: -1 | 1) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= this.images.length) return

    const editor = getEditorForFile(this.filePath)
    if (!editor) return

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return

    const imageLines = this.getImageLineNumbers(lines, block)
    if (index < 0 || index >= imageLines.length) return
    if (targetIndex < 0 || targetIndex >= imageLines.length) return

    const lineA = imageLines[index]
    const lineB = imageLines[targetIndex]

    // Swap the two lines
    const tmp = lines[lineA]
    lines[lineA] = lines[lineB]
    lines[lineB] = tmp
    editor.setValue(lines.join('\n'))
  }

  private buildHeader(layout: string, height: number, bg: boolean): string {
    const opts: string[] = []
    if (layout !== 'grid') opts.push(`layout=${layout}`)
    if (height !== 400) opts.push(`height=${height}`)
    if (!bg) opts.push('bg=false')
    return opts.length > 0 ? `::abele-gallery{${opts.join(',')}}::` : '::abele-gallery::'
  }

  setLayout(newLayout: string) {
    this.updateHeader(newLayout, this.height, this.bg)
  }

  setHeight(newHeight: number) {
    this.updateHeader(this.layout, newHeight, this.bg)
  }

  setBg(newBg: boolean) {
    this.updateHeader(this.layout, this.height, newBg)
  }

  private updateHeader(layout: string, height: number, bg: boolean) {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return

    const from = { line: block.headerLine, ch: 0 }
    const to = { line: block.headerLine, ch: lines[block.headerLine].length }
    editor.replaceRange(this.buildHeader(layout, height, bg), from, to)
  }

  /** Remove only the ::abele-gallery:: header, leaving image links as plain markdown */
  removeHeaderOnly() {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return

    // Delete header line (and its trailing newline if images follow)
    if (block.headerLine < block.lastImageLine) {
      const from = { line: block.headerLine, ch: 0 }
      const to = { line: block.headerLine + 1, ch: 0 }
      editor.replaceRange('', from, to)
    } else {
      // No images — just delete the header line
      const fromLine = block.headerLine > 0 ? block.headerLine - 1 : 0
      const fromCh = block.headerLine > 0 ? lines[block.headerLine - 1].length : 0
      const to = { line: block.headerLine, ch: lines[block.headerLine].length }
      editor.replaceRange('', { line: fromLine, ch: fromCh }, to)
    }
  }

  /** Remove the entire block — header and all image links. False when it was not found. */
  removeBlock(): boolean {
    const editor = getEditorForFile(this.filePath)
    if (!editor) return false

    const lines = editor.getValue().split('\n')
    const block = this.findBlockInText(lines)
    if (!block) return false

    const toLine =
      block.lastImageLine + 1 < lines.length ? block.lastImageLine + 1 : block.lastImageLine
    const toCh = block.lastImageLine + 1 < lines.length ? 0 : lines[block.lastImageLine].length
    // Remove only one boundary newline, so surrounding paragraphs stay separate.
    const atEnd = block.lastImageLine + 1 === lines.length
    const fromLine = atEnd && block.headerLine > 0 ? block.headerLine - 1 : block.headerLine
    const fromCh = atEnd && block.headerLine > 0 ? lines[fromLine].length : 0
    editor.replaceRange('', { line: fromLine, ch: fromCh }, { line: toLine, ch: toCh })
    return true
  }

  cleanup() {
    // nothing to clean up for now
  }
}
