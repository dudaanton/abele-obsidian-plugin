import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import type { QueryController } from 'obsidian'
import { MapView } from '@/bases/MapView'
import type { Background } from '@/maps/core/model'

const captured = vi.hoisted(() => ({
  props: null as Record<string, any> | null,
  dialog: null as Record<string, any> | null,
  backgrounds: [] as Background[],
  retainedPath: null as string | null,
}))
vi.mock('@/components/mapBase/MapBaseView.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      setup(_, { attrs }) {
        captured.props = attrs
        return () => h('div')
      },
    }),
  }
})
vi.mock('@/sync/external/fileAccess', () => ({
  externalLinkPath: (app: any, link: string, source: string) =>
    captured.retainedPath ?? app.metadataCache.getFirstLinkpathDest(link, source)?.path ?? null,
}))
vi.mock('@/components/mapBase/MapFormulaCreate.vue', () => ({ default: {} }))
vi.mock('@/services/AbeleConfig', () => ({
  AbeleConfig: {
    getInstance: () => ({
      mapBackgrounds: captured.backgrounds,
      mapCoordinatesProperty: 'position',
      version: shallowRef(0),
    }),
  },
}))
vi.mock('@/modal/componentDialog', () => ({
  openComponentDialog: (_: unknown, props: Record<string, unknown>) => {
    captured.dialog = props
    return { close: vi.fn() }
  },
}))
vi.mock('obsidian', async (original) => {
  class StringValue {
    constructor(private value: string) {}
    toString() {
      return this.value
    }
    isTruthy() {
      return !!this.value
    }
  }
  class BasesView {
    constructor(controller: object) {
      Object.assign(this, controller)
    }
    createFileForView = vi.fn(
      async (_: unknown, processor: (fm: Record<string, unknown>) => void) => {
        const fm = {}
        processor(fm)
        return fm
      }
    )
    register() {}
    registerEvent() {}
  }
  return {
    ...(await original<object>()),
    BasesView,
    StringValue,
    NullValue: class {},
    ListValue: class {},
  }
})
afterEach(() => {
  captured.retainedPath = null
  captured.props = captured.dialog = null
  document.body.empty()
})

it('reads without writes, preserves a moved camera on row updates, and gates formula creation', async () => {
  const { StringValue } = await import('obsidian')
  let baseTiles: string | undefined
  const config = {
    get: (key: string) => (key === 'center' ? '0, 0' : key === 'mapTiles' ? baseTiles : undefined),
    getAsPropertyId: (key: string) => (key === 'coordinates' ? 'formula.position' : null),
    getEvaluatedFormula: () => null,
    getOrder: () => [],
    getDisplayName: (id: string) => id,
    set: vi.fn(),
  }
  const controller = {
    config,
    allProperties: ['note.position'],
    data: {
      data: [
        {
          file: { path: 'Sample.md', basename: 'Sample' },
          getValue: () => new StringValue('1, 2'),
        },
      ],
    },
    app: {
      vault: { getMarkdownFiles: () => [{}], getFileByPath: () => null },
      workspace: { openLinkText: vi.fn() },
    },
  }
  const host = document.body.createDiv()
  const view = new MapView(controller as unknown as QueryController, host)
  view.onDataUpdated()
  await nextTick()
  expect(captured.props?.places).toMatchObject([{ lat: 1, lon: 2 }])
  expect(captured.props?.backgroundSource).toBe('default')
  expect(captured.props?.backgrounds).toEqual([{ id: 'default', name: 'Default' }])
  expect(captured.props?.background).toBe('default')
  expect(captured.props?.batchOne).not.toBe(true)
  captured.props!['onUpdate:list'](true)
  await nextTick()
  expect(captured.props?.list).toBe(true)
  expect(await captured.props!.loadPlace(captured.props!.places[0])).toMatchObject({
    state: 'deleted',
  })
  expect(config.set).not.toHaveBeenCalled()
  const create = (view as unknown as { createFileForView: ReturnType<typeof vi.fn> })
    .createFileForView
  expect(create).not.toHaveBeenCalled()
  captured.props!.onCamera({ center: [7, 8], zoom: 9 })
  view.onDataUpdated()
  await nextTick()
  expect(view.getEphemeralState()).toEqual({ center: { lng: 7, lat: 8 }, zoom: 9 })
  expect(config.set).not.toHaveBeenCalled()
  captured.props!.onFailure('offline')
  view.onDataUpdated()
  await nextTick()
  expect(captured.props!.problem).toBe('offline')
  captured.props!.onRetry()
  await nextTick()
  expect(captured.props!.problem).toBeNull()
  captured.props!.onFailure('offline')
  captured.props!.onRecovered()
  await nextTick()
  expect(captured.props!.problem).toBeNull()
  // Only a lost connection comes back by itself.
  captured.props!.onFailure('lost-context')
  captured.props!.onRecovered()
  await nextTick()
  expect(captured.props!.problem).toBe('lost-context')
  captured.props!.onRetry()
  await nextTick()
  captured.backgrounds = [
    { id: 'one', name: 'Sample background', light: ['https://example.test/one.json'], dark: [] },
    { id: 'two', name: 'Sample background', light: ['https://example.test/two.json'], dark: [] },
  ]
  view.onDataUpdated()
  await nextTick()
  expect(captured.props!.backgrounds.map((entry: { id: string }) => entry.id)).toEqual([
    'default',
    'named:one',
    'named:two',
  ])
  captured.props!.onBackground('named:two')
  await nextTick()
  expect(captured.props!.styleUrl).toBe('https://example.test/two.json')
  captured.backgrounds = [captured.backgrounds[0]]
  view.onDataUpdated()
  await nextTick()
  expect(captured.props!.styleUrl).toBe('https://example.test/one.json')
  expect(captured.props!.backgroundSource).toBe('settings')
  captured.props!.onBackground('default')
  await nextTick()
  expect(captured.props!.backgroundSource).toBe('default')
  expect(captured.props!.background).toBe('default')
  view.onDataUpdated()
  await nextTick()
  expect(captured.props!.background).toBe('default')
  baseTiles = 'https://example.test/one.json'
  captured.props!.onBackground('view:tiles')
  view.onDataUpdated()
  await nextTick()
  expect(captured.props!.styleUrl).toBe(baseTiles)
  expect(captured.props!.backgroundSource).toBe('base')
  captured.props!.onBackground('named:one')
  await nextTick()
  expect(captured.props!.styleUrl).toBe(baseTiles)
  expect(captured.props!.backgroundSource).toBe('settings')
  expect(config.set).not.toHaveBeenCalled()
  captured.props!.onCreate(12, 20)
  expect(create).not.toHaveBeenCalled()
  expect(captured.dialog?.formula).toBe('formula.position')
  captured.dialog!.onCreate('position')
  expect(await create.mock.results[0].value).toEqual({ position: '12, 20' })
  captured.props!.onCentre(0, 0)
  expect(config.set).toHaveBeenCalledWith('center', '[0, 0]')
  captured.props!.onOpen({ path: 'Removed sample.md' }, 'here')
  expect(controller.app.workspace.openLinkText).not.toHaveBeenCalled()
  view.onunload()
  expect(host.children).toHaveLength(0)
})

