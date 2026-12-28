import { expect, it, vi } from 'vitest'
import {
  encodeSmaller,
  pictureHeader,
  detectPicture,
  exceedsDecodeBudget,
} from '@/media/shrinkEncoding'
import { exifOrientation, normalizedExif } from '@/media/shrinkExif'
import { canRestorePicture, shrinkOriginals } from '@/media/shrinkOriginals'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'
import { publishShrunkPicture } from '@/media/shrinkBatch'

it('accepts a JPEG with MPF as a still main picture', () => {
  const bytes = Uint8Array.from([
    255, 216, 255, 226, 0, 6, 77, 80, 70, 0, 255, 192, 0, 8, 8, 0, 80, 0, 100, 0, 255, 217,
  ])
  expect(pictureHeader(bytes.buffer, 'jpeg')).toMatchObject({ width: 100, height: 80 })
  expect(pictureHeader(bytes.buffer, 'jpeg')?.animated).toBeFalsy()
})

it('identifies PNG and WebP by their bytes', () => {
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 100, 0, 0, 0, 80, 8, 6,
    0, 0, 0, 0, 0, 0, 0,
  ])
  const webp = Uint8Array.from([
    82, 73, 70, 70, 22, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 88, 10, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0,
    79, 0, 0,
  ])
  expect(detectPicture(png.buffer)?.kind).toBe('png')
  expect(detectPicture(webp.buffer)?.kind).toBe('webp')
})

it('accepts 48 MP on desktop and 24 MP on mobile', () => {
  expect(exceedsDecodeBudget({ width: 8064, height: 6048 }, false)).toBe(false)
  expect(exceedsDecodeBudget({ width: 5712, height: 4284 }, true)).toBe(false)
  expect(exceedsDecodeBudget({ width: 8064, height: 6048 }, true)).toBe(true)
})

const rotatedExif = Uint8Array.from([
  69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0,
  0, 0, 0,
])

function mpfWithExif(exif: Uint8Array) {
  return Uint8Array.from([
    255,
    216,
    255,
    226,
    0,
    6,
    77,
    80,
    70,
    0,
    255,
    225,
    0,
    exif.length + 2,
    ...exif,
    255,
    192,
    0,
    8,
    8,
    0,
    80,
    0,
    100,
    0,
    255,
    217,
  ]).buffer
}

it('rebuilds orientation-bearing EXIF from an MPF JPEG', () => {
  const header = pictureHeader(mpfWithExif(rotatedExif), 'jpeg')!
  expect(exifOrientation(header.exif!)).toBe(6)
  expect(exifOrientation(normalizedExif(header.exif!, 80, 100))).toBe(1)
})

it('only reports an orientation error when IFD0 cannot establish the orientation', async () => {
  const unreadable = rotatedExif.slice(0, 18)
  expect(exifOrientation(unreadable)).toBeUndefined()
  expect(await encodeSmaller(mpfWithExif(unreadable), 80, true)).toEqual({ reason: 'orientation' })
})

it.each(['throw', 'mismatch', 'success'] as const)(
  'keeps the verified copy until publication is verified (%s)',
  async (mode) => {
    const replacement = Uint8Array.of(3, 4).buffer
    const port = {
      backup: vi.fn(async () => {}),
      replace: vi.fn(async () => {
        if (mode === 'throw') throw new Error('write failed')
        return true
      }),
      readBack: vi.fn(async () => (mode === 'mismatch' ? Uint8Array.of(1, 2).buffer : replacement)),
      discard: vi.fn(async () => {}),
    }
    const work = publishShrunkPicture(port, replacement, false)
    if (mode === 'success') await expect(work).resolves.toBe(true)
    else await expect(work).rejects.toThrow()
    expect(port.backup.mock.invocationCallOrder[0]).toBeLessThan(
      port.replace.mock.invocationCallOrder[0]
    )
    expect(port.discard).toHaveBeenCalledTimes(mode === 'success' ? 1 : 0)
  }
)

it('restores a missing file or one with the exact written fingerprint', () => {
  expect(canRestorePicture(null, undefined)).toBe(true)
  expect(canRestorePicture('changed', 'written')).toBe(false)
  expect(canRestorePicture('written', undefined)).toBe(false)
  expect(canRestorePicture('written', 'written')).toBe(true)
})

it('restores matching and missing files, leaves a changed file, and only deletes command originals', async () => {
  const app = buildFakeVault([{ path: 'Images/unchanged.jpg' }, { path: 'Images/changed.jpg' }])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const store = shrinkOriginals(app as never)
  const root =
    '.trash/shrink-pictures-v2-2030-01-02T03-04-05.000Z-12345678-1234-1234-1234-123456789abc'
  const original = Uint8Array.of(10, 20, 30).buffer
  const written = Uint8Array.of(11, 12).buffer
  const changed = Uint8Array.of(13, 14).buffer
  const paths = ['Images/unchanged.jpg', 'Images/changed.jpg', 'Nested/Album/missing.webp']
  await app.vault.modifyBinary(app.vault.getFileByPath(paths[0])!, written)
  await app.vault.modifyBinary(app.vault.getFileByPath(paths[1])!, changed)
  for (const path of paths) {
    await store.backup(root, path, original, written, () => {})
    await store.confirm(root, path)
  }
  await app.vault.adapter.writeBinary('.trash/unrelated.jpg', changed)

  const copies = await store.collect()
  expect(copies).toHaveLength(3)
  const result = await store.restore(copies)
  expect(result.restored).toBe(2)
  expect(result.left.map((item) => item.path)).toEqual([paths[1]])
  expect(result.left[0]).toMatchObject({ reason: 'changed' })
  for (const path of [paths[0], paths[2]])
    expect(await app.vault.readBinary(app.vault.getFileByPath(path)!)).toEqual(original)
  expect(await app.vault.readBinary(app.vault.getFileByPath(paths[1])!)).toEqual(changed)
  expect(await store.remove(await store.collect())).toBe(1)
  expect((await store.collect()).map((item) => item.path)).toEqual([paths[1]])
  expect(await app.vault.adapter.readBinary('.trash/unrelated.jpg')).toEqual(changed)
})
