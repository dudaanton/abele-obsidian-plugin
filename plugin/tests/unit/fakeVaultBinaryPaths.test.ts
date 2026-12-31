import { expect, it, vi } from 'vitest'
import { buildFakeVault } from '../helpers/fakeVault'

it('looks up missing files without folding every stored filename again', async () => {
  const { adapter } = buildFakeVault(
    Array.from({ length: 100 }, (_, i) => ({ path: `Sample-${i}.md`, content: '' }))
  ).vault
  const normalize = vi.spyOn(String.prototype, 'normalize')
  try {
    expect(await adapter.stat('missing.md')).toBeNull()
    expect(normalize.mock.calls.length).toBeLessThan(100)
  } finally {
    normalize.mockRestore()
  }
  await adapter.rename('Sample-1.md', 'Cafe\u0301.md')
  expect(await adapter.exists('sample-1.md')).toBe(false)
  expect(await adapter.exists('CAFÉ.md')).toBe(true)
  await adapter.remove('Cafe\u0301.md')
  expect(await adapter.exists('CAFÉ.md')).toBe(false)
})

it('keeps binary bytes coherent between vault and adapter writes', async () => {
  const app = buildFakeVault([])
  const file = await app.vault.createBinary('sample.bin', new Uint8Array([255, 0, 254]).buffer)
  expect(new Uint8Array(await app.vault.adapter.readBinary(file.path))).toEqual(
    new Uint8Array([255, 0, 254])
  )
  await app.vault.adapter.writeBinary(file.path, new Uint8Array([128, 3]).buffer)
  expect(new Uint8Array(await app.vault.readBinary(file))).toEqual(new Uint8Array([128, 3]))
})

it('supplies high-level create parents while preserving adapter mutation hooks', async () => {
  const app = buildFakeVault([])
  const write = vi.spyOn(app.vault.adapter, 'writeBinary')
  const file = await app.vault.createBinary('Attachments/sample.bin', new Uint8Array([9]).buffer)
  expect(write).toHaveBeenCalledOnce()
  expect(new Uint8Array(await app.vault.readBinary(file))).toEqual(new Uint8Array([9]))
  await expect(
    app.vault.adapter.writeBinary('Missing/sample.bin', new ArrayBuffer(0))
  ).rejects.toThrow('ENOENT')
})

it('appends independent binary chunks without reading back the prefix', async () => {
  const { adapter } = buildFakeVault([], { appendBinary: true }).vault
  await adapter.writeBinary('.sample', new ArrayBuffer(0))
  const read = vi.spyOn(adapter, 'readBinary')
  const chunk = new Uint8Array([1, 2])
  await adapter.appendBinary!('.sample', chunk.buffer)
  chunk[0] = 3
  await adapter.appendBinary!('.sample', chunk.buffer)
  expect(read).not.toHaveBeenCalled()
  expect(await adapter.stat('.sample')).toMatchObject({ size: 4 })
  expect(new Uint8Array(await adapter.readBinary('.sample'))).toEqual(new Uint8Array([1, 2, 3, 2]))
})

it('preserves explicit timestamps on adapter text writes', async () => {
  const { adapter } = buildFakeVault([]).vault
  await adapter.write('sample.md', 'sample', { ctime: 200, mtime: 300 })
  expect(await adapter.stat('sample.md')).toMatchObject({ ctime: 200, mtime: 300 })
})
