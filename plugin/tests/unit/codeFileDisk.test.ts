import { beforeEach, expect, it, vi } from 'vitest'
import type { TFile, Vault } from 'obsidian'
import { readCodeFile } from '@/views/codeFileDisk'
import { PREVIEW_BYTES, SAMPLE_BYTES } from '@/views/codeFile'

const source = vi.hoisted(() => ({
  size: 0,
  read: vi.fn(),
  assertUnchanged: vi.fn(),
  close: vi.fn(),
}))
vi.mock('@/sync/boundedVaultIo', () => ({
  BoundedVaultIo: class {
    async openRead() {
      return source
    }
  },
}))
vi.mock('@/sync/vaultPathLinks', () => ({ vaultDisk: () => ({}) }))

const vault = {} as Vault
const file = { path: 'sample.bin' } as TFile

beforeEach(() => {
  vi.clearAllMocks()
  source.size = 10 * PREVIEW_BYTES
  source.read.mockImplementation((_offset: number, length: number) => new Uint8Array(length))
})

it('stops at the first 64 KB for a suspected binary before approval', async () => {
  const result = await readCodeFile(vault, file, false)
  expect(result).toEqual({ binary: true, bytes: null, size: source.size })
  expect(source.read).toHaveBeenCalledExactlyOnceWith(0, SAMPLE_BYTES)
  expect(source.assertUnchanged).toHaveBeenCalledOnce()
  expect(source.close).toHaveBeenCalledOnce()
})

it('reads at most 2 MiB for an approved binary preview', async () => {
  const result = await readCodeFile(vault, file, true)
  expect(result.binary).toBe(true)
  expect(result.bytes?.length).toBe(PREVIEW_BYTES)
  expect(source.read).toHaveBeenCalledTimes(
    1 + Math.ceil((PREVIEW_BYTES - SAMPLE_BYTES) / (256 * 1024))
  )
  expect(source.close).toHaveBeenCalledOnce()
})

it('reads only a prefix of oversized text and closes the source on failure', async () => {
  source.size = 33 * 1024 * 1024
  source.read.mockImplementation((_offset: number, length: number) =>
    new Uint8Array(length).fill(0x61)
  )
  expect((await readCodeFile(vault, file, false)).bytes?.length).toBe(4 * SAMPLE_BYTES)
  source.read.mockRejectedValueOnce(new Error('sample read failed'))
  await expect(readCodeFile(vault, file, false)).rejects.toThrow('sample read failed')
  expect(source.close).toHaveBeenCalledTimes(2)
})
