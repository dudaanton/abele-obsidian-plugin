import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAttachmentsForApi, importExternalFile } from '@/ai/attachments'
import { useVault } from '../helpers/testEnv'

beforeEach(() => vi.restoreAllMocks())

describe('chat attachment import destinations', () => {
  it.each(['/', '.', './'])('imports into the vault root for %s', async (folder) => {
    const app = useVault([])
    Object.assign(app.vault, { getConfig: () => folder })
    const createFolder = vi
      .spyOn(app.vault, 'createFolder')
      .mockRejectedValue(new Error('Folder already exists.'))
    const imported = await importExternalFile(new File(['sample content'], 'sample-attachment.txt'))
    expect(imported.path).toBe('sample-attachment.txt')
    expect(createFolder).not.toHaveBeenCalled()
  })

  it('creates the configured folder and keeps existing attachments', async () => {
    const app = useVault([
      { path: 'Sample attachments/sample-attachment.txt', content: 'original' },
    ])
    Object.assign(app.vault, { getConfig: () => 'Sample attachments' })
    const imported = await importExternalFile(new File(['new content'], 'sample-attachment.txt'))
    expect(imported.path).toBe('Sample attachments/sample-attachment 1.txt')
    expect(
      await app.vault.read(
        app.vault.getAbstractFileByPath('Sample attachments/sample-attachment.txt') as never
      )
    ).toBe('original')
  })
})

it('labels three pictures with the same links used in the message', async () => {
  const paths = ['Media/sample.png', 'Media/sample-1.png', 'Other/sample.png']
  const app = useVault(paths.map((path) => ({ path, raw: '' })))
  const links = ['[[Media/sample.png]]', '[[sample-1.png]]', '[[Other/sample.png]]']
  Object.assign(app.fileManager, {
    generateMarkdownLink: ({ path }: { path: string }) => links[paths.indexOf(path)],
  })
  const parts = await resolveAttachmentsForApi(paths)
  expect(parts.map((part) => part.type)).toEqual([
    'text', 'image_url', 'text', 'image_url', 'text', 'image_url',
  ])
  expect(parts.filter((part) => part.type === 'text').map((part) => part.text)).toEqual([
    '[Image: Media/sample.png]',
    '[Image: Media/sample-1.png ([[sample-1.png]])]',
    '[Image: Other/sample.png]',
  ])
})
