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
