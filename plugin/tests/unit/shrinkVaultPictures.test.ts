import { expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { buildFakeVault } from '../helpers/fakeVault'
import { shrinkVaultPictures } from '@/media/shrinkVaultPictures'
import { encodeSmaller } from '@/media/shrinkEncoding'

vi.mock('@/media/shrinkEncoding', () => ({ encodeSmaller: vi.fn() }))

it.each([false, true])(
  'accepts fractional native mtimes and detects a submillisecond change (%s)',
  async (changed) => {
    const app = buildFakeVault([{ path: 'sample.jpg', content: 'sample picture' }])
    const { vault } = app
    const file = vault.getFileByPath('sample.jpg')!
    const stat = vault.adapter.stat.bind(vault.adapter)
    let fraction = 0.25
    vi.spyOn(vault.adapter, 'stat').mockImplementation(async (path) => {
      const info = await stat(path)
      return info && path === file.path ? { ...info, mtime: file.stat.mtime + fraction } : info
    })
    vi.mocked(encodeSmaller).mockImplementationOnce(async () => {
      if (changed) fraction = 0.75
      return changed ? { bytes: Uint8Array.of(1).buffer } : { reason: 'small' }
    })
    const report = vi.fn()
    await shrinkVaultPictures(
      app as unknown as App,
      [{ path: file.path, kind: 'jpeg', size: file.stat.size, mtime: file.stat.mtime }],
      { largest: 320, mobile: false, keep: true, stopped: () => false },
      report
    )
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ path: file.path }), {
      reason: changed ? 'changed' : 'small',
    })
    if (changed) expect(fraction).toBe(0.75)
  }
)
