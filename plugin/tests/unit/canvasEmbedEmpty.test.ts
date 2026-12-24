import { expect, it, vi } from 'vitest'
import { TFile } from 'obsidian'
import { CanvasEmbed } from '@/canvas/embed'
import { CanvasImageView } from '@/canvas/CanvasImageView'
import * as pictures from '@/canvas/pictureAdapter'
import { useVault } from '../helpers/testEnv'

const painted = () => {
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/png;base64,c2FtcGxl')
  return vi.spyOn(pictures, 'canvasPicture').mockResolvedValue({
    canvas,
    region: { x: 0, y: 0, width: 1, height: 1 },
    warnings: [],
    visible: [],
    say: undefined,
  })
}
// What native Canvas writes for a canvas nothing was put on yet.
it.each(['', '{}'])('shows an empty canvas saved as "%s" without an error', async (content) => {
  const app = useVault([{ path: 'sample.canvas', content }])
  Object.assign(app, { workspace: { on: vi.fn() } })
  const paint = painted()
  const embed = document.createElement('span')
  embed.className = 'internal-embed'
  embed.setAttribute('src', 'sample.canvas')
  const widget = new CanvasEmbed(app as never, embed, () => 'sample-note.md')
  widget.load()
  try {
    await vi.waitFor(() =>
      expect(embed.querySelector('img')?.getAttribute('src')).toMatch(/^data:image/)
    )
    expect(embed.querySelector('.abele-canvas-embed-status')?.textContent).toBe('')
    expect(paint.mock.calls[0][1]).toEqual({ nodes: [], edges: [] })
  } finally {
    widget.unload()
    paint.mockRestore()
  }
})
it('opens the picture of an empty canvas', async () => {
  const app = useVault([{ path: 'sample.canvas', content: '' }])
  expect(app.vault.getAbstractFileByPath('sample.canvas')).toBeInstanceOf(TFile)
  const paint = painted().mockRejectedValue(new Error('Reached the painter'))
  const view = new CanvasImageView({} as never)
  Object.assign(view, { app, contentEl: Object.assign(document.createElement('div')) })
  try {
    await view.setState({ file: 'sample.canvas' }, { history: false })
    // The picture is drawn after the view's history step is done.
    await vi.waitFor(() => expect(paint).toHaveBeenCalledTimes(1))
  } finally {
    paint.mockRestore()
  }
})
