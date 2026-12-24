/**
 * Every document a note can be drawn in: the main window's, and one per popout window.
 *
 * A widget's mount element lives in the document of the window its note is open in, so a
 * lookup in the global `document` alone misses every note opened in a popout. The documents
 * are read off the open leaves each time — a popout window comes and goes with its leaves.
 */
import type { Plugin, Workspace } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'

export function openDocuments(
  workspace: Workspace | undefined = GlobalStore.getInstance().app?.workspace
): Document[] {
  const docs = new Set<Document>([document])
  workspace?.iterateAllLeaves?.((leaf) => {
    const doc = leaf.view?.containerEl?.ownerDocument
    if (doc) docs.add(doc)
  })
  return Array.from(docs)
}

/**
 * Runs `attach` once for every window's document: the ones open now and each that opens later.
 * `window-open` alone is not enough: it is not said again for a window that was open before the
 * plugin loaded, which is every one of them after an update.
 */
export function inEveryWindow(plugin: Plugin, attach: (doc: Document) => void): void {
  const { workspace } = plugin.app
  const known = new WeakSet<Document>()
  const once = (doc: Document) => {
    if (known.has(doc)) return
    known.add(doc)
    attach(doc)
  }
  openDocuments(workspace).forEach(once)
  plugin.registerEvent(workspace.on('window-open', (_root, win) => once(win.document)))
}

/** The first element matching `selector` in any open window, or null. */
export function findInAnyWindow(selector: string): HTMLElement | null {
  for (const doc of openDocuments()) {
    const el = doc.querySelector<HTMLElement>(selector)
    if (el) return el
  }
  return null
}
