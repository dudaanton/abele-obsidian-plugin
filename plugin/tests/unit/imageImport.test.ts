import { expect, it, vi, beforeEach, afterEach } from 'vitest'
import { importExternalFile, isAllowedAttachment } from '@/ai/attachments'
import { useVault } from '../helpers/testEnv'
import { normalizeImageImport } from '@/media/imageImport'
import { pickImageFile } from '@/helpers/suggesters/ImagePicker'
import { FuzzySuggestModal, TFile } from 'obsidian'

const png = new Blob(['png'], { type: 'image/png' })
beforeEach(() => {
  // These guarantees use the platform decoder, not a bundled software decoder.
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 48
      naturalHeight = 32
      onload: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as any)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(png))
  useVault([])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('uses native HEIC decoding when available', async () => {
  const result = await normalizeImageImport(
    'sample.heic',
    new Blob(['heic'], { type: 'image/heic' })
  )
  expect(result.blob).toBe(png)
})

it('accepts HEIC and HEIF attachments regardless of filename case', () => {
  expect(isAllowedAttachment('sample.HEIC')).toBe(true)
  expect(isAllowedAttachment('sample.heif')).toBe(true)
})
it('converts HEIC before storing it and checks collisions on the PNG name', async () => {
  const app = useVault([{ path: 'Attachments/sample.png', content: 'original' }])
  const made = await importExternalFile(new File(['heic'], 'sample.HEIC', { type: 'image/heic' }))
  expect(made.path).toBe('Attachments/sample 1.png')
  expect(app.vault.getAbstractFileByPath('Attachments/sample.HEIC')).toBeNull()
})
it('recognizes HEIC by MIME type even if the filename has no extension', async () => {
  const result = await normalizeImageImport('sample', new Blob(['heic'], { type: 'image/heic' }))
  expect(result.name).toBe('sample.png')
  expect(result.blob.type).toBe('image/png')
})
it('leaves ordinary files unchanged', async () => {
  const blob = new Blob(['png'], { type: 'image/png' })
  const result = await normalizeImageImport('sample.png', blob)
  expect(result).toEqual({ name: 'sample.png', blob })
})
it('converts existing HEIC picked from the vault for any image field, keeping the original', async () => {
  const app = useVault([{ path: 'Pictures/sample.heic', content: '' }])
  const opened = vi.spyOn(FuzzySuggestModal.prototype, 'open').mockImplementation(() => {})
  const picked = pickImageFile(app as never)
  const modal = opened.mock.contexts[0] as FuzzySuggestModal<TFile>
  modal.onChooseItem(
    app.vault.getAbstractFileByPath('Pictures/sample.heic') as TFile,
    new MouseEvent('click')
  )
  expect((await picked)?.path).toBe('Pictures/sample.png')
  expect(app.vault.getAbstractFileByPath('Pictures/sample.heic')).not.toBeNull()
})

it('compresses an eligible incoming photo before choosing its name', async () => {
  const source = new Blob([new Uint8Array([255, 216]), 'x'.repeat(100)], { type: 'image/png' })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
  } as any)
  const webp = new Blob(['webp'], { type: 'image/webp' })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(webp))
  expect(await normalizeImageImport('sample.png', source, 2000)).toEqual({
    name: 'sample.webp',
    blob: webp,
  })
})

it.each([
  ['image/gif', 'sample.gif', 'GIF89a'],
  ['image/svg+xml', 'sample.svg', '<svg/>'],
  ['image/png', 'sample.png', '\x89PNG\r\n\x1a\n\0\0\0\0acTL\0\0\0\0'],
  ['image/webp', 'sample.webp', 'RIFF\x0c\0\0\0WEBPANIM\0\0\0\0'],
  ['image/png', 'sample.png', 'invalid image'],
])('preserves %s with excluded or unreadable bytes', async (mime, name, data) => {
  const blob = new Blob([Uint8Array.from(data, (byte) => byte.charCodeAt(0))], { type: mime })
  expect(await normalizeImageImport(name, blob, 2000)).toEqual({ name, blob })
  expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled()
})

it.each([true, false])('uses the WebP fallback with alpha=%s', async (alpha) => {
  const blob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), 'x'.repeat(100)], {
    type: 'image/png',
  })
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, alpha ? 120 : 255]) }),
  } as unknown as CanvasRenderingContext2D)
  const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' })
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done, mime) =>
    done(mime === 'image/jpeg' ? jpeg : png)
  )
  expect(await normalizeImageImport('sample.png', blob, 0)).toEqual(
    alpha ? { name: 'sample.png', blob: png } : { name: 'sample.jpg', blob: jpeg }
  )
})

it('keeps the original when savings are below ten percent', async () => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  const blob = new Blob([new Uint8Array([255, 216]), 'x'.repeat(98)], { type: 'image/jpeg' })
  const larger = new Blob(['x'.repeat(91)], { type: 'image/webp' })
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => done(larger))
  try {
    expect(await normalizeImageImport('sample.jpg', blob, 2000)).toEqual({
      name: 'sample.jpg',
      blob,
    })
    expect(debug).toHaveBeenCalledWith('[Abele image import] Kept original bytes', {
      reason: 'insufficient savings',
      originalBytes: 100,
      encodedBytes: 91,
      encodedType: 'image/webp',
    })
  } finally {
    debug.mockRestore()
  }
})

it('enforces the longest side without changing the aspect ratio', async () => {
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 4000
      naturalHeight = 3000
      onload: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
  )
  const drawImage = vi.fn()
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D)
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) =>
    done(new Blob(['webp'], { type: 'image/webp' }))
  )
  const source = new Blob([new Uint8Array([255, 216]), 'x'.repeat(100)], { type: 'image/jpeg' })
  await normalizeImageImport('sample.jpg', source, 1280)
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1280, 960)
})

it.each(['decode', 'dimensions', 'encode'])('keeps the original when %s fails', async (failure) => {
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = failure === 'dimensions' ? 5000 : 48
      naturalHeight = failure === 'dimensions' ? 5000 : 32
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => (failure === 'decode' ? this.onerror?.() : this.onload?.()))
      }
    }
  )
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => done(null))
  const blob = new Blob([new Uint8Array([255, 216]), 'x'.repeat(100)], { type: 'image/jpeg' })
  expect(await normalizeImageImport('sample.jpg', blob, 0)).toEqual({ name: 'sample.jpg', blob })
  expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledTimes(failure === 'encode' ? 1 : 0)
})

it.each([true, false])(
  'keeps normalized HEIC when a larger encoding is available=%s',
  async (encoded) => {
    const heic = new Blob(['heic'], { type: 'image/heic' })
    const converted = new Blob(
      [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), 'synthetic png'],
      { type: 'image/png' }
    )
    const webp = new Blob(['larger webp'], { type: 'image/webp' })
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done, mime) =>
      done(mime === 'image/png' ? converted : encoded ? webp : null)
    )
    expect(await normalizeImageImport('sample.heic', heic, 2000)).toEqual(
      encoded ? { name: 'sample.webp', blob: webp } : { name: 'sample.png', blob: converted }
    )
  }
)
