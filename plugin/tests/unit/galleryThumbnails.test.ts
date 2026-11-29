import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearGalleryThumbnails, galleryThumbnail } from '@/helpers/galleryThumbnails'

describe('gallery thumbnails', () => {
  beforeEach(() => clearGalleryThumbnails())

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
})