it('loads current card content and resolves gallery links relative to the note, without writing', async () => {
  const file = { path: 'Sample/Place.md', basename: 'Place' }
  let currentFile: typeof file | null = file
  const image = { path: 'Sample/sample.png', stat: { mtime: 1, size: 10 } }
  const cachedRead = vi
    .fn()
    .mockResolvedValue(
      '---\nkind: sample\n---\n# Sample body\n\n::abele-gallery::\n![[sample.png]]'
    )
  const resolve = vi.fn((): typeof image | null => image)
  const controller = {
    config: {
      get: () => undefined,
      getAsPropertyId: () => 'note.coordinates',
      getOrder: () => [],
      getDisplayName: (id: string) => id,
    },
    data: { data: [{ file, getValue: () => ({ toString: () => '12, 20' }) }] },
    app: {
      vault: {
        getFileByPath: (path: string) =>
          path === file.path ? currentFile : path === image.path ? image : null,
        adapter: { read: cachedRead },
        getResourcePath: () => 'app://sample',
        getMarkdownFiles: () => [file],
      },
      metadataCache: { getFirstLinkpathDest: resolve },
    },
  }
  const view = new MapView(controller as unknown as QueryController, document.body.createDiv())
  view.onDataUpdated()
  await nextTick()
  const result = await captured.props!.loadPlace(captured.props!.places[0])
  expect(result).toMatchObject({
    state: 'ready',
    text: '# Sample body',
    photos: [{ url: 'app://sample?1-10', missing: false }],
  })
  expect(resolve).toHaveBeenCalledWith('sample.png', file.path)
  resolve.mockReturnValueOnce(null)
  captured.retainedPath = image.path
  expect(await captured.props!.loadPlace(captured.props!.places[0])).toMatchObject({
    photos: [{ missing: false }],
  })
  cachedRead.mockRejectedValueOnce(Error('sample read error'))
  expect(await captured.props!.loadPlace(captured.props!.places[0])).toEqual({ state: 'error' })
  cachedRead.mockImplementationOnce(async () => {
    currentFile = null
    throw Error('sample removed during read')
  })
  expect(await captured.props!.loadPlace(captured.props!.places[0])).toEqual({ state: 'deleted' })
  view.onunload()
})

