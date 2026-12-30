import { expect, it, vi } from 'vitest'
import {
  clearOwnedPhoneExternalFixtures,
  ownedPhoneExternalFixture,
} from '../../src/testing/phoneExternalFixture'

const bytes = (value: string) => new TextEncoder().encode(value)
const root = 'Sync fixtures a1b2c3d4'
const projection = (path: string) =>
  bytes(JSON.stringify({ format: 'abele.external', schema: 1, path }))

it('accepts only the exact synthetic external-file fixture, including offloaded stubs', () => {
  expect(
    ownedPhoneExternalFixture(root, [
      { path: root + '/sample-offline.md', bytes: bytes(`![[${root}/sample-remote.bin]]`) },
      {
        path: root + '/sample-remote.bin.abele-ref',
        bytes: projection(root + '/sample-remote.bin'),
      },
    ])
  ).toBe(true)
  expect(
    ownedPhoneExternalFixture(root, [
      { path: root + '/sample-offline.md', bytes: bytes(`![[${root}/sample-remote.bin]]`) },
      { path: root + '/sample-remote.bin.abele-ref', bytes: bytes('personal file') },
    ])
  ).toBe(false)
  expect(
    ownedPhoneExternalFixture(root, [
      { path: root + '/sample-offline.md', bytes: bytes(`![[${root}/sample-remote.bin]]`) },
      {
        path: root + '/sample-remote.bin.abele-ref',
        bytes: projection(root + '/sample-remote.bin'),
      },
      { path: root + '/other.md', bytes: bytes('personal file') },
    ])
  ).toBe(false)
})

it('accepts the interrupted attachment case after two files were downloaded', () => {
  const png = new Uint8Array(24)
  png.set([137, 80, 78, 71, 13, 10, 26, 10])
  new DataView(png.buffer).setUint32(16, 320)
  new DataView(png.buffer).setUint32(20, 180)
  expect(
    ownedPhoneExternalFixture(root, [
      {
        path: root + '/sample-embeds.md',
        bytes: bytes(
          `# Sample attachments\n\n![[${root}/sample-image.png]]\n\n![[${root}/sample-document.pdf]]\n`
        ),
      },
      { path: root + '/sample-image.png', bytes: png },
      { path: root + '/sample-document.pdf', bytes: bytes('sample document fixture bytes') },
      {
        path: root + '/sample-video.mp4.abele-ref',
        bytes: projection(root + '/sample-video.mp4'),
      },
    ])
  ).toBe(true)
})

it('removes only proved external fixture roots and refuses an uncertain candidate', async () => {
  const entries = new Map([
    [root + '/sample-offline.md', bytes(`![[${root}/sample-remote.bin]]`)],
    [root + '/sample-remote.bin.abele-ref', projection(root + '/sample-remote.bin')],
  ])
  const removed: string[] = []
  const port = {
    list: async (path: string) =>
      path === ''
        ? { files: [], folders: [root, 'Documents'] }
        : { files: [...entries.keys()], folders: [] },
    read: async (path: string) => entries.get(path)!,
    remove: async (path: string) => {
      removed.push(path)
    },
  }
  await expect(clearOwnedPhoneExternalFixtures(port)).resolves.toEqual([root])
  expect(removed).toEqual([root])
  entries.set(root + '/private.md', bytes('personal file'))
  await expect(clearOwnedPhoneExternalFixtures(port)).rejects.toThrow('unproved external fixture')
  expect(removed).toEqual([root])
})

const largePath = root + '/sample-large.bin'
const largeStub = largePath + '.abele-ref'
const largeIdentity = {
  size: 200 * 1024 * 1024,
  sha: 'a1cdeea403c9a6841fd7468eb3c41bd82a8ee1a4a02684214353cb0d7271ff6a',
}
const descriptor = {
  format: 'abele.external',
  schema: 1,
  path: largePath,
  vaultId: 'sample-vault',
  fileId: 'sample-file',
  observedVersionId: 'sample-version',
  sha256: largeIdentity.sha,
  size: largeIdentity.size,
  mime: 'application/octet-stream',
  mtime: 1000,
  offloadedAt: 2000,
}

it.each([
  {
    name: 'stub alone',
    paths: [largeStub],
    stub: descriptor,
    original: largeIdentity,
    owned: true,
  },
  {
    name: 'original alone',
    paths: [largePath],
    stub: descriptor,
    original: largeIdentity,
    owned: true,
  },
  {
    name: 'both files',
    paths: [largePath, largeStub],
    stub: descriptor,
    original: largeIdentity,
    owned: true,
  },
  {
    name: 'wrong stub path',
    paths: [largeStub],
    stub: { ...descriptor, path: 'other.bin' },
    original: largeIdentity,
    owned: false,
  },
  {
    name: 'wrong stub digest',
    paths: [largeStub],
    stub: { ...descriptor, sha256: '0'.repeat(64) },
    original: largeIdentity,
    owned: false,
  },
  {
    name: 'wrong original digest',
    paths: [largePath],
    stub: descriptor,
    original: { ...largeIdentity, sha: '0'.repeat(64) },
    owned: false,
  },
  {
    name: 'partial original with a valid stub',
    paths: [largePath, largeStub],
    stub: descriptor,
    original: { ...largeIdentity, size: largeIdentity.size - 1 },
    owned: false,
  },
  {
    name: 'extra file',
    paths: [largeStub, root + '/extra.md'],
    stub: descriptor,
    original: largeIdentity,
    owned: false,
  },
])(
  'cleans the large-upload fixture only with content proof ($name)',
  async ({ paths, stub, original, owned }) => {
    const remove = vi.fn(async () => {})
    const port = {
      list: async (path: string) =>
        path === '' ? { files: [], folders: [root] } : { files: paths, folders: [] },
      read: async (path: string) => {
        expect(path).toBe(largeStub)
        return bytes(JSON.stringify(stub) + '\n')
      },
      fingerprint: async (path: string) => {
        expect(path).toBe(largePath)
        return original
      },
      remove,
    }
    if (owned) {
      await expect(clearOwnedPhoneExternalFixtures(port)).resolves.toEqual([root])
      expect(remove).toHaveBeenCalledExactlyOnceWith(root)
    } else {
      await expect(clearOwnedPhoneExternalFixtures(port)).rejects.toThrow(
        'unproved external fixture'
      )
      expect(remove).not.toHaveBeenCalled()
    }
  }
)
