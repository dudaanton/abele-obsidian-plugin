import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import UnusedMediaModal from '@/components/UnusedMediaModal.vue'
import { buildFakeVault } from '../helpers/fakeVault'
import { GlobalStore } from '@/stores/GlobalStore'
import { Platform } from 'obsidian'

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.restoreAllMocks()
})
async function open(
  specs: Parameters<typeof buildFakeVault>[0],
  prepare?: (app: ReturnType<typeof buildFakeVault>) => void
) {
  const app = buildFakeVault(specs)
  prepare?.(app)
  ;(GlobalStore.getInstance() as any)._app = app
  const wrapper = mount(UnusedMediaModal, {
    shallow: true,
    global: {
      stubs: {
        ObsidianModal: { template: '<div><slot /></div>' },
        EntryRow: { template: '<div><slot /><slot name="meta" /></div>' },
        Disclosure: {
          props: ['label', 'modelValue'],
          emits: ['update:modelValue'],
          template: `<div><button @click="$emit('update:modelValue', !modelValue)">{{ label }}</button><slot v-if="modelValue" /></div>`,
        },
      },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await vi.waitFor(() => expect((wrapper.vm as any).$.setupState.scanning).toBe(false), {
    timeout: 5000,
  })
  return { app, wrapper, state: (wrapper.vm as any).$.setupState }
}

async function disclosedPaths(wrapper: VueWrapper, section: 'partial' | 'missing') {
  const notice = wrapper.get('.abele-unused-media__' + section)
  expect(notice.attributes('title')).toBeUndefined()
  expect(notice.find('.abele-unused-media__source').exists()).toBe(false)
  await notice.get('button').trigger('click')
  return notice.findAll('.abele-unused-media__source').map((row) => row.attributes('data-path'))
}

describe('unused media safety', () => {
  it('opens the files named in a partial scan', async () => {
    const { app, wrapper } = await open([
      { path: 'Sample/sample-data.json', content: '{"cover":"sample-image.png"' },
      { path: 'sample-image.png' },
    ])
    const openFile = vi.fn()
    Object.assign(app.workspace, { getLeaf: () => ({ openFile }) })
    const notice = wrapper.get('.abele-unused-media__partial')
    expect(notice.text()).toContain('1 file could not be read in full')
    expect(notice.text()).not.toContain('properties')
    expect(notice.find('button-stub').exists()).toBe(false)
    await notice.get('button').trigger('click')
    expect(notice.text()).toContain('properties')
    await notice.get('button-stub').trigger('click')
    expect(openFile).toHaveBeenCalledWith(app.vault.getFileByPath('Sample/sample-data.json'))
  })

  it('recognizes AVIF while retaining references from chats', async () => {
    const { state, wrapper } = await open([
      { path: 'sample-unused.avif' },
      { path: 'sample-used.avif' },
      { path: 'sample-chat.abchat', content: '{"attachments":["sample-used.avif"]}' },
      { path: 'sample-divider.md', content: '---\n\nA note starts with a divider.' },
    ])
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-unused.avif'])
    expect(state.items[0].mediaType).toBe('image')
    expect(wrapper.find('.abele-unused-media__partial').exists()).toBe(false)
  })

  it('keeps resolved links, HTML attributes and nested properties; lists only media largest first', async () => {
    const { state, app } = await open([
      {
        path: 'sample-note.md',
        content: '![[sample-linked.png]] <img src="sample-html.png">',
        frontmatter: { cover: { values: ['sample-property.png'] } },
      },
      ...['linked', 'html', 'property', 'orphan'].map((n) => ({ path: `sample-${n}.png` })),
      { path: 'sample-other.txt' },
    ])
    expect(state.items.map((i: any) => i.path)).toEqual(['sample-orphan.png'])
    await state.deleteAll()
    expect(state.items[0].status).toBe('deleted')
    expect(app.vault.getAbstractFileByPath('sample-orphan.png')).toBeNull()
    expect(app.vault.getAbstractFileByPath('sample-linked.png')).not.toBeNull()
  })

  // BUG: the resolved Markdown index contains no chat or structured-file attachments.
  it('keeps attachments in log chats, legacy chats, canvases, bases and JSON sidecars', async () => {
    const sources = [
      {
        path: 'sample-log.abchat',
        content: '{"v":2,"k":"meta"}\n{"k":"msg","attachments":["sample-log.png"]}\n',
      },
      {
        path: 'sample-legacy.json',
        content: JSON.stringify({ messages: [{ attachments: ['sample-legacy.png'] }] }),
      },
      {
        path: 'sample-board.canvas',
        content: JSON.stringify({ nodes: [{ file: 'sample-board.png' }] }),
      },
      { path: 'sample-view.base', content: 'cover: sample-view.png\n' },
      {
        path: 'sample-sidecar.json',
        content: JSON.stringify({ nested: { image: '![[sample-sidecar.png|100]]' } }),
      },
    ]
    const { state } = await open([
      ...sources,
      ...['log', 'legacy', 'board', 'view', 'sidecar'].map((n) => ({ path: `sample-${n}.png` })),
    ])
    expect(state.items).toEqual([])
  })

  // BUG: a scan result is not proof that an attachment is still unused at deletion time.
  it('rechecks usage before trashing a previewed orphan', async () => {
    const { state, app } = await open([{ path: 'sample-orphan.png' }])
    await (app.vault as any).create('sample-chat.abchat', '{"attachments":["sample-orphan.png"]}')
    await state.deleteAll()
    expect(app.vault.getAbstractFileByPath('sample-orphan.png')).not.toBeNull()
    expect(state.items[0].status).toBe('error')
  })

  it('reads an unchanged note once however many files are deleted', async () => {
    const { state, app } = await open([
      { path: 'sample-one.md', content: 'One' },
      { path: 'sample-two.md', content: 'Two' },
      ...['a', 'b', 'c'].map((n) => ({ path: `sample-${n}.png` })),
    ])
    const read = vi.spyOn(app.vault, 'read')
    await state.deleteAll()
    expect(state.items.map((i: any) => i.status)).toEqual(['deleted', 'deleted', 'deleted'])
    expect(read.mock.calls.map(([file]) => file.path).sort()).toEqual([
      'sample-one.md',
      'sample-two.md',
    ])
  })

  /** Runs `change` once, right after the first file has gone to the trash. */
  function afterFirstDeletion(app: any, change: () => Promise<unknown>) {
    const trash = app.fileManager.trashFile.bind(app.fileManager)
    let done = false
    vi.spyOn(app.fileManager, 'trashFile').mockImplementation(async (file: unknown) => {
      await trash(file)
      if (done) return
      done = true
      await change()
    })
  }

  it('keeps a file a note or a new chat starts to use while others are being deleted', async () => {
    const { state, app } = await open([
      { path: 'sample-note.md', content: 'Nothing yet' },
      ...['a', 'b', 'c'].map((n) => ({ path: `sample-${n}.png` })),
    ])
    const [, second, third] = state.items.map((i: any) => i.path)
    afterFirstDeletion(app, async () => {
      const note = app.vault.getFileByPath('sample-note.md')!
      await app.vault.modify(note, `<img src="${second}">`)
      await (app.vault as any).create('sample.abchat', JSON.stringify({ attachments: [third] }))
    })
    await state.deleteAll()
    expect(state.items.map((i: any) => i.status)).toEqual(['deleted', 'error', 'error'])
  })

  it('looks again where unchanged links lead once the file they led to is gone', async () => {
    const { state, app } = await open([
      { path: 'sample-chat.json', content: '{"image":"sample-pick"}' },
      { path: 'sample-pick.png' },
      { path: 'sample-a.png' },
      { path: 'sample-b.png' },
    ])
    const last = state.items[1].path
    const find = app.metadataCache.getFirstLinkpathDest.bind(app.metadataCache)
    let moved = false
    vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((target, source) =>
      moved && target.startsWith('sample-pick')
        ? app.vault.getFileByPath(last)
        : find(target, source)
    )
    afterFirstDeletion(app, async () => {
      await (app.vault as any).delete(app.vault.getFileByPath('sample-pick.png'))
      moved = true
    })
    await state.deleteAll()
    expect(state.items.map((i: any) => i.status)).toEqual(['deleted', 'error'])
  })

  it('reads complete records in a line-delimited JSON file without a partial notice', async () => {
    const { state, wrapper } = await open([
      {
        path: 'sample-log.json',
        content:
          '{"cover":"sample-image.png"}\n{"description":"Discuss sample-image.png.backup later"}\n',
      },
      { path: 'sample-image.png' },
      { path: 'sample-image.png.backup.png' },
    ])
    expect(wrapper.find('.abele-unused-media__partial').exists()).toBe(false)
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-image.png.backup.png'])
  })

  it('keeps attachments mentioned in a torn chat while listing unrelated media', async () => {
    const { state } = await open([
      { path: 'sample-torn.abchat', content: '{"attachments":["sample-protected.png"' },
      { path: 'sample-protected.png' },
      { path: 'sample-orphan.png' },
    ])
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-orphan.png'])
    expect(state.scanError).toBe('')
  })

  it.each([
    ['sample-note.md', '---\ndescription: sample: invalid\ncover: sample-image.png\n---'],
    ['sample-data.json', '{/* cover: sample-image.png */}'],
    ['sample-log.jsonl', '{"cover":"sample-image.png"}\n{"broken":'],
    ['sample-view.base', 'description: sample: invalid\ncover: sample-image.png'],
    ['sample-board.canvas', '{"nodes":[{"file":"sample-image.png"'],
    ['sample-thread.abcomment', '{"unsupported":"sample-image.png"}'],
    ['sample-data.yaml', 'description: sample: invalid\ncover: sample-image.png'],
    ['sample-data.yml', 'description: sample: invalid\ncover: sample-image.png'],
  ])('keeps media mentioned in %s and names the source quietly', async (path, content) => {
    const { state, wrapper } = await open([
      { path, content },
      { path: 'sample-image.png' },
      { path: 'sample-orphan.png' },
    ])
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-orphan.png'])
    const notice = wrapper.get('.abele-unused-media__partial')
    expect(notice.text()).toContain('1 file')
    expect(await disclosedPaths(wrapper, 'partial')).toEqual([path])
  })

  it('matches encoded, escaped and canonically equivalent names in broken data', async () => {
    const { state } = await open([
      {
        path: 'sample-data.json',
        content: String.raw`{"broken": ["sample%20caf%C3%A9", "sample\/sample\u0020lake.png", "sample thé", "%FF%73ample%20hill"`,
      },
      ...['sample café.png', 'sample/sample lake.png', 'sample thé.png', 'sample hill.png'].map(
        (path) => ({ path })
      ),
      { path: 'sample-orphan.png' },
    ])
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-orphan.png'])
  })

  it('names a file that cannot be read and offers nothing', async () => {
    const { state } = await open(
      [{ path: 'sample-note.md' }, { path: 'sample-orphan.png' }],
      (app) => {
        vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('sample read failure'))
        vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue(null)
      }
    )
    expect(state.items).toEqual([])
    expect(state.scanError).toContain('sample-note.md')
    expect(state.scanError).not.toContain('sample read failure')
  })

  it('keeps indexed embeds of a missing note and offers unrelated media', async () => {
    const { state, wrapper } = await open(
      ['sample-note.md', 'sample-keep.png', 'sample-unused.png', 'sample-torn.json'].map(
        (path) => ({ path })
      ),
      (app) => {
        vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('ENOENT: sample disk location'))
        vi.spyOn(app.vault.adapter, 'list').mockResolvedValue({
          files: ['sample-keep.png', 'sample-unused.png'],
          folders: [],
        })
        vi.spyOn(app.vault.adapter, 'stat').mockResolvedValue(null)
        const note = app.vault.getFileByPath('sample-note.md')!
        Object.assign(app.metadataCache.getFileCache(note)!, {
          embeds: [{ link: 'sample-keep.png' }],
        })
      }
    )
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-unused.png'])
    expect(await disclosedPaths(wrapper, 'missing')).toContain('sample-note.md')
  })

  it('reads a replacement after ENOENT without listing a healthy parent', async () => {
    let list: ReturnType<typeof vi.spyOn>
    const { state } = await open(
      [
        { path: 'sample-folder/sample-note.md' },
        { path: 'sample-keep.png' },
        { path: 'sample-unused.png' },
      ],
      (app) => {
        list = vi.spyOn(app.vault.adapter, 'list')
        vi.spyOn(app.vault, 'read')
          .mockRejectedValueOnce(new Error('ENOENT'))
          .mockResolvedValue('![[sample-keep.png]]')
      }
    )
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-unused.png'])
    expect(list!.mock.calls.some(([path]) => path === 'sample-folder')).toBe(false)
  })

  it.each(['root', 'parent'])('blocks cleanup on %s mount evidence', async (failure) => {
    const { state } = await open(
      [{ path: 'sample-folder/sample-chat.abchat' }, { path: 'sample-unused.png' }],
      (app) => {
        vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('ENOENT'))
        vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (path) => {
          if (failure === 'root' || path) throw new Error('EIO')
          return { files: ['sample-unused.png'], folders: ['sample-folder'] }
        })
      }
    )
    expect(state.items).toEqual([])
    expect(state.scanError).toContain(failure === 'root' ? 'storage' : 'sample-chat.abchat')
    expect(state.scanError).not.toMatch(/ENOENT|EIO/)
  })

  it.each([
    ['many stale notes', 40, 0, 'present', false],
    ['many stale notes with only resolved links', 40, 0, 'present', false],
    ['deleted folder', 3, 1, 'deleted', false],
    ['emptied folder', 3, 1, 'empty', false],
    ['emptied nested folder with many missing chats', 0, 25, 'empty', true],
    ['exactly one fifth of structured sources gone', 0, 25, 'empty', false, 100],
    ['one missing chat', 0, 1, 'present', false],
    ['one missing note without a cache', 1, 0, 'empty', false],
  ] as const)(
    'handles %s with bounded folder listings',
    async (scenario, notes, chats, diskState, blocked, healthyCount = 0) => {
      const folder = 'sample-parent/sample-folder'
      const sources = [
        ...Array.from({ length: notes }, (_, i) => ({ path: folder + '/sample-' + i + '.md' })),
        ...Array.from({ length: chats }, (_, i) => ({ path: folder + '/sample-' + i + '.abchat' })),
      ]
      const healthy = Array.from({ length: healthyCount }, (_, i) => ({
        path: 'sample-healthy-' + i + '.json',
      }))
      const { state, wrapper, app } = await open(
        [...sources, ...healthy, { path: 'sample-unused.png' }, { path: 'sample-kept.png' }],
        (app) => {
          vi.spyOn(app.vault, 'read').mockImplementation(async (file) => {
            if (file.path.startsWith('sample-healthy-')) return '{}'
            throw new Error('ENOENT')
          })
          vi.spyOn(app.vault.adapter, 'stat').mockResolvedValue(null)
          vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (path) => {
            if (!path)
              return {
                files: ['sample-unused.png', 'sample-kept.png', ...healthy.map(({ path }) => path)],
                folders: ['sample-parent'],
              }
            if (path === 'sample-parent') {
              return {
                files: ['sample-parent/sample-marker.txt'],
                folders: diskState === 'deleted' ? [] : [folder],
              }
            }
            if (diskState === 'deleted') throw new Error('ENOENT')
            return {
              files: diskState === 'empty' ? [] : [folder + '/sample-marker.txt'],
              folders: [],
            }
          })
          if (scenario === 'many stale notes with only resolved links') {
            vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue(null)
            for (const { path } of sources) {
              app.metadataCache.resolvedLinks[path] = { 'sample-kept.png': 1 }
            }
          } else if (notes === 1) vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue(null)
          else if (notes) {
            const note = app.vault.getFileByPath(sources[0].path)!
            Object.assign(app.metadataCache.getFileCache(note)!, {
              embeds: [{ link: 'sample-kept.png' }],
            })
          }
        }
      )
      if (blocked) {
        expect(state.items).toEqual([])
        expect(state.scanError).toContain('storage')
      } else {
        expect(state.scanError).toBe('')
        expect(state.items.map((item: any) => item.path)).toEqual(
          notes > 1 ? ['sample-unused.png'] : ['sample-unused.png', 'sample-kept.png']
        )
        const notice = wrapper.get('.abele-unused-media__missing')
        expect(notice.text()).toContain(String(sources.length))
        if (notes === 40) {
          expect((await disclosedPaths(wrapper, 'missing')).sort()).toEqual(
            sources.map(({ path }) => path).sort()
          )
        }
      }
      const calls = vi.mocked(app.vault.adapter.list).mock.calls
      expect(calls.filter(([path]) => path === folder)).toHaveLength(1)
      expect(calls.filter(([path]) => path === 'sample-parent').length).toBeLessThanOrEqual(1)
    }
  )

  it('uses the cache of an unreadable note and reports every unreadable structured source', async () => {
    const { state, wrapper } = await open(
      ['sample-note.md', 'sample-keep.png', 'sample-unused.png'].map((path) => ({ path })),
      (app) => {
        vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('EACCES'))
        const note = app.vault.getFileByPath('sample-note.md')!
        Object.assign(app.metadataCache.getFileCache(note)!, {
          embeds: [{ link: 'sample-keep.png' }],
        })
      }
    )
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-unused.png'])
    expect(await disclosedPaths(wrapper, 'partial')).toEqual(['sample-note.md'])

    const blocked = await open(
      ['sample-first.json', 'sample-second.canvas', 'sample-unused.png'].map((path) => ({ path })),
      (app) => {
        vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('EACCES'))
      }
    )
    expect(blocked.state.items).toEqual([])
    expect(blocked.state.scanError).toContain('Could not read 2 files')
    expect(blocked.state.scanError).toContain('sample-first.json')
    expect(blocked.state.scanError).toContain('sample-second.canvas')
  })

  it('checks for a dropped mount before moving a previewed orphan to the trash', async () => {
    const { state, app } = await open([{ path: 'sample-unused.png' }])
    vi.spyOn(app.vault.adapter, 'list').mockRejectedValue(new Error('EIO'))
    await state.deleteAll()
    expect(app.vault.getFileByPath('sample-unused.png')).not.toBeNull()
    expect(state.items[0].error).toContain('storage')
  })

  it('rechecks nested storage even when the previous delete cached its references', async () => {
    const { state, app } = await open([
      { path: 'sample-folder/sample-chat.abchat' },
      { path: 'sample-first.png' },
      { path: 'sample-second.png' },
    ])
    afterFirstDeletion(app, async () => {
      vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('ENOENT'))
      const list = app.vault.adapter.list.bind(app.vault.adapter)
      vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (path) =>
        path === 'sample-folder' ? Promise.reject(new Error('EIO')) : list(path)
      )
    })
    await state.deleteAll()
    expect(state.items.map((item: any) => item.status)).toEqual(['deleted', 'error'])
    expect(state.items[1].error).toContain('sample-folder/sample-chat.abchat')
  })

  it.each(['file', 'folder'])(
    'treats a normalised %s entry as present after ENOENT',
    async (kind) => {
      const path = 'sample-folder/sample-cafe\u0301.json'
      const { state } = await open([{ path }, { path: 'sample-unused.png' }], (app) => {
        vi.spyOn(app.vault, 'read').mockRejectedValue(new Error('ENOENT'))
        const list = app.vault.adapter.list.bind(app.vault.adapter)
        vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (parent) =>
          parent === 'sample-folder'
            ? {
                files: kind === 'file' ? [path.normalize('NFC')] : [],
                folders: kind === 'folder' ? [path.normalize('NFC')] : [],
              }
            : list(parent)
        )
        vi.spyOn(app.vault.adapter, 'stat').mockResolvedValue(null)
      })
      expect(state.items).toEqual([])
      expect(state.scanError).toContain(path)
    }
  )

  it('names a chat blocked by the phone read limit without attempting to read it', async () => {
    const wasPhone = Platform.isPhone
    Platform.isPhone = true
    try {
      const read = vi.fn(async () => '')
      const { state } = await open(
        [{ path: 'sample-chat.abchat' }, { path: 'sample-orphan.png' }],
        (app) => {
          app.vault.getFileByPath('sample-chat.abchat')!.stat.size = 5 * 1024 * 1024
          vi.spyOn(app.vault, 'read').mockImplementation(read)
        }
      )
      expect(state.items).toEqual([])
      expect(state.scanError).toContain('sample-chat.abchat')
      expect(read).not.toHaveBeenCalled()
    } finally {
      Platform.isPhone = wasPhone
    }
  })

  it('resolves decoded references in good lines of a damaged log', async () => {
    const { state } = await open(
      [
        {
          path: 'sample-log.jsonl',
          content: String.raw`{"cover":"\u005b\u005bsample-alias\u005d\u005d"}` + '\n{"broken":',
        },
        { path: 'sample-image.png' },
        { path: 'sample-orphan.png' },
      ],
      (app) => {
        vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((target) =>
          target === 'sample-alias' ? app.vault.getFileByPath('sample-image.png') : null
        )
      }
    )
    expect(state.items.map((item: any) => item.path)).toEqual(['sample-orphan.png'])
  })

  it('uses the fallback during deletion and caches an unchanged broken source', async () => {
    const { state, app } = await open([
      { path: 'sample-note.md', content: 'Nothing yet' },
      ...['first', 'second', 'third'].map((name) => ({ path: `sample-${name}.png` })),
    ])
    const [, protectedItem] = state.items
    afterFirstDeletion(app, async () => {
      const note = app.vault.getFileByPath('sample-note.md')!
      await app.vault.modify(
        note,
        `---\ndescription: sample: invalid\ncover: ${protectedItem.path}\n---`
      )
      // The in-memory writer does not update the Obsidian index's stat.
      note.stat.mtime++
    })
    const read = vi.spyOn(app.vault, 'read')
    await state.deleteAll()
    expect(state.items.map((item: any) => item.status)).toEqual(['deleted', 'error', 'deleted'])
    expect(app.vault.getFileByPath(protectedItem.path)).not.toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keeps media referenced by balanced Markdown targets inside chat text', async () => {
    const { state } = await open([
      {
        path: 'sample-chat.abchat',
        content: JSON.stringify({ content: '![sample](sample-image(1).png)' }),
      },
      { path: 'sample-image(1).png' },
    ])
    expect(state.items).toEqual([])
  })

  it('shows trash errors instead of claiming deletion', async () => {
    const { state, app } = await open([{ path: 'sample-orphan.pdf' }])
    vi.spyOn(app.fileManager as any, 'trashFile').mockRejectedValue(new Error('sample failure'))
    await state.deleteAll()
    expect(state.items[0]).toMatchObject({
      status: 'error',
      error: 'The storage operation could not be completed.',
    })
  })
})
