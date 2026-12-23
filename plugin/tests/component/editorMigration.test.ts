import { trackMigration } from '../helpers/migrateView'
import { expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { occurrences } from '@/github/occurrences'
import { installDiffReferences } from '@/node/diffReferences'
import { nodeLspExtension } from '@/node/lspExtension'

it('moves selection, reference and language service listeners with an editor', () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const win = frame.contentWindow!
  const migration = trackMigration()
  const view = new EditorView({
    parent: document.body,
    extensions: [occurrences(), nodeLspExtension()],
  })
  const stop = installDiffReferences(view.dom, () => '', vi.fn())
  const add = vi.spyOn(win.document, 'addEventListener')
  const remove = vi.spyOn(win.document, 'removeEventListener')
  try {
    migration.move(view.dom, win)
    expect(add.mock.calls.map(([name]) => name)).toEqual(
      expect.arrayContaining(['selectionchange', 'keydown', 'keyup', 'abele-lsp-context'])
    )
    expect(add.mock.calls.filter(([name]) => name === 'keydown')).toHaveLength(2)
    migration.move(view.dom, window)
    for (const [name, handler] of add.mock.calls)
      expect(remove.mock.calls.some(([n, h]) => n === name && h === handler)).toBe(true)
  } finally {
    stop()
    view.destroy()
    migration.restore()
    vi.restoreAllMocks()
    frame.remove()
  }
})
