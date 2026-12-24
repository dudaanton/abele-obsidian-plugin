import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageInkView } from '@/drawing/ImageInkView'
import { wholePicture } from '@/drawing/crop'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { useVault } from '../helpers/testEnv'
import { Notice, type TFile } from 'obsidian'
import { t } from '@/i18n'
import { PictureHistory } from '@/drawing/pictureSession'
import { createCanvas, loadImage } from '@napi-rs/canvas'

vi.mock('@/components/obsidian/dialogs', () => ({ confirmDialog: vi.fn() }))
afterEach(() => vi.restoreAllMocks())

it('Save as new renders the selected pixels instead of copying the source bytes', async () => {
  const source = createCanvas(6, 4)
  const ctx = source.getContext('2d')
  ctx.fillStyle = 'red'
  ctx.fillRect(0, 0, 3, 4)
  ctx.fillStyle = 'blue'
  ctx.fillRect(3, 0, 3, 4)
  const originalBytes = source.toBuffer('image/png')
  const app = useVault([{ path: 'Pictures/sample.png', content: 'unchanged source' }])
  const original = app.vault.getAbstractFileByPath('Pictures/sample.png') as TFile
  const modify = vi.spyOn(app.vault, 'modifyBinary')
  let written!: ArrayBuffer
  const create = vi.spyOn(app.vault, 'createBinary').mockImplementation(async (path, data) => {
    written = data
    return { path, extension: 'png' } as TFile
  })
  const doc = {
    createElementNS: () => {
      const canvas = createCanvas(1, 1)
      Object.assign(canvas, {
        toBlob: (done: (blob: Blob) => void) =>
          done(new Blob([new Uint8Array(canvas.toBuffer('image/png'))])),
      })
      return canvas
    },
  } as unknown as Document
  const picture = (
    ImageInkView.prototype as unknown as {
      picture(this: unknown, file: TFile): Promise<Blob | null>
    }
  ).picture
  const host = {
    app,
    image: source,
    contentEl: { ownerDocument: doc },
    editor: {
      width: 6,
      height: 4,
      crop: { ...wholePicture(), rect: { x: 0.5, y: 0, w: 0.5, h: 1 } },
    },
    session: { pick: { closeText: vi.fn() }, items: { items: [] } },
    picture(file: TFile) {
      return picture.call(this, file)
    },
  }
  await ImageInkView.prototype.saveNew.call(host as never, original, false)
  expect(create).toHaveBeenCalledWith('Pictures/sample drawn.png', expect.any(ArrayBuffer))
  expect(Buffer.from(written)).not.toEqual(originalBytes)
  const decoded = await loadImage(Buffer.from(written))
  expect([decoded.width, decoded.height]).toEqual([3, 4])
  const output = createCanvas(3, 4)
  output.getContext('2d').drawImage(decoded, 0, 0)
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 3; x++)
      expect([...output.getContext('2d').getImageData(x, y, 1, 1).data]).toEqual([0, 0, 255, 255])
  expect(modify).not.toHaveBeenCalled()
  expect(await app.vault.read(original)).toBe('unchanged source')
})

it('updates the view header to the filename when a picture is opened', async () => {
  const titleEl = document.createElement('div')
  titleEl.textContent = 'Editing a picture'
  const host = {
    path: '',
    editor: { cropping: false },
    titleEl,
    loadPicture: vi.fn(async () => {}),
  }
  await ImageInkView.prototype.setState.call(
    host as never,
    { path: 'Pictures/sample.png' },
    {} as never
  )
  expect(titleEl.textContent).toBe('sample.png')
})

it('undoes and redoes crop and ink in their edit order', () => {
  const history = new PictureHistory()
  const original = wholePicture()
  history.reset(original, [])
  const cropped = { ...original, rect: { x: 0.1, y: 0, w: 0.8, h: 1 } }
  history.record(cropped, [])
  const ink = [
    {
      id: 'sample',
      type: 'text' as const,
      x: 1,
      y: 1,
      size: 12,
      text: 'Sample',
      color: 'black' as const,
    },
  ]
  history.record(cropped, ink)
  expect(history.undo()).toMatchObject({ crop: cropped, items: [] })
  expect(history.undo()).toMatchObject({ crop: original, items: [] })
  expect(history.redo()).toMatchObject({ crop: cropped, items: [] })
  expect(history.redo()).toMatchObject({ crop: cropped, items: ink })
})

