import { expect, it } from 'vitest'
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
