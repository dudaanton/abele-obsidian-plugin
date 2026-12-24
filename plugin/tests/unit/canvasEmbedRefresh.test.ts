import { afterEach, expect, it, vi } from 'vitest'
import { CanvasEmbed } from '@/canvas/embed'
import { canvasAssets, canvasPicture } from '@/canvas/pictureAdapter'
import { useVault } from '../helpers/testEnv'

vi.mock('@/canvas/pictureAdapter', async (original) => {
  const real = await original<typeof import('@/canvas/pictureAdapter')>()
  return {
    ...real,
    // happy-dom paints nothing: the assets are read for real, only the painting is stood in for.
    canvasPicture: vi.fn(async (app, graph, path, options, inScope, signal) => {
      await real.canvasAssets(app, graph, path, inScope, document, signal, false, options.onLink)
      return {
        canvas: { toDataURL: () => 'data:image/png;base64,c2FtcGxl' },
        warnings: [],
        visible: [],
      }
    }),
  }
})
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(canvasPicture).mockClear()
})

const node = (id: string, rest: object) => ({ id, x: 0, y: 0, width: 100, height: 100, ...rest })
const canvas = JSON.stringify({
  nodes: [
    node('note', { type: 'file', file: 'Linked.md' }),
    node('text', { type: 'text', text: '![[missing-in-text.png]]' }),
    node('gone', { type: 'file', file: 'Folder/Later.md' }),
  ],
  edges: [],
})

async function setup() {
  const app = useVault([
    { path: 'sample.canvas', content: canvas },
    { path: 'Linked.md', content: 'Words ![[missing-in-note.png]]' },
    { path: 'Other.md', content: 'Unrelated' },
    { path: 'Host.md', content: '![[sample.canvas]]' },
  ])
  const embed = document.createElement('span')
  embed.setAttribute('src', 'sample.canvas')
  const widget = new CanvasEmbed(app as never, embed, () => 'Host.md')
  widget.load()
  await vi.waitFor(() => expect(embed.querySelector('img')?.getAttribute('src')).toBeTruthy())
  vi.useFakeTimers()
  const paints = vi.mocked(canvasPicture)
  paints.mockClear()
  const after = async (name: string, path: string, oldPath?: string) => {
    paints.mockClear()
    app.emit('vault', name, app.vault.getFileByPath(path) ?? { path }, oldPath)
    await vi.advanceTimersByTimeAsync(200)
    return paints.mock.calls.length
  }
  return { after, widget }
}

it('repaints for the canvas and what it draws, and for nothing else in the vault', async () => {
  const { after, widget } = await setup()
  try {
    expect(await after('modify', 'Other.md')).toBe(0)
    expect(await after('modify', 'Host.md')).toBe(0)
    expect(await after('rename', 'Renamed.md', 'Other.md')).toBe(0)
    expect(await after('create', 'New.md')).toBe(0)

    expect(await after('modify', 'sample.canvas')).toBe(1)
    expect(await after('modify', 'Linked.md')).toBe(1)
    expect(await after('delete', 'Linked.md')).toBe(1)
    expect(await after('rename', 'Moved.md', 'Linked.md')).toBe(1)
    expect(await after('rename', 'Folder/Host.md', 'Host.md')).toBe(1)
  } finally {
    widget.unload()
  }
})

it('picks up a linked file that appears later', async () => {
  const { after, widget } = await setup()
  try {
    expect(await after('create', 'Pictures/missing-in-text.png')).toBe(1)
    expect(await after('create', 'Pictures/missing-in-note.png')).toBe(1)
    expect(await after('create', 'Folder/Later.md')).toBe(1)
  } finally {
    widget.unload()
  }
})

it('reports every picture link of a drawing, found or not', async () => {
  const app = useVault([{ path: 'Linked.md', content: '![](a%20b.png) ![[Sub/c.png|40]]' }])
  const links: string[] = []
  await canvasAssets(
    app as never,
    { nodes: [node('note', { type: 'file', file: 'Linked.md' })], edges: [] } as never,
    'sample.canvas',
    () => true,
    document,
    undefined,
    false,
    (link) => links.push(link)
  )
  expect(links.sort()).toEqual(['Sub/c.png', 'a b.png'])
})
