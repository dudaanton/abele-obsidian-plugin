import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RemoveCopyModal from '@/components/sync/RemoveCopyModal.vue'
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