it('reads an open card again only for its note, its pictures and what its text embeds', async () => {
  const file = { path: 'Sample/Place.md', basename: 'Place' }
  const image = { path: 'Sample/sample.png', stat: { mtime: 1, size: 10 } }
  const files = [file, image]
  const handlers = new Map<string, (file: { path: string }, oldPath?: string) => void>()
  const controller = {
    config: {
      get: () => undefined,
      getAsPropertyId: () => 'note.coordinates',
      getOrder: () => [],
      getDisplayName: (id: string) => id,
    },
    data: { data: [{ file, getValue: () => ({ toString: () => '12, 20' }) }] },
    app: {
      vault: {
        on: (name: string, handler: (file: { path: string }, oldPath?: string) => void) =>
          handlers.set(name, handler),
        getFileByPath: (path: string) => files.find((f) => f.path === path) ?? null,
        adapter: {
          read: async () =>
            'Body ![[inline.png]]\n\n::abele-gallery::\n![[sample.png]]\n![[later.png]]',
        },
        getResourcePath: () => 'app://sample',
        getMarkdownFiles: () => [file],
      },
      workspace: { on: () => ({}) },
      metadataCache: {
        getFirstLinkpathDest: (link: string) => (link === 'sample.png' ? image : null),
      },
    },
  }
  const view = new MapView(controller as unknown as QueryController, document.body.createDiv())
  view.onload()
  view.onDataUpdated()
  await nextTick()
  const raised = async (name: string, path: string, oldPath?: string) => {
    const before = captured.props!.contentToken
    handlers.get(name)!({ path }, oldPath)
    await nextTick()
    return captured.props!.contentToken > before
  }
  // No card has been opened: nothing on the map reads files.
  expect(await raised('modify', file.path)).toBe(false)
  await captured.props!.loadPlace(captured.props!.places[0])

  expect(await raised('modify', 'Other.md')).toBe(false)
  expect(await raised('rename', 'New.md', 'Other.md')).toBe(false)
  expect(await raised('delete', 'Other.md')).toBe(false)

  expect(await raised('modify', file.path)).toBe(true)
  expect(await raised('modify', image.path)).toBe(true)
  expect(await raised('rename', 'Sample/Moved.md', file.path)).toBe(true)
  expect(await raised('create', 'Elsewhere/later.png')).toBe(true)
  expect(await raised('create', 'Elsewhere/inline.png')).toBe(true)
  view.onunload()
})

it('follows the notes its text embeds, round a loop and past one that cannot be read', async () => {
  const note = (path: string) => ({
    path,
    basename: path.split('/').at(-1)!.replace('.md', ''),
    extension: 'md',
    stat: { mtime: 1, size: 10 },
  })
  const file = note('Sample/Place.md')
  const details = note('Sample/Details.md')
  const deeper = note('Sample/Deeper.md')
  const broken = note('Sample/Broken.md')
  const plan = {
    path: 'Sample/plan.png',
    basename: 'plan',
    extension: 'png',
    stat: { mtime: 1, size: 10 },
  }
  const files = [file, details, deeper, broken, plan]
  const texts: Record<string, string> = {
    [file.path]: 'Body ![[Details]]',
    [details.path]: '![[Broken]] ![[Deeper]]',
    [deeper.path]: '![[Details]] ![[plan.png]] ![[later.png]]',
  }
  const read = vi.fn(async (path: string) => {
    if (!(path in texts)) throw Error('sample read error')
    return texts[path]
  })
  const handlers = new Map<string, (file: { path: string }, oldPath?: string) => void>()
  const controller = {
    config: {
      get: () => undefined,
      getAsPropertyId: () => 'note.coordinates',
      getOrder: () => [],
      getDisplayName: (id: string) => id,
    },
    data: { data: [{ file, getValue: () => ({ toString: () => '12, 20' }) }] },
    app: {
      vault: {
        on: (name: string, handler: (file: { path: string }, oldPath?: string) => void) =>
          handlers.set(name, handler),
        getFileByPath: (path: string) => files.find((f) => f.path === path) ?? null,
        adapter: { read },
        getMarkdownFiles: () => [file],
      },
      workspace: { on: () => ({}) },
      metadataCache: {
        getFirstLinkpathDest: (link: string) =>
          files.find((f) => [`Sample/${link}`, `Sample/${link}.md`].includes(f.path)) ?? null,
      },
    },
  }
  const view = new MapView(controller as unknown as QueryController, document.body.createDiv())
  view.onload()
  view.onDataUpdated()
  await nextTick()
  const load = () => captured.props!.loadPlace(captured.props!.places[0])
  const raised = async (name: string, path: string) => {
    const before = captured.props!.contentToken
    handlers.get(name)!({ path })
    await nextTick()
    return captured.props!.contentToken > before
  }
  const first = await load()
  expect(first).toMatchObject({ state: 'ready', text: 'Body ![[Details]]' })
  expect(read).toHaveBeenCalledTimes(4)
  expect((await load()).embeds).toBe(first.embeds)

  expect(await raised('modify', deeper.path)).toBe(true)
  expect(await raised('modify', broken.path)).toBe(true)
  expect(await raised('modify', plan.path)).toBe(true)
  expect(await raised('create', 'Elsewhere/later.png')).toBe(true)
  expect(await raised('modify', 'Sample/Other.md')).toBe(false)

  plan.stat.mtime = 2
  expect((await load()).embeds).not.toBe(first.embeds)

  // A picture met for the first time while the card is read again already counts.
  texts[deeper.path] = '![[fresh.png]] ![[Slow]]'
  deeper.stat.mtime = 2
  files.push(note('Sample/Slow.md'))
  let finish!: (text: string) => void
  read.mockImplementation((path) =>
    path === 'Sample/Slow.md'
      ? new Promise<string>((resolve) => {
          finish = resolve
        })
      : Promise.resolve(texts[path] ?? '')
  )
  const again = load()
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  expect(await raised('create', 'Sample/fresh.png')).toBe(true)
  finish('')
  await again
  view.onunload()
})

