import type { WordEdit } from './edit'

/**
 * What the page shows of a Word document: its paragraphs in order, each with its style, list and
 * the marks on its runs, the tables and pictures where they stand. Read from the package; the page
 * changes nothing itself and hands every change back as a `WordEdit`, one paragraph at a time.
 */
export type WordMark = 'bold' | 'italic' | 'underline' | 'strike'

export interface WordPageRun {
  text: string
  marks?: WordMark[]
  link?: string
}

export interface WordPageParagraph {
  kind: 'paragraph'
  number: number
  runs: WordPageRun[]
  /** The style's id, as the document names it: `Heading1`, `Quote`. */
  style?: string
  list?: 'bullet' | 'decimal'
  /** Kept as Word wrote it: a field, a complex layout. Shown, never edited here. */
  locked?: boolean
  cell?: number
  colSpan?: number
  rowSpan?: number
  images?: WordPageImage[]
  beforeTables?: WordPageTable[]
  afterTables?: WordPageTable[]
}

export interface WordPageImage {
  kind: 'image'
  number: number
  paragraph: number
  src: string
  alt: string
  width: number
  height: number
}

export interface WordPageTable {
  kind: 'table'
  number: number
  rows: WordPageParagraph[][]
}

export type WordPageBlock = WordPageParagraph | WordPageImage | WordPageTable

export interface WordPageStyle {
  id: string
  name: string
}

export interface WordPageModel {
  blocks: WordPageBlock[]
  styles: WordPageStyle[]
  /** Why it cannot be changed here, when it cannot. */
  readOnly?: string
}

/** Letters chosen in a field, or the caret when both ends are one. */
export interface WordRange {
  from: number
  to: number
}

export type WordSaveState =
  | { state: 'idle' | 'saving' | 'saved' }
  /** `changed`: the file is not the one shown, and takes nothing more until it is read again. */
  | { state: 'failed'; reason: string; changed?: boolean }

export type WordPageEdit = WordEdit

/** What one paragraph is to read, typed over what the document has there. */
export interface WordDraft {
  paragraph: number
  text: string
}

/** A paragraph with what is not in the document yet. */
export interface WordUnsaved {
  /** All of it as it was written, a line for every paragraph it was parted into. */
  text: string
  /** What puts it there. Each counts on the one before it: without that one the next has no place. */
  edits: WordPageEdit[]
}

export function tableCells(row: WordPageParagraph[]) {
  const cells: {
    number: number
    colSpan: number
    rowSpan: number
    paragraphs: WordPageParagraph[]
  }[] = []
  for (const p of row) {
    const number = p.cell ?? p.number
    let cell = cells.find((cell) => cell.number === number)
    if (!cell) {
      cell = { number, colSpan: p.colSpan ?? 1, rowSpan: p.rowSpan ?? 1, paragraphs: [] }
      cells.push(cell)
    }
    cell.paragraphs.push(p)
  }
  return cells
}

export const paragraphText = (p: WordPageParagraph) => p.runs.map((r) => r.text).join('')

/** Every paragraph the page holds, those inside tables included, in reading order. */
export const allParagraphs = (model: WordPageModel): WordPageParagraph[] =>
  model.blocks.flatMap((block) =>
    block.kind === 'paragraph'
      ? [block]
      : block.kind === 'table'
        ? block.rows
            .flat()
            .flatMap((p) => [
              ...allParagraphs({ blocks: p.beforeTables ?? [], styles: [] }),
              p,
              ...allParagraphs({ blocks: p.afterTables ?? [], styles: [] }),
            ])
        : []
  )

export const wordCount = (model: WordPageModel) =>
  allParagraphs(model).reduce(
    (sum, p) => sum + (paragraphText(p).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0),
    0
  )

/** A mark is on when every character of the range carries it. */
export function markCovers(
  p: WordPageParagraph,
  mark: WordMark,
  from: number,
  to: number
): boolean {
  if (to <= from) return false
  let at = 0
  for (const run of p.runs) {
    const end = at + run.text.length
    if (end > from && at < to && !run.marks?.includes(mark)) return false
    at = end
  }
  return true
}
