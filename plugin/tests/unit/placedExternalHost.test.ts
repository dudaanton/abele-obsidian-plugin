import { expect, it, vi } from 'vitest'
import { placedExternalHost } from '@/sync/placedExternalHost'
import { LocalFolderPlacement } from '@/sync/localFolderPlacement'
import type { ExternalHostRequest } from '@/sync/external/ObsidianExternalFileHost'

it('reserves physical paths but retains canonical intent and uncertain-outcome evidence', async () => {
  const artifact = {
    path: 'Shared/source.bin',
    operationId: 'operation',
    sha: 'a'.repeat(64),
    size: 1,
    role: 'retained' as const,
  }
  const install = vi.fn(async () => ({
    status: 'outcome-unknown',
    paths: ['Moved/target.bin'],
    artifacts: [{ ...artifact, path: 'Moved/source.bin' }],
  }))
  let reserved: ExternalHostRequest | undefined
  const raw = {
    run: async (
      _serial: unknown,
      request: ExternalHostRequest,
      work: (effects: unknown) => Promise<unknown>
    ) => {
      reserved = request
      request.assertIntent('install', ['Moved/source.bin'], {
        ...artifact,
        path: 'Moved/source.bin',
      })
      return work({ install })
    },
  }
  const intent = vi.fn(),
    host = placedExternalHost(raw as never, new LocalFolderPlacement('Shared', 'Moved'))
  const result = await host.run(
    { run: (work) => work() },
    {
      operationId: 'operation',
      fileId: 'file',
      paths: ['Shared/source.bin', 'Shared/target.bin'],
      assertIntent: intent,
    },
    (effects) => effects.install(artifact, 'Shared/target.bin')
  )
  expect(reserved?.paths).toEqual(['Moved/source.bin', 'Moved/target.bin'])
  expect(intent).toHaveBeenCalledWith('install', ['Shared/source.bin'], artifact)
  expect(install).toHaveBeenCalledWith(
    { ...artifact, path: 'Moved/source.bin' },
    'Moved/target.bin'
  )
  expect(result).toMatchObject({ paths: ['Shared/target.bin'], artifacts: [artifact] })
})

it('checks the physical ancestor after translating a placed attachment path', async () => {
  const { buildFakeVault } = await import('../helpers/fakeVault')
  const { ExternalFileHost } = await import('@/sync/external/ObsidianExternalFileHost')
  const app = buildFakeVault([{ path: 'Moved/sample.bin', content: 'external' }])
  Object.assign(app.workspace, { iterateAllLeaves: () => {} })
  Object.assign(app.vault.adapter, {
    getFullPath: (p: string) => p,
    fsPromises: { lstat: async (p: string) => ({ isSymbolicLink: () => p === 'Moved' }) },
  })
  const read = vi.spyOn(app.vault.adapter, 'readBinary')
  const raw = new ExternalFileHost(app as never, { platform: 'mobile', assertOwned: () => {} })
  const host = placedExternalHost(raw, new LocalFolderPlacement('Shared', 'Moved'))
  try {
    await expect(host.read('Shared/sample.bin')).rejects.toThrow(/symbolic link/i)
    expect(read).not.toHaveBeenCalled()
  } finally {
    raw.close()
  }
})

it.each([
  ['Shared', 'Shared'],
  ['Shared', 'Moved'],
])(
  'finishes a gated mobile download over the large-file limit through a folder placed at %s → %s',
  async (server, local) => {
    const { buildFakeVault } = await import('../helpers/fakeVault')
    const { ExternalFileHost } = await import('@/sync/external/ObsidianExternalFileHost')
    const { gateMobileSource, mobileLargeFileGate } = await import('@/sync/mobileLargeFileGate')
    const app = buildFakeVault([])
    Object.assign(app.workspace, { iterateAllLeaves: () => {} })
    // Bytes are never kept: this case is about who holds the single large-transfer slot.
    const size = 51 * 1024 * 1024
    const raw = new ExternalFileHost(app as never, { platform: 'mobile', assertOwned: () => {} })
    const { BoundedVaultIo } = await import('@/sync/boundedVaultIo')
    const create = vi.spyOn(BoundedVaultIo.prototype, 'create').mockResolvedValue(undefined)
    const append = vi.spyOn(BoundedVaultIo.prototype, 'append').mockResolvedValue(undefined)
    const chunk = new Uint8Array(1024 * 1024)
    const { sha256 } = await import('@noble/hashes/sha2')
    const hash = sha256.create()
    for (let at = 0; at < size; at += chunk.length) hash.update(chunk)
    const sha = Array.from(hash.digest(), (byte) => byte.toString(16).padStart(2, '0')).join('')
    vi.spyOn(raw, 'matches').mockResolvedValue(true)
    const close = vi.fn(async () => {})
    const host = placedExternalHost(raw, new LocalFolderPlacement(server, local))
    const artifact = {
      operationId: 'sample-operation',
      role: 'incoming' as const,
      path: host.artifactPath('.abele-external-sample.incoming'),
      size,
      sha,
    }
    const abort = new AbortController()
    try {
      const staged = host.run(
        { run: (work) => work() },
        {
          operationId: 'sample-operation',
          fileId: 'sample-file',
          paths: [server + '/sample.bin', artifact.path],
          assertIntent: () => {},
        },
        (effects) =>
          effects.stageSource(
            artifact,
            gateMobileSource(
              { size, read: async () => chunk, assertUnchanged: async () => {}, close },
              abort.signal
            ),
            abort.signal
          )
      )
      const stuck = new Promise((resolve) => setTimeout(() => resolve('stuck'), 3000))
      expect(await Promise.race([staged, stuck])).toEqual({ status: 'staged' })
      expect(append.mock.calls.length).toBe(51)
      expect(close).toHaveBeenCalledOnce()
      expect(mobileLargeFileGate.snapshot()).toMatchObject({ active: false, queued: 0 })
    } finally {
      abort.abort()
      create.mockRestore()
      append.mockRestore()
      raw.close()
    }
  }
)