it('shows a card before its embeds are read, and reads each of them again only once changed', async () => {
  const note = (path: string) => ({
    path,
    basename: path.split('/').at(-1)!.replace('.md', ''),
    extension: 'md',
    stat: { mtime: 1, size: 10 },
  })
  const [file, left, right, leaf] = ['Place', 'Left', 'Right', 'Leaf'].map((name) =>
    note(`Sample/${name}.md`)
  )
  const files = [file, left, right, leaf]
  const texts: Record<string, string> = {
    [file.path]: 'Body ![[Left]] ![[Right]]',
    [left.path]: '![[Leaf]]',
    [right.path]: 'Words',
    [leaf.path]: 'Words',
  }
  const waiting = new Map<string, { resolve: (text: string) => void; reject: () => void }>()
  let slow = true
  const read = vi.fn((path: string) =>
    slow && path !== file.path
      ? new Promise<string>((resolve, reject) => waiting.set(path, { resolve, reject }))
      : Promise.resolve(texts[path])
  )
  const handlers = new Map<string, (file: { path: string }) => void>()
  const controller = {
    config: {
      get: () => undefined,
      getAsPropertyId: () => 'note.coordinates',
      getOrder: () => [],
      getDisplayName: (id: string) => id,
    },
    data: { data: [{ file, getValue: () => ({ toString: () => '12, 20' }) }] },
    app: {
      vault: {
        on: (name: string, handler: (file: { path: string }) => void) =>
          handlers.set(name, handler),
        getFileByPath: (path: string) => files.find((f) => f.path === path) ?? null,
        adapter: { read },
        getMarkdownFiles: () => [file],
      },
      workspace: { on: () => ({}) },
      metadataCache: {
        getFirstLinkpathDest: (link: string) =>
          files.find((f) => f.path === `Sample/${link}.md`) ?? null,
      },
    },
  }
  const view = new MapView(controller as unknown as QueryController, document.body.createDiv())
  view.onload()
  view.onDataUpdated()
  await nextTick()
  const onText = vi.fn()
  const load = () => captured.props!.loadPlace(captured.props!.places[0], onText)
  const nested = () => read.mock.calls.map(([path]) => path).filter((path) => path !== file.path)

  const first = load()
  await vi.waitFor(() => expect(waiting.size).toBeGreaterThan(0))
  // The note itself is there, and the notes of one level are read side by side.
  expect(onText).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'ready', text: texts[file.path] })
  )
  expect(nested()).toEqual([left.path, right.path])
  // Another reading meanwhile joins the reads under way.
  const second = load()
  await vi.waitFor(() => expect(onText).toHaveBeenCalledTimes(2))
  expect(nested()).toHaveLength(2)
  // The leaf is not known to belong to the card yet, but was drawn with it.
  handlers.get('modify')!(leaf)
  slow = false
  waiting.get(left.path)!.resolve(texts[left.path])
  waiting.get(right.path)!.reject()
  const answer = await first
  expect(answer).toMatchObject({ state: 'ready', stale: true })
  expect((await second).embeds).toBe(answer.embeds)
  expect(nested()).toEqual([left.path, right.path, leaf.path])

  // A failed read is tried again; what was read is not.
  read.mockClear()
  expect(await load()).toMatchObject({ embeds: answer.embeds, stale: false })
  expect(nested()).toEqual([right.path])
  read.mockClear()
  await load()
  expect(nested()).toEqual([])

  leaf.stat.mtime = 2
  expect((await load()).embeds).not.toBe(answer.embeds)
  expect(nested()).toEqual([leaf.path])
  read.mockClear()
  left.stat.size = 11
  await load()
  expect(nested()).toEqual([left.path])
  view.onunload()
})
