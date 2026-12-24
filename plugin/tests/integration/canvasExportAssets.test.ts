import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TFile, type App } from 'obsidian'
import { canvasAssets } from '@/canvas/pictureAdapter'
import { EXPORT_LIMITS } from '@/canvas/core/export'
import { buildFakeVault } from '../helpers/fakeVault'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'

let app: App, file: TFile
const createImage = vi.fn()
const doc = { win: { createEl: createImage }, defaultView: window } as unknown as Document
const graph = {
  nodes: [
    {
      id: 'image',
      type: 'file' as const,
      file: 'sample-image.png',
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    },
  ],
  edges: [],
}
const png = (width: number, height: number) => {
  const bytes = new Uint8Array(24)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
  bytes.set([73, 72, 68, 82], 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes.buffer
}
const load = (data = graph, inScope = () => true, signal?: AbortSignal) =>
  canvasAssets(app, data, 'sample.canvas', inScope, doc, signal, true)
beforeEach(() => {
  createImage.mockClear()
  app = buildFakeVault([{ path: 'sample-image.png' }]) as unknown as App
  file = app.vault.getAbstractFileByPath('sample-image.png') as TFile
  Object.assign(app.vault, { readBinary: vi.fn(async () => png(100000, 100000)) })
})
describe('bounded whole-canvas asset loading', () => {
  it('reports the original path and offloaded state when content is unavailable offline', async () => {
    const manager = tokenOffloadsOf(app.vault, pathCoordinatorOf(app.vault))
    manager.remember(
      'sample',
      [{ path: 'offline.png', size: 200, mtime: 1 }],
      ['offline.png.abele-ref']
    )
    manager.hydrator('sample', async () => {
      throw new Error('Unavailable offline')
    })
    const assets = await load({ ...graph, nodes: [{ ...graph.nodes[0], file: 'offline.png' }] })
    expect(assets.warnings[0].message).toContain('offline.png')
    expect(assets.warnings[0].message).toMatch(/offloaded|offline/i)
  })
  it('never decodes a small compressed file advertising an enormous image', async () => {
    const assets = await load()
    expect(assets.images.size).toBe(0)
    expect(assets.warnings[0].message).toMatch(/decoded-memory/)
    expect(createImage).not.toHaveBeenCalled()
  })
  it('does not read an oversized encoded image or an out-of-scope asset', async () => {
    file.stat.size = EXPORT_LIMITS.assetBytes + 1
    const assets = await load()
    expect(assets.warnings[0].message).toMatch(/byte limit/)
    expect(app.vault.readBinary).not.toHaveBeenCalled()
    const scoped = await load(graph, () => false)
    expect(scoped.warnings[0].message).toMatch(/scope/)
    expect(app.vault.readBinary).not.toHaveBeenCalled()
  })
  it('aborts at an asynchronous asset read without loading or delivering a picture', async () => {
    const controller = new AbortController()
    vi.mocked(app.vault.readBinary).mockImplementationOnce(async () => {
      controller.abort()
      return png(20, 20)
    })
    await expect(load(graph, () => true, controller.signal)).rejects.toThrow()
    expect(createImage).not.toHaveBeenCalled()
  })
  it.each([
    '![[sample-image.png\\|200]]',
    '![[sample-image.png|200]]',
    '![Alt](sample-image.png "A title")',
    "![Alt](sample-image.png 'A title (with brackets)')",
    '![Alt](sample-image.png (A title))',
    '![Alt](<sample-image.png> "A title")',
    '![Alt](sample-image.png)',
    '![Alt](sample%20picture%20(1).png)',
    '![Alt](<sample picture (1).png>)',
    '![Alt](sample picture (1).png)',
  ])('finds the picture written as %s', async (text) => {
    await app.vault.create('sample picture (1).png', 'Sample')
    const node = { ...graph.nodes[0], type: 'text' as const, text, file: undefined }
    const assets = await load({ ...graph, nodes: [node] })
    // Found and read: refused only for the size it claims.
    expect(assets.warnings.map((w) => w.message)).toEqual([expect.stringMatching(/decoded-memory/)])
  })
  it.each([
    ['before the name', (gap: string) => `![Alt](${gap}x`],
    ['inside the name', (gap: string) => `![Alt](x${gap}y`],
    ['before a title', (gap: string) => `![Alt](x${gap}"y`],
  ])('reads an unfinished picture with many spaces %s at once', async (_where, write) => {
    const node = { ...graph.nodes[0], type: 'text' as const, text: write(' '.repeat(2000)) }
    const started = performance.now()
    await load({ ...graph, nodes: [{ ...node, file: undefined }] })
    expect(performance.now() - started).toBeLessThan(500)
  })
  it('still says a remote picture with a title is not fetched', async () => {
    const node = {
      ...graph.nodes[0],
      type: 'text' as const,
      text: '![Alt](https://sample.example/a.png "Title")',
      file: undefined,
    }
    const assets = await load({ ...graph, nodes: [node] })
    expect(assets.warnings.map((w) => w.code)).toEqual(['remote-image'])
  })
  it('reports missing attachments rather than fetching remote replacements', async () => {
    const assets = await load({ ...graph, nodes: [{ ...graph.nodes[0], file: 'missing.png' }] })
    expect(assets.warnings[0].code).toBe('missing-file')
    expect(app.vault.readBinary).not.toHaveBeenCalled()
  })
  it('does not let SVG filter surfaces bypass the decoded-image budget', async () => {
    await app.vault.create('sample-effects.svg', 'Sample vector')
    vi.mocked(app.vault.readBinary).mockResolvedValue(
      new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><filter id="effect" width="100000" height="100000"><feGaussianBlur stdDeviation="10"/></filter><path filter="url(#effect)" d="M0 0 L20 20"/></svg>'
      ).buffer
    )
    const assets = await load({
      ...graph,
      nodes: [{ ...graph.nodes[0], file: 'sample-effects.svg' }],
    })
    expect(createImage).not.toHaveBeenCalled()
    expect(assets.warnings[0].message).toMatch(/dimensions/)
  })
  it('requests unbounded local resources as origin-clean images before assigning their URLs', async () => {
    const image = {
      crossOrigin: '',
      naturalWidth: 20,
      naturalHeight: 20,
      onload: null as (() => void) | null,
      onerror: null,
      cleanAtLoad: false,
      _src: '',
    }
    Object.defineProperty(image, 'src', {
      get: () => image._src,
      set: (value: string) => {
        image._src = value
        if (value) {
          image.cleanAtLoad = image.crossOrigin === 'anonymous'
          queueMicrotask(() => image.onload?.())
        }
      },
    })
    createImage.mockReturnValue(image)
    const assets = await canvasAssets(app, graph, 'sample.canvas', () => true, doc)
    expect(assets.images.size).toBe(1)
    expect(image.cleanAtLoad).toBe(true)
    expect(image._src).toMatch(/^app:\/\/sample\//)
    assets.release()
  })
  it('bounds cumulative decoded assets and releases loaded images and blob URLs', async () => {
    const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const image = {
      naturalWidth: 4096,
      naturalHeight: 4096,
      onload: null as (() => void) | null,
      onerror: null,
      _src: '',
    }
    Object.defineProperty(image, 'src', {
      get: () => image._src,
      set: (value: string) => {
        image._src = value
        if (value) queueMicrotask(() => image.onload?.())
      },
    })
    createImage.mockReturnValue(image)
    vi.mocked(app.vault.readBinary).mockResolvedValue(png(4096, 4096))
    try {
      const assets = await load({
        ...graph,
        nodes: [graph.nodes[0], { ...graph.nodes[0], id: 'second' }],
      })
      expect(assets.images.size).toBe(1)
      expect(createImage).toHaveBeenCalledOnce()
      expect(assets.warnings[0].ids).toEqual(['second'])
      assets.release()
      expect(image._src).toBe('')
      expect(revoke).toHaveBeenCalledWith('blob:sample')
    } finally {
      url.mockRestore()
      revoke.mockRestore()
    }
  })
})
