import { describe, expect, it, vi } from 'vitest'
import { saveImageToVault } from '@/ai/tools/imageUtils'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { useVault } from '../helpers/testEnv'

describe('images saved to the configured attachment folder', () => {
  it('saves in the vault root for the same-folder setting when there is no note', async () => {
    const app = useVault([])
    Object.assign(app.vault, { getConfig: () => './' })
    const createFolder = vi
      .spyOn(app.vault, 'createFolder')
      .mockRejectedValue(new Error('Folder already exists.'))
    const path = await saveImageToVault('data:image/png;base64,c2FtcGxl', 'sample-image')
    expect(path).toBe('sample-image.png')
    expect(createFolder).not.toHaveBeenCalled()
  })

  it('grants only the image returned by an exclusive save under a delegation ceiling', async () => {
    const app = useVault([])
    Object.assign(app.vault, { getConfig: () => 'Sample media' })
    await app.vault.createFolder('Sample media')
    const original = 'Sample media/sample-image.png'
    await app.vault.createBinary(original, new ArrayBuffer(4))
    const caller = new ScopeResolver()
    const scope = new ScopeResolver()
    scope.setCeiling(caller.snapshot())
    try {
      const saved = await saveImageToVault(
        'data:image/png;base64,c2FtcGxl',
        'sample-image',
        undefined,
        app,
        scope
      )
      expect(saved).toBe('Sample media/sample-image 1.png')
      expect(scope.getAccessiblePaths()).toEqual([saved])
      expect(scope.isInScope(original)).toBe(false)
      expect(caller.isInScope(saved)).toBe(false)
    } finally {
      scope.destroy()
      caller.destroy()
    }
  })
})
