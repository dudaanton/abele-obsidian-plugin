import { t } from '@/i18n'
import { App, Editor, MarkdownView, Notice } from 'obsidian'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { GlobalStore } from '@/stores/GlobalStore'
import { codeAt } from '@/helpers/markdownCode'

const FOOTNOTE_REF_RE = /\[\^(\d+)\]/g
const FOOTNOTE_DEF_RE = /^\[\^(\d+)\]:/

/** The text with everything written in code blanked out, every offset and line kept. */
function withoutCode(text: string): string {
  const inCode = codeAt(text)
  return text.replace(/\S/g, (char, at: number) => (inCode(at) ? '\0' : char))
}

/**
 * Reindex all numeric footnotes so they follow sequential order (1, 2, 3, …)
 * based on the order references appear in the document. Definitions nothing refers to are
 * numbered after them, so no two footnotes end up under one number. Code is left as it is.
 */
export function reindexFootnotes(editor: Editor) {
  const content = editor.getValue()
  const prose = withoutCode(content)

  // Collect references in order of appearance
  const refOrder: string[] = []
  const rest: string[] = []

  for (const line of prose.split('\n')) {
    const found = FOOTNOTE_DEF_RE.test(line) ? rest : refOrder
    for (const match of line.matchAll(FOOTNOTE_REF_RE)) found.push(match[1])
  }

  if (refOrder.length === 0) {
    new Notice(t('screens.footnotes.none'))
    return
  }

  // Build old→new mapping
  const mapping = new Map<string, string>()
  const used = new Set(refOrder).size
  let needsChange = false
  for (const oldLabel of new Set([...refOrder, ...rest])) {
    const newLabel = String(mapping.size + 1)
    mapping.set(oldLabel, newLabel)
    if (oldLabel !== newLabel) needsChange = true
  }

  if (!needsChange) {
    new Notice(t('screens.footnotes.inOrder'))
    return
  }

  // Every label is replaced at once, so no new number meets an old one on the way.
  let result = ''
  let copied = 0
  for (const match of prose.matchAll(FOOTNOTE_REF_RE)) {
    result += `${content.slice(copied, match.index)}[^${mapping.get(match[1])}]`
    copied = match.index + match[0].length
  }
  result += content.slice(copied)

  // Reorder definition blocks to match new numbering
  const resultLines = result.split('\n')
  const proseLines = withoutCode(result).split('\n')
  const defBlocks = extractDefinitionBlocks(resultLines, proseLines)
  const nonDefLines = removeDefinitionBlocks(resultLines, proseLines)

  // Sort definitions by their numeric label
  defBlocks.sort((a, b) => {
    const numA = parseInt(a.label, 10)
    const numB = parseInt(b.label, 10)
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB
    return a.label.localeCompare(b.label)
  })

  // Reassemble: non-def content + blank line + sorted definitions
  while (nonDefLines.length > 0 && nonDefLines[nonDefLines.length - 1].trim() === '') {
    nonDefLines.pop()
  }

  const finalLines = [...nonDefLines]
  if (defBlocks.length > 0) {
    finalLines.push('')
    for (const block of defBlocks) {
      finalLines.push(...block.lines)
    }
  }

  const cursor = editor.getCursor()
  editor.setValue(finalLines.join('\n'))
  editor.setCursor({ line: Math.min(cursor.line, finalLines.length - 1), ch: cursor.ch })

  new Notice(t('screens.footnotes.reindexed', { count: used }))
}

/**
 * Remove a footnote by label: deletes all [^label] references in body text
 * and the [^label]: definition block.
 */
export async function removeFootnote(label: string): Promise<void> {
  const { app } = GlobalStore.getInstance()

  // The note is found before the question is asked, not after. While the dialog is up the
  // workspace has no active Markdown view, and focus is not restored by the time the dialog's
  // promise settles — asking afterwards found nothing and the command quietly did nothing.
  const view = app.workspace.getActiveViewOfType(MarkdownView)
  if (!view) return

  // Asked with Obsidian's own modal rather than `confirm()`: that dialog belongs to the
  // operating system, ignores the theme, and blocks the whole app — see docs/Design.md.
  const confirmed = await askToRemove(app, label)
  if (!confirmed) return

  const editor = view.editor
  const cursor = editor.getCursor()
  const result = withoutFootnote(editor.getValue(), label)

  editor.setValue(result)
  const lineCount = result.split('\n').length
  editor.setCursor({ line: Math.min(cursor.line, lineCount - 1), ch: cursor.ch })
  new Notice(t('screens.footnotes.removed', { label }))
}

