import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ProtocolWriteModal from '@/components/protocol/ProtocolWriteModal.vue'
import RemoveCopyModal from '@/components/sync/RemoveCopyModal.vue'
import ShareDetail from '@/components/sync/ShareDetail.vue'
import { itemLine, setLine, setTitle } from '@/sync/shareSets'
import { initializeLocale } from '../helpers/i18n'

const modal = {
  props: ['title'],
  template: '<div><h1>{{ title }}</h1><slot /><footer><slot name="footer" /></footer></div>',
}
const button = {
  props: ['text', 'tooltip'],
  template: '<button :title="tooltip">{{ text }}</button>',
}
const open = (item: Record<string, unknown>) =>
  mount(RemoveCopyModal, {
    props: { item: item as never, remove: vi.fn() },
    global: { stubs: { Modal: modal, Button: button } },
  })

afterEach(() => initializeLocale('en'))

describe('removing the local copy of a shared item', () => {
  const item = { id: 'x', kind: 'folder', path: 'Папка', files: 1234, edited: 1, kept: 2 }

  it('says in English what it said before', () => {
    const text = open({ ...item, path: 'Sample' }).text()
    expect(text).toContain('Remove your copy of Sample?')
    expect(text).toContain('1,234')
    expect(text).toContain('1, it stays')
    expect(text).toContain('2, they stay')
    expect(text).toContain('Remove 1,231 files')
  })

  it('has no English left in Russian, and counts files in Russian', () => {
    initializeLocale('ru')
    const wrapper = open(item)
    expect(wrapper.text()).not.toMatch(/[A-Za-z]/)
    for (const each of wrapper.findAll('button'))
      expect(each.attributes('title')).not.toMatch(/[A-Za-z]/)
    expect(wrapper.text().replace(/\s/g, ' ')).toContain('Удалить 1 231 файл')
  })
})

describe('a link that writes into a note', () => {
  const ask = (write: Record<string, unknown>) =>
    mount(ProtocolWriteModal, {
      props: { write: { path: 'пример', content: 'текст', current: null, ...write } as never },
      global: { stubs: { ObsidianModal: modal, Button: button } },
    })

  it('asks in one English sentence for each kind of writing', () => {
    const sentence = (write: Record<string, unknown>) => ask(write).find('p').text()
    expect(sentence({ creates: true, mode: 'append' })).toBe('A link asks to create this note:')
    expect(sentence({ creates: false, mode: 'replace' })).toBe('A link asks to replace this note:')
    expect(sentence({ creates: false, mode: 'append' })).toBe(
      'A link asks to add text to this note:'
    )
  })

  it('warns in Russian that the note is replaced', () => {
    initializeLocale('ru')
    const text = ask({ creates: false, mode: 'replace', current: 'было' }).text()
    expect(text).toContain('Ссылка просит заменить эту заметку:')
    expect(text).toContain('Заменить заметку')
    expect(text).not.toMatch(/[A-Za-z]/)
  })
})

describe('what a sync token opens', () => {
  const items = [
    { kind: 'folder', id: 'a', path: 'Сад' },
    { kind: 'file', id: 'b', path: 'Сад/Сливы.md' },
  ] as never[]

  it('has no English left in the window of one token in Russian', () => {
    initializeLocale('ru')
    const noop = async () => {}
    const wrapper = mount(ShareDetail, {
      props: {
        share: {
          id: 's',
          label: 'Коллега',
          items,
          readOnly: false,
          createdAt: '2030-03-05T12:00:00Z',
          revokedAt: null,
        },
        choices: [],
        add: noop,
        remove: noop,
        revoke: noop,
      },
      global: { stubs: { Modal: modal, Button: button, SharePicker: true, Icon: true } },
    })
    expect(wrapper.text()).toContain('выдан 5 мар')
    expect(wrapper.text()).not.toMatch(/[A-Za-z]/)
  })

  it('names items and their state in the interface language, the English as before', () => {
    const receiving = { kind: 'syncing', completed: 1200, total: 3400 } as const
    const bad = [
      { state: { kind: 'error', reason: 'x' } },
      { state: { kind: 'synced' } },
    ] as never[]
    expect(setTitle(items)).toBe('Folder Сад + 1')
    expect(itemLine(receiving)).toBe('Receiving 1 200 of 3 400')
    expect(setLine(bad, '')).toBe('1 of 2 needs attention')
    initializeLocale('ru')
    expect(setTitle(items)).toBe('Папка Сад + 1')
    expect(itemLine(receiving).replace(/\s/g, ' ')).toBe('Получено 1 200 из 3 400')
    expect(setLine(bad, '')).toBe('1 из 2 требует внимания')
  })
})
