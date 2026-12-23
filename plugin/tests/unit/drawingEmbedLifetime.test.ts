import { trackMigration } from '../helpers/migrateView'
import { expect, it, vi } from 'vitest'
import { DrawingEmbed } from '@/drawing/embed'
import { emptyDrawingSvg } from '@/drawing/drawingFile'
import { useVault } from '../helpers/testEnv'
import { deferred } from '../helpers/deferred'

it('does not reattach an embedded drawing after its pending file read finishes on a closed note', async () => {
  const content = emptyDrawingSvg()
  const app = useVault([{ path: 'sample-drawing.svg', content }])
  const gate = deferred<string>()
  const read = vi.spyOn(app.vault, 'cachedRead').mockReturnValueOnce(gate.promise)
  const embed = document.createElement('span')
  embed.setAttribute('src', 'sample-drawing.svg')
  const drawing = new DrawingEmbed(
    app as never,
    embed,
    app.vault.getFileByPath('sample-drawing.svg')!,
    { sourcePath: 'sample-note.md', callout: null, place: () => null }
  )
  const pending = (drawing as unknown as { refresh(): Promise<void> }).refresh()
  drawing.onunload()
  gate.resolve(content)
  await pending
  expect(embed.querySelector('.abele-drawing-embed')).toBeNull()
  read.mockRestore()
})

it('takes its buttons out when the note lets the embed go', async () => {
  const content = emptyDrawingSvg()
  const app = useVault([{ path: 'sample-drawing.svg', content }])
  const embed = document.body.createSpan()
  embed.setAttribute('src', 'sample-drawing.svg')
  const drawing = new DrawingEmbed(
    app as never,
    embed,
    app.vault.getFileByPath('sample-drawing.svg')!,
    { sourcePath: 'sample-note.md', callout: null, place: () => null }
  )
  drawing.load()
  await vi.waitFor(() => expect(embed.querySelector('.abele-drawing-embed__go')).not.toBeNull())
  const actions = embed.querySelector('.abele-drawing-embed__actions')!
  drawing.unload()
  expect(actions.childElementCount).toBe(0)
  embed.remove()
})

it('moves outside presses and the hide timer with visible drawing buttons', async () => {
  const migration = trackMigration()
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const app = useVault([{ path: 'sample.svg', content: emptyDrawingSvg() }])
  const embed = document.body.createSpan()
  embed.setAttribute('src', 'sample.svg')
  const drawing = new DrawingEmbed(app as never, embed, app.vault.getFileByPath('sample.svg')!, {
    sourcePath: 'sample.md',
    callout: null,
    place: () => null,
  })
  try {
    drawing.load()
    await vi.waitFor(() => expect(embed.querySelector('.abele-drawing-embed__go')).not.toBeNull())
    const box = embed.querySelector('.abele-drawing-embed')!
    const cancel = vi.spyOn(window, 'clearTimeout')
    ;(drawing as unknown as { showButtons(): void }).showButtons()
    cancel.mockClear()
    migration.move(embed, frame.contentWindow!)
    expect(cancel).toHaveBeenCalled()
    document.body.dispatchEvent(new Event('pointerdown'))
    expect(box.classList.contains('abele-drawing-embed_shown')).toBe(true)
    frame.contentDocument!.body.dispatchEvent(new Event('pointerdown'))
    expect(box.classList.contains('abele-drawing-embed_shown')).toBe(false)
  } finally {
    drawing.unload()
    frame.remove()
    migration.restore()
    vi.restoreAllMocks()
  }
})
