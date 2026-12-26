import dayjs from 'dayjs'
import { MarkdownView, Notice, type Editor, type Plugin, type TFile } from 'obsidian'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import type { Annotation } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'
import {
  externalImageSize,
  processImportNote,
  storeIncoming,
  unsupportedHeicNotice,
} from './importImageFile'
import { canCompressImport, normalizeImageImport } from './imageImport'

interface ImportRange {
  from: number
  to: number
}

export function registerEditorImageImports(plugin: Plugin): void {
  const ranges = new WeakMap<EditorView, Set<ImportRange>>()
  plugin.registerEditorExtension(
    EditorView.updateListener.of(({ view, changes }) => {
      for (const range of ranges.get(view) ?? []) {
        range.from = changes.mapPos(range.from, 1)
        range.to = Math.max(range.from, changes.mapPos(range.to, -1))
      }
    })
  )

  const handle = async (
    event: ClipboardEvent | DragEvent,
    transfer: DataTransfer | null,
    editor: Editor,
    sourceFile: () => TFile | null,
    drop = false
  ) => {
    const limit = externalImageSize()
    const note = sourceFile()
    const files = Array.from(transfer?.files ?? [])
    const hostEditor = editor as Editor & { activeCM?: EditorView; cm?: EditorView }
    const view = hostEditor.activeCM ?? hostEditor.cm
    if (
      limit === undefined ||
      !note ||
      !view ||
      event.defaultPrevented ||
      !files.length ||
      !files.every((file) => canCompressImport(file.name, file.type))
    )
      return

    const selection = view.state.selection.main
    const point = drop
      ? view.posAtCoords({ x: (event as DragEvent).clientX, y: (event as DragEvent).clientY })
      : null
    if (drop && point === null) return
    const range = { from: point ?? selection.from, to: point ?? selection.to }
    const originalRange = { ...range }
    const originalText = view.state.doc
    const reportFailure = (name: string, error: unknown) =>
      new Notice(t('screens.chatAttach.importFailed', { name, reason: errorWords(error) }))
    event.preventDefault()
    const pastedName = 'Pasted image ' + dayjs().format('YYYYMMDDHHmmss')
    const pending = ranges.get(view) ?? new Set<ImportRange>()
    ranges.set(view, pending)
    pending.add(range)
    const links: string[] = []
    const { fileManager } = plugin.app
    try {
      for (const file of files) {
        try {
          // The host names every pasted picture this way; a dropped file keeps its own name.
          const extension = /\.[^./]+$/.exec(file.name)?.[0] ?? ''
          const name = drop ? file.name : pastedName + extension
          const incoming = await normalizeImageImport(name, file, limit)
          if (incoming.unconvertedHeic) unsupportedHeicNotice(incoming.unconvertedHeic)
          const target = await fileManager.getAvailablePathForAttachment(incoming.name, note.path)
          const saved = await storeIncoming(plugin.app, { name: target, blob: incoming.blob })
          links.push('!' + fileManager.generateMarkdownLink(saved, note.path))
        } catch (error) {
          console.error('[Abele] image attachment import failed', error)
          reportFailure(file.name, error)
        }
      }
      if (!links.length) return
      const insert = links.join('\n')
      if (
        sourceFile() === note &&
        (hostEditor.activeCM ?? hostEditor.cm) === view &&
        view.dom.isConnected
      ) {
        view.dispatch({
          changes: { ...range, insert },
          annotations: isolateHistory.of('full') as unknown as Annotation<unknown>,
          userEvent: drop ? 'input.drop' : 'input.paste',
        })
        return
      }

      const original = originalText.toString()
      const replacement = (current: string) =>
        current === original
          ? { ...originalRange, insert }
          : {
              from: current.length,
              to: current.length,
              insert: current.endsWith('\n') ? insert : '\n' + insert,
            }
      const open = workspace
        .getLeavesOfType('markdown')
        .map((leaf) => leaf.view)
        .find(
          (candidate): candidate is MarkdownView =>
            candidate instanceof MarkdownView && candidate.file === note
        )
      if (open?.editor) {
        const { from, to, insert: embeds } = replacement(open.editor.getValue())
        open.editor.replaceRange(embeds, open.editor.offsetToPos(from), open.editor.offsetToPos(to))
      } else {
        await processImportNote(plugin.app, note, (current) => {
          const { from, to, insert: embeds } = replacement(current)
          return current.slice(0, from) + embeds + current.slice(to)
        })
      }
    } catch (error) {
      console.error('[Abele] image attachment embed failed', error)
      reportFailure(note.path, error)
    } finally {
      pending.delete(range)
    }
  }

  const workspace = plugin.app.workspace
  plugin.registerEvent(
    workspace.on(
      'editor-paste',
      (event, editor, info) => void handle(event, event.clipboardData, editor, () => info.file)
    )
  )
  plugin.registerEvent(
    workspace.on(
      'editor-drop',
      (event, editor, info) => void handle(event, event.dataTransfer, editor, () => info.file, true)
    )
  )
}
