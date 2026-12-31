import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearGalleryThumbnails,
  galleryThumbnail,
  galleryThumbnailKey,
  isAnimatedGalleryImage,
  needsGalleryThumbnail,
  releaseGalleryThumbnail,
} from '@/helpers/galleryThumbnails'

describe('gallery thumbnails', () => {
  beforeEach(() => clearGalleryThumbnails())

  it('revokes referenced and late previews when the cache is cleared', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const read = async () => new ArrayBuffer(4)
    const stat = { size: 600_000, mtime: 1 }
    await galleryThumbnail({ path: 'sample.jpg', stat }, read, async () => 'blob:ready', true)
    const { promise, resolve } = Promise.withResolvers<string>()
    const late = galleryThumbnail({ path: 'late.jpg', stat }, read, () => promise, true)
    await Promise.resolve()
    clearGalleryThumbnails()
    resolve('blob:late')
    expect(await late).toBeNull()
    expect(revoke.mock.calls).toEqual([['blob:ready'], ['blob:late']])
    revoke.mockRestore()
  })

  it('drops queued picker thumbnails as soon as their last cell leaves', async () => {
    const { promise, resolve } = Promise.withResolvers<ArrayBuffer>()
    const stat = { size: 600_000, mtime: 1 }
    const running = ['first.jpg', 'second.jpg'].map((path) =>
      galleryThumbnail(
        { path, stat },
        () => promise,
        async () => null,
        true,
        256
      )
    )
    const file = { path: 'queued.jpg', stat }
    const read = vi.fn(async () => new ArrayBuffer(4))
    const queued = galleryThumbnail(file, read, async () => null, true, 256)
    releaseGalleryThumbnail(galleryThumbnailKey(file, 256))
    resolve(new ArrayBuffer(4))
    await Promise.all([...running, queued])
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps animated GIF, WebP and APNG on their original URL', async () => {
    const gif = new TextEncoder().encode('GIF89a').buffer
    const webp = new Uint8Array(30)
    webp.set(new TextEncoder().encode('RIFF'), 0)
    webp.set(new TextEncoder().encode('WEBPVP8X'), 8)
    webp[4] = 22
    webp[16] = 10
    webp[20] = 0x02
    const apng = new Uint8Array(45)
    apng.set([137, 80, 78, 71, 13, 10, 26, 10], 0)
    apng.set(new TextEncoder().encode('acTL'), 12)
    apng.set(new TextEncoder().encode('IDAT'), 32)
    const resize = vi.fn(async () => 'blob:static')
    for (const [path, bytes] of [
      ['Photos/moving.gif', gif],
      ['Photos/moving.webp', webp.buffer],
      ['Photos/moving.png', apng.buffer],
    ] as const) {
      expect(isAnimatedGalleryImage(bytes, path)).toBe(true)
      expect(
        await galleryThumbnail(
          { path, stat: { mtime: 1, size: 4_000_000 } },
          async () => bytes,
          resize
        )
      ).toBeNull()
    }
    expect(
      needsGalleryThumbnail({ path: 'Photos/moving.gif', stat: { mtime: 1, size: 4_000_000 } })
    ).toBe(false)
    expect(resize).not.toHaveBeenCalled()
  })

  it('still resizes static PNG and WebP photos', async () => {
    const png = new Uint8Array(33)
    png.set([137, 80, 78, 71, 13, 10, 26, 10], 0)
    png.set(new TextEncoder().encode('IDAT'), 12)
    const webp = new Uint8Array(30)
    webp.set(new TextEncoder().encode('RIFF'), 0)
    webp.set(new TextEncoder().encode('WEBPVP8X'), 8)
    webp[4] = 22
    webp[16] = 10
    expect(isAnimatedGalleryImage(png.buffer, 'Photos/still.png')).toBe(false)
    expect(isAnimatedGalleryImage(webp.buffer, 'Photos/still.webp')).toBe(false)
  })

  it('shares one reduced decode across galleries and invalidates a changed file', async () => {
    const read = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer)
    const resize = vi.fn(async () => 'blob:small')
    const file = { path: 'Photos/sample.jpg', stat: { mtime: 1, size: 4_000_000 } }

    expect(await galleryThumbnail(file, read, resize)).toBe('blob:small')
    expect(await galleryThumbnail(file, read, resize)).toBe('blob:small')
    expect(read).toHaveBeenCalledTimes(1)
    expect(resize).toHaveBeenCalledTimes(1)

    file.stat.mtime = 2
    expect(await galleryThumbnail(file, read, resize)).toBe('blob:small')
    expect(read).toHaveBeenCalledTimes(2)
    expect(resize).toHaveBeenCalledTimes(2)

    file.stat.size++
    expect(await galleryThumbnail(file, read, resize)).toBe('blob:small')
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('uses the original address when thumbnail decoding is unavailable', async () => {
    const file = { path: 'Photos/sample.heic', stat: { mtime: 1, size: 4_000_000 } }
    expect(
      await galleryThumbnail(
        file,
        async () => new ArrayBuffer(0),
        async () => null
      )
    ).toBeNull()
  })

  it('falls back after a decoder error and logs it once per file version', async () => {
    const decode = vi.fn(async () => {
      throw new Error('decode failed')
    })
    const log = vi.spyOn(console, 'debug').mockImplementation(() => {})
    vi.stubGlobal('createImageBitmap', decode)
    const file = { path: 'Photos/sample.jpg', stat: { mtime: 1, size: 4_000_000 } }
    const read = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer
    expect(await galleryThumbnail(file, read)).toBeNull()
    expect(await galleryThumbnail(file, read)).toBeNull()
    expect(log).toHaveBeenCalledTimes(1)
    file.stat.mtime++
    expect(await galleryThumbnail(file, read)).toBeNull()
    file.stat.size++
    expect(await galleryThumbnail(file, read)).toBeNull()
    file.path = 'Photos/renamed.jpg'
    expect(await galleryThumbnail(file, read)).toBeNull()
    expect(await galleryThumbnail({ ...file }, read)).toBeNull()
    expect(log).toHaveBeenCalledTimes(5)
    expect(decode).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'image/jpeg' }),
      expect.anything()
    )
    vi.unstubAllGlobals()
    log.mockRestore()
  })

  it('forgets failure diagnostics once the bounded history fills', async () => {
    const log = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const file = { path: 'sample-0.jpg', stat: { mtime: 1, size: 4_000_000 } }
    const fail = async () => {
      throw new Error('Sample read failure')
    }
    for (let index = 0; index < 97; index++) {
      file.path = `sample-${index}.jpg`
      await galleryThumbnail(file, fail)
    }
    file.path = 'sample-0.jpg'
    await galleryThumbnail(file, fail)
    expect(log).toHaveBeenCalledTimes(98)
    log.mockRestore()
  })

  it.each([true, false])(
    'releases the temporary canvas after encoding (success=%s)',
    async (success) => {
      const canvas = document.createElement('canvas')
      vi.stubGlobal('createEl', () => canvas)
      vi.stubGlobal('createImageBitmap', async () => ({ width: 320, height: 240, close: vi.fn() }))
      vi.spyOn(canvas, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
      vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => {
        expect(canvas.width).toBeGreaterThan(0)
        callback(success ? new Blob(['sample']) : null)
      })
      vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        const file = { path: 'sample.jpg', stat: { mtime: 1, size: 600_000 } }
        const result = await galleryThumbnail(file, async () => new ArrayBuffer(4))
        expect(result === null).toBe(!success)
        expect([canvas.width, canvas.height]).toEqual([0, 0])
      } finally {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
      }
    }
  )

  it('retries JPEG preview decoding without resize options', async () => {
    const bitmap = { width: 4032, height: 3024, close: vi.fn() }
    const decode = vi
      .fn()
      .mockRejectedValueOnce(new Error('resize options unsupported'))
      .mockResolvedValueOnce(bitmap)
    vi.stubGlobal('createImageBitmap', decode)
    vi.stubGlobal('createEl', () => document.createElement('canvas'))
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
      callback(new Blob(['small']))
    )
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:small-jpeg')
    const file = { path: 'Photos/sample.jpg', stat: { mtime: 1, size: 4_000_000 } }
    expect(await galleryThumbnail(file, async () => new Uint8Array([0xff, 0xd8]).buffer)).toBe(
      'blob:small-jpeg'
    )
    expect(decode).toHaveBeenCalledTimes(2)
    expect((decode.mock.calls[1] as unknown[]).length).toBe(1)
    expect(drawImage).toHaveBeenCalled()
    expect(bitmap.close).toHaveBeenCalled()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not revoke a preview held by a mounted gallery during eviction', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const read = async () => new ArrayBuffer(1)
    const resize = async () => 'blob:pinned'
    const pinned = { path: 'Photos/pinned.jpg', stat: { mtime: 1, size: 4_000_000 } }
    await galleryThumbnail(pinned, read, resize, true)
    for (let i = 0; i < 97; i++) {
      await galleryThumbnail(
        { path: `Photos/other-${i}.jpg`, stat: { mtime: 1, size: 4_000_000 } },
        read,
        async () => `blob:other-${i}`
      )
    }
    expect(revoke).not.toHaveBeenCalledWith('blob:pinned')
    releaseGalleryThumbnail(galleryThumbnailKey(pinned))
    await galleryThumbnail(
      { path: 'Photos/final.jpg', stat: { mtime: 1, size: 4_000_000 } },
      read,
      async () => 'blob:final'
    )
    expect(revoke).toHaveBeenCalledWith('blob:pinned')
    revoke.mockRestore()
  })
})
