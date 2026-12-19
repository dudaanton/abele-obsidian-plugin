import { afterEach, expect, it } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, provide } from 'vue'
import { TFile } from 'obsidian'
import AiChatMessage from '@/components/AiChatMessage.vue'
import ChatPicture from '@/components/ChatPicture.vue'
import GalleryViewer from '@/components/GalleryViewer.vue'
import { CHAT_IMAGE_GALLERY, resolveChatImages } from '@/composables/useChatImageGallery'
import type { ChatMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

let wrapper: VueWrapper | undefined
afterEach(() => wrapper?.unmount())
const paths = ['sample-first.png', 'sample-second.png', 'sample-third.png']
const messages: ChatMessage[] = [
  { id: 'first', role: 'user', content: '', timestamp: 1, attachments: [paths[0]] },
  { id: 'second', role: 'assistant', content: `![[${paths[1]}]]`, timestamp: 2 },
  {
    id: 'third',
    role: 'tool-call',
    content: '',
    timestamp: 3,
    toolName: 'read_image',
    toolParams: { path: paths[2] },
    toolStatus: 'approved',
    toolResult: 'Sample image read',
  },
]

function render(index: number, pending = false) {
  const app = useVault(paths.map((path) => ({ path, content: 'picture' })))
  ;(app.vault as unknown as { getResourcePath(file: TFile): string }).getResourcePath = (file) =>
    `app://sample/${file.path}`
  wrapper = mount(
    defineComponent({
      setup() {
        provide(CHAT_IMAGE_GALLERY, () => resolveChatImages(messages))
        // Only this message is mounted: older pictures must come from the conversation.
        return () =>
          pending
            ? h(ChatPicture, { path: paths[1], pending: true })
            : h(AiChatMessage, { message: messages[index] })
      },
    }),
    { global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } } }
  )
  return wrapper
}

it.each([0, 1, 2])(
  'opens picture %s with the whole conversation and pages both ways',
  async (index) => {
    const chat = render(index)
    if (index === 1) {
      const embed = document.createElement('span')
      embed.className = 'internal-embed'
      embed.setAttribute('src', paths[1])
      const img = document.createElement('img')
      embed.append(img)
      chat.get('.abele-markdown').element.append(embed)
      img.click()
    } else await chat.get('img').trigger('click')
    await flushPromises()
    const viewer = chat.getComponent(GalleryViewer)
    expect(viewer.props('images').map((image) => image.path)).toEqual(paths)
    expect(viewer.props('startIndex')).toBe(index)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(viewer.get('img').attributes('alt')).toBe(paths[(index + 1) % 3])
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    await flushPromises()
    expect(viewer.get('img').attributes('alt')).toBe(paths[index])
    expect(viewer.get('.abele-gallery-viewer__info').text()).toContain(`${index + 1} / 3`)
  }
)

it('keeps unsent attachments isolated so drawing still replaces only that attachment', async () => {
  const chat = render(1, true)
  await chat.get('img').trigger('click')
  const viewer = chat.getComponent(GalleryViewer)
  expect(viewer.props('images').map((image) => image.path)).toEqual([paths[1]])
  expect(viewer.props('replaceAttachment')).toBe(paths[1])
})

it('omits missing pictures and resolves aliases without duplicating a vault image', () => {
  render(0)
  const resolved = resolveChatImages([
    ...messages,
    {
      id: 'later',
      role: 'assistant',
      timestamp: 4,
      content:
        '![[sample-first.png|100]] ![[sample-missing.png]] ![Sample](https://sample.invalid/image)',
    },
  ])
  expect(resolved.map((image) => image.path)).toEqual([...paths, 'https://sample.invalid/image'])
  expect(resolved.at(-1)?.type).toBe('remote')
})

it('keeps a viewer snapshot stable when more messages arrive', async () => {
  const chat = render(0)
  await chat.get('img').trigger('click')
  const viewer = chat.getComponent(GalleryViewer)
  const newMessage: ChatMessage = {
    id: 'later',
    role: 'assistant',
    timestamp: 4,
    content: '![Sample](https://sample.invalid/new.png)',
  }
  messages.push(newMessage)
  try {
    await flushPromises()
    expect(viewer.props('images').map((image) => image.path)).toEqual(paths)
    viewer.vm.$emit('close')
    await flushPromises()
    await chat.get('img').trigger('click')
    expect(
      chat
        .getComponent(GalleryViewer)
        .props('images')
        .map((image) => image.path)
    ).toEqual([...paths, 'https://sample.invalid/new.png'])
  } finally {
    messages.pop()
  }
})

it('matches a remote picture by its browser-normalized address without appending a duplicate', async () => {
  messages.push({
    id: 'remote',
    role: 'assistant',
    timestamp: 4,
    content: '![Sample](<https://sample.invalid/a b.png>)',
  })
  try {
    const chat = render(3)
    const image = document.createElement('img')
    image.src = 'https://sample.invalid/a b.png'
    chat.get('.abele-markdown').element.append(image)
    image.click()
    await flushPromises()
    const viewer = chat.getComponent(GalleryViewer)
    expect(viewer.props('images')).toHaveLength(4)
    expect(viewer.props('startIndex')).toBe(3)
    expect(viewer.props('images')[3].path).toBe(image.src)
  } finally {
    messages.pop()
  }
})