it('asks before cancel and keeps the editor when discard is declined', async () => {
  const leaf = { detach: vi.fn() }
  const editor = { dirty: true, status: null }
  vi.mocked(confirmDialog).mockResolvedValue(false)
  expect(await ImageInkView.prototype.cancel.call({ leaf, editor } as never)).toBe(false)
  expect(leaf.detach).not.toHaveBeenCalled()
  vi.mocked(confirmDialog).mockResolvedValue(true)
  expect(await ImageInkView.prototype.cancel.call({ leaf, editor } as never)).toBe(true)
  expect(leaf.detach).toHaveBeenCalledOnce()
})

it('does not close or prompt while a save is running', async () => {
  const leaf = { detach: vi.fn() }
  vi.mocked(confirmDialog).mockClear()
  expect(
    await ImageInkView.prototype.cancel.call({
      leaf,
      editor: {
        dirty: true,
        status: { kind: 'saving', text: 'Saving…' },
      },
    } as never)
  ).toBe(false)
  expect(leaf.detach).not.toHaveBeenCalled()
  expect(confirmDialog).not.toHaveBeenCalled()
})

it('does not touch the source when rendering fails and retains edits with a visible error', async () => {
  const app = useVault([{ path: 'Pictures/sample.png', content: 'original bytes' }])
  const file = app.vault.getAbstractFileByPath('Pictures/sample.png') as TFile
  const modify = vi.spyOn(app.vault, 'modifyBinary')
  const editor = {
    dirty: true,
    crop: wholePicture(),
    width: 8000,
    height: 6000,
    status: null as unknown,
  }
  const host = {
    app,
    editor,
    contentEl: { win: window },
    picture: vi.fn(async () => {
      throw Error('sample encode failure')
    }),
  }
  const saving = (
    ImageInkView.prototype as unknown as {
      saving(this: unknown, action: () => Promise<unknown>): Promise<void>
    }
  ).saving
  await saving.call(host, () => ImageInkView.prototype.saveOver.call(host as never, file, true))
  expect(modify).not.toHaveBeenCalled()
  expect(await app.vault.read(file)).toBe('original bytes')
  expect(editor.dirty).toBe(true)
  expect(editor.status).toMatchObject({
    kind: 'error',
    text: expect.stringContaining('sample encode failure'),
  })
})

it('uses a free JPEG copy path for HEIC without modifying the source', async () => {
  const app = useVault([
    { path: 'Pictures/sample.heic', content: 'source' },
    { path: 'Pictures/sample drawn.jpg', content: 'existing' },
  ])
  const file = app.vault.getAbstractFileByPath('Pictures/sample.heic') as TFile
  const create = vi
    .spyOn(app.vault, 'createBinary')
    .mockResolvedValue({ path: 'Pictures/sample drawn 2.jpg' } as TFile)
  const host = { app, picture: vi.fn(async () => new Blob(['jpeg'])) }
  expect(await ImageInkView.prototype.saveOver.call(host as never, file, true)).toBe(false)
  await ImageInkView.prototype.saveNew.call(host as never, file, false)
  expect(create).toHaveBeenCalledWith('Pictures/sample drawn 2.jpg', expect.any(ArrayBuffer))
  expect(await app.vault.read(file)).toBe('source')
})

it('keeps newer edits dirty when an asynchronous save finishes', async () => {
  const editor = {
    dirty: true,
    crop: wholePicture(),
    width: 20,
    height: 10,
    status: null as unknown,
  }
  const host = { editor, contentEl: { win: window } }
  const saving = (
    ImageInkView.prototype as unknown as {
      saving(this: unknown, action: () => Promise<unknown>): Promise<void>
    }
  ).saving
  await saving.call(host, async () => {
    editor.crop.rect = { x: 0, y: 0, w: 0.5, h: 1 }
    return true
  })
  expect(editor.dirty).toBe(true)
})