/**
 * The note without a footnote: every `[^label]` reference dropped from the prose, and the
 * `[^label]: …` definition dropped along with the indented lines that continue it. Code is left
 * as it is.
 */
export function withoutFootnote(content: string, label: string): string {
  const lines = content.split('\n')
  const prose = withoutCode(content).split('\n')
  const escapedLabel = escapeRegex(label)
  const refRe = new RegExp(`\\[\\^${escapedLabel}\\]`, 'g')
  const defRe = new RegExp(`^\\[\\^${escapedLabel}\\]:\\s*`)
  const result: string[] = []
  let i = 0

  while (i < lines.length) {
    if (defRe.test(prose[i])) {
      // Skip the definition and its continuation lines
      i++
      i = skipContinuationLines(lines, i)
      continue
    }

    let line = ''
    let copied = 0
    for (const match of prose[i].matchAll(refRe)) {
      line += lines[i].slice(copied, match.index)
      copied = match.index + match[0].length
    }
    result.push(line + lines[i].slice(copied))
    i++
  }

  return result.join('\n')
}

/** Asks before a footnote goes. Resolves false if the user closes it any other way. */
function askToRemove(app: App, label: string): Promise<boolean> {
  return confirmDialog({
    title: t('screens.footnotes.ask', { label }),
    message: t('screens.footnotes.askText'),
    confirmText: t('screens.footnotes.remove'),
    confirmTooltip: t('screens.footnotes.removeTip'),
  })
}

// --- helpers ---

/**
 * Skip continuation lines of a footnote definition starting at index i.
 * Returns the index of the first line that is NOT part of the definition.
 */
function skipContinuationLines(lines: string[], i: number): number {
  while (i < lines.length) {
    if (lines[i].trim() === '') {
      // Blank line — peek ahead for indented continuation
      let k = i + 1
      while (k < lines.length && lines[k].trim() === '') k++
      if (k < lines.length && /^(?:\t| {2,})/.test(lines[k])) {
        i = k + 1
        continue
      }
      break
    }
    if (/^(?:\t| {2,})/.test(lines[i])) {
      i++
    } else {
      break
    }
  }
  return i
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface DefinitionBlock {
  label: string
  lines: string[]
  startIndex: number
}

/** `prose` is the same lines with code blanked out: a definition shown in code is not one. */
function extractDefinitionBlocks(lines: string[], prose: string[]): DefinitionBlock[] {
  const blocks: DefinitionBlock[] = []
  let i = 0

  while (i < lines.length) {
    const match = FOOTNOTE_DEF_RE.exec(prose[i])
    if (!match) {
      i++
      continue
    }

    const block: DefinitionBlock = {
      label: match[1],
      lines: [lines[i]],
      startIndex: i,
    }
    i++

    // Collect continuation lines
    while (i < lines.length) {
      if (lines[i].trim() === '') {
        let k = i + 1
        while (k < lines.length && lines[k].trim() === '') k++
        if (k < lines.length && /^(?:\t| {2,})/.test(lines[k])) {
          for (let b = i; b <= k; b++) block.lines.push(lines[b])
          i = k + 1
          continue
        }
        break
      }
      if (/^(?:\t| {2,})/.test(lines[i])) {
        block.lines.push(lines[i])
        i++
      } else {
        break
      }
    }

    blocks.push(block)
  }

  return blocks
}

function removeDefinitionBlocks(lines: string[], prose: string[]): string[] {
  const result: string[] = []
  let i = 0

  while (i < lines.length) {
    if (FOOTNOTE_DEF_RE.test(prose[i])) {
      i++
      i = skipContinuationLines(lines, i)
      continue
    }
    result.push(lines[i])
    i++
  }

  return result
}
