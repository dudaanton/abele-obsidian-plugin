import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import GalleryViewer from '@/components/GalleryViewer.vue'
import FileView from '@/components/nodeWork/FileView.vue'
import NodeChatView from '@/components/NodeChatView.vue'
import { ref } from 'vue'
import { NodePathService } from '@/node/NodePathService'
import { NodeService } from '@/node/NodeService'
import { reduceTranscript } from '@/node/NodeTranscriptReducer'
import type { ChatMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  vi.restoreAllMocks()
})
const shell = {
  global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } },
}

it('loads only the selected node picture, pages after a failure, and releases blob URLs', async () => {
  useVault([])
  vi.spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:sample-first')
    .mockReturnValueOnce('blob:sample-third')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const load = [
    vi.fn(async () => new Blob(['sample'])),
    vi.fn(async () => {
      throw Error('Sample file missing')
    }),
    vi.fn(async () => new Blob(['third'])),
  ]
  wrapper = mount(GalleryViewer, {
    ...shell,
    props: {
      images: load.map((read, i) => ({
        url: '',
        path: `sample-${i}.png`,
        alt: `Sample ${i}`,
        type: 'node',
        load: read,
      })),
      startIndex: 0,
      galleryFilePath: '',
    },
  })
  await flushPromises()
  expect(load[0]).toHaveBeenCalledOnce()
  expect(load[1]).not.toHaveBeenCalled()
  expect(wrapper.get('img').attributes('src')).toBe('blob:sample-first')
  expect(wrapper.find('[aria-label="Save it into the vault"]').exists()).toBe(false)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  expect(revoke).toHaveBeenCalledWith('blob:sample-first')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(wrapper.get('img').attributes('src')).toBe('blob:sample-third')
  expect(wrapper.get('.abele-gallery-viewer__info').text()).toBe('3 / 3')
  wrapper.unmount()
  wrapper = undefined
  expect(revoke).toHaveBeenCalledWith('blob:sample-third')
})

it('opens a node file preview with the repository pictures in folder order', async () => {
  useVault([])
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample-preview')
  const image = vi.fn(async () => new Blob(['sample']))
  wrapper = mount(FileView, {
    ...shell,
    props: {
      path: 'media/second.png',
      text: '',
      image: { bytes: new Uint8Array([1]), mime: 'image/png' },
      revision: 'working-sample',
      repository: {
        identity: { provider: 'node' },
        image,
        folder: async () => ({
          entries: ['first.png', 'second.png', 'third.png', 'sample.txt'].map((name) => ({
            name,
            path: `media/${name}`,
            kind: 'file',
          })),
        }),
      } as never,
    },
  })
  await wrapper.get('img').trigger('click')
  await flushPromises()
  const viewer = wrapper.getComponent(GalleryViewer)
  expect(viewer.props('images').map((entry) => entry.path)).toEqual([
    'media/first.png',
    'media/second.png',
    'media/third.png',
  ])
  expect(viewer.props('startIndex')).toBe(1)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(image).toHaveBeenCalledWith('working-sample', 'media/third.png')
})

it('does not retain pixels from a node read completed after closing the viewer', async () => {
  useVault([])
  const create = vi.spyOn(URL, 'createObjectURL')
  let finish!: (blob: Blob) => void
  const load = () =>
    new Promise<Blob>((resolve) => {
      finish = resolve
    })
  wrapper = mount(GalleryViewer, {
    ...shell,
    props: {
      images: [{ url: '', path: 'sample.png', alt: 'Sample', type: 'node', load }],
      startIndex: 0,
      galleryFilePath: '',
    },
  })
  expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true)
  wrapper.unmount()
  wrapper = undefined
  finish(new Blob(['sample']))
  await flushPromises()
  expect(create).not.toHaveBeenCalled()
})

it('opens a node tool image against its complete chat, using the node adapter instead of the vault', async () => {
  const app = useVault([{ path: 'media/third.png', content: 'Unrelated vault file' }])
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample-node-image')
  const target = {
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    projectId: 'sample-project',
    kind: 'workspace' as const,
    id: 'sample-workspace',
  }
  const file = vi.fn(async () => ({ image: { bytes: new Uint8Array([1]), mime: 'image/png' } }))
  vi.spyOn(NodeService, 'getInstance').mockReturnValue({
    nodes: ref([{ id: target.registrationId }]),
  } as never)
  vi.spyOn(NodePathService, 'getInstance').mockReturnValue({
    model: () => ({ copy: () => ({ path: '/sample/project' }), folders: ref([]), port: { file } }),
  } as never)
  const vaultRead = vi.spyOn(app.vault, 'readBinary')
  const messages: ChatMessage[] = [
    { id: 'first', role: 'assistant', timestamp: 1, content: '![First](media/first.png)' },
    { id: 'second', role: 'assistant', timestamp: 2, content: '![[media/second.png]]' },
    {
      id: 'third',
      role: 'tool-call',
      timestamp: 3,
      content: '',
      toolName: 'read',
      toolParams: { path: 'media/third.png' },
      toolStatus: 'approved',
      toolResult: 'Sample image read',
    },
  ]
  const full = { ...reduceTranscript([]), messages }
  const presenter = {
    id: 'sample-chat',
    reference: { ...target, sessionId: 'sample-session' },
    provider: ref('fake'),
    label: ref('Sample chat'),
    projection: ref({ ...full, messages: [messages[2]] }),
    messages: ref([messages[2]]),
    state: ref('idle'),
    queued: ref([]),
    rejected: ref([]),
    error: ref(''),
    draft: ref({ text: '', attachments: [] }),
    connection: { state: ref('connected'), error: ref('') },
    openResource: vi.fn(),
    imageGalleryProjection: vi.fn(async () => full),
  }
  wrapper = mount(NodeChatView, {
    ...shell,
    props: { presenter: presenter as never, currentTarget: target },
  })
  await wrapper.get('.abele-chat-msg__tool-summary').trigger('click')
  await flushPromises()
  const viewer = wrapper.getComponent(GalleryViewer)
  expect(viewer.props('images').map((image) => image.path)).toEqual([
    'media/first.png',
    'media/second.png',
    'media/third.png',
  ])
  expect(viewer.props('startIndex')).toBe(2)
  expect(file).toHaveBeenCalledExactlyOnceWith(target, 'media/third.png')
  expect(presenter.openResource).not.toHaveBeenCalled()
  expect(vaultRead).not.toHaveBeenCalled()
})