it('keeps the decode error when saving a picture with no decoded pixels', async () => {
  const editor = {
    dirty: false,
    width: 0,
    height: 0,
    status: { kind: 'error', text: 'Cannot decode the picture' },
  }
  const host = { editor, contentEl: { win: window } }
  const action = vi.fn(async () => true)
  const saving = (
    ImageInkView.prototype as unknown as {
      saving(this: unknown, action: () => Promise<unknown>): Promise<void>
    }
  ).saving
  await saving.call(host, action)
  expect(action).not.toHaveBeenCalled()
  expect(editor.status).toMatchObject({ kind: 'error', text: 'Cannot decode the picture' })
})

it.each(['image/png', 'image/webp'])(
  'keeps a WebP file a WebP when the device answers with %s',
  async (type) => {
    const encodes = type === 'image/webp'
    const app = useVault([{ path: 'Pictures/sample.webp', content: 'source' }])
    const file = app.vault.getAbstractFileByPath('Pictures/sample.webp') as TFile
    const modify = vi.spyOn(app.vault, 'modifyBinary')
    const create = vi
      .spyOn(app.vault, 'createBinary')
      .mockImplementation(async (path) => ({ path }) as TFile)
    const host = { app, picture: vi.fn(async () => new Blob(['drawn'], { type })) }
    Notice.shown.length = 0
    expect(await ImageInkView.prototype.saveOver.call(host as never, file, true)).toBe(encodes)
    expect(modify).toHaveBeenCalledTimes(encodes ? 1 : 0)
    expect(Notice.shown).toHaveLength(1)
    if (!encodes) expect(Notice.shown[0]).toBe(t('streamB.pictureFormatKept', { name: file.name }))
    await ImageInkView.prototype.saveNew.call(host as never, file, false)
    expect(create).toHaveBeenCalledWith(
      `Pictures/sample drawn.${encodes ? 'webp' : 'png'}`,
      expect.any(ArrayBuffer)
    )
  }
)

describe('saving over a picture', () => {
  const newer = new Uint8Array([9, 8, 7])
  /** The view as it stands once the picture is open, with only its drawing surface left out. */
  const opened = async () => {
    const app = useVault([])
    const file = (await app.vault.createBinary(
      'Pictures/sample.png',
      new Uint8Array([1, 2, 3]).buffer
    )) as TFile
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 6, height: 4, close: vi.fn() }))
    )
    const view = Object.assign(Object.create(ImageInkView.prototype), {
      app,
      path: file.path,
      loadVersion: 0,
      opened: null,
      image: null,
      preview: null,
      leaf: {},
      editor: { crop: wholePicture(), dirty: false, status: null },
      history: new PictureHistory(),
      session: { load: vi.fn(), whenSized: vi.fn() },
      picture: vi.fn(async () => new Blob([new Uint8Array([4, 5])], { type: 'image/png' })),
    })
    await view.loadPicture()
    const bytes = async () => new Uint8Array(await app.vault.readBinary(file))
    return { app, file, view: view as ImageInkView, bytes }
  }
  beforeEach(() => {
    Notice.shown.length = 0
  })
  afterEach(() => vi.unstubAllGlobals())

  it('writes the drawing, and writes again after its own save', async () => {
    const { file, view, bytes } = await opened()
    expect(await view.saveOver(file, true)).toBe(true)
    expect(await bytes()).toEqual(new Uint8Array([4, 5]))
    expect(await view.saveOver(file, true)).toBe(true)
  })

  it('leaves a picture that was replaced since it was opened, and says how to keep the drawing', async () => {
    const { app, file, view, bytes } = await opened()
    await app.vault.adapter.writeBinary(file.path, newer.slice().buffer)
    expect(await view.saveOver(file, true)).toBe(false)
    expect(await bytes()).toEqual(newer)
    expect(Notice.shown).toEqual([t('streamB.pictureChangedSinceOpened', { name: 'sample.png' })])
  })
})
