import { expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { shallowRef } from 'vue'
import { Menu } from 'obsidian'
import ChatTreeRows from '@/components/chatTree/ChatTreeRows.vue'
import { CHAT_TREE_SOURCE, type ChatTreeFolder, type ChatTreeSource } from '@/chats/chatTree'

vi.mock('@/stores/GlobalStore', () => ({ GlobalStore: {} }))
vi.mock('@/components/obsidian/dialogs', () => ({ confirmDialog: vi.fn() }))
vi.mock('@/components/chatTree/ChatTreeChatRow.vue', () => ({ default: { template: '<div />' } }))

it('offers Hide in a freshly opened menu before the shown folder row has refreshed', async () => {
  const folder: ChatTreeFolder = {
    kind: 'folder',
    name: 'Sample folder',
    path: 'Sample folder',
    hidden: true,
    children: [],
  }
  const action = vi.fn()
  const source = {
    root: shallowRef([folder]),
    activeId: shallowRef(null),
    open: vi.fn(),
    close: vi.fn(),
    move: vi.fn(),
    newChat: vi.fn(),
    newFolder: vi.fn(),
    renameFolder: vi.fn(),
    deleteFolder: vi.fn(),
    folderAccess: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    isFolderHidden: () => false,
    hideFolder: action,
    showFolder: vi.fn(),
  }
  const shown = vi.spyOn(Menu.prototype, 'showAtMouseEvent')
  const view = mount(ChatTreeRows, {
    props: {
      entries: [folder],
      folder: '',
      query: '',
      withClosed: true,
      folded: new Set<string>(),
    },
    global: { provide: { [CHAT_TREE_SOURCE as symbol]: shallowRef<ChatTreeSource>(source) } },
  })
  try {
    await view.get('[data-path="Sample folder"] > .tree-item-self').trigger('contextmenu')
    const menu = shown.mock.contexts.at(-1) as Menu
    expect(menu.items.map((item) => item.title).filter(Boolean)).toEqual([
      'New chat',
      'New folder',
      'Access…',
      'Rename…',
      'Hide folder',
      'Delete',
    ])
    await menu.items.find((item) => item.title === 'Hide folder')?.handler?.()
    expect(action).toHaveBeenCalledWith(folder.path)
    expect(source.showFolder).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    shown.mockRestore()
  }
})
