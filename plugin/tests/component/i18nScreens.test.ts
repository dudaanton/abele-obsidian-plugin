import { mount } from '@vue/test-utils'
import dayjs from 'dayjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Changelog from '@/components/changelog/Changelog.vue'
import LogsCalendar from '@/components/LogsCalendar.vue'
import DateDivider from '@/components/obsidian/DateDivider.vue'
import PeriodSelector from '@/components/obsidian/PeriodSelector.vue'
import ProtocolWriteModal from '@/components/protocol/ProtocolWriteModal.vue'
import RemoveCopyModal from '@/components/sync/RemoveCopyModal.vue'
import ShareDetail from '@/components/sync/ShareDetail.vue'
import TimelineCard from '@/components/timelineBase/TimelineCard.vue'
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

describe('dates on screens', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2030-12-05T12:00:00') }))
  afterEach(() => vi.useRealTimers())

  const period = () =>
    mount(PeriodSelector, {
      props: { start: dayjs(), end: dayjs() },
      global: {
        stubs: { ObsidianIcon: { props: ['textRight'], template: '<i>{{ textRight }}</i>' } },
      },
    })
  const logs = () =>
    mount(LogsCalendar, {
      props: { logs: [] },
      global: { stubs: { Calendar: true, ObsidianMarkdown: true, LogView: true } },
    })

  it('are written as before in English', () => {
    expect(period().findAll('i')[1].text()).toBe('December 2030')
    expect(logs().text()).toContain('Thu 5 December 2030')
    expect(logs().text()).toContain('Nothing written in December.')
  })

  it('are written in Russian when the interface is Russian', () => {
    initializeLocale('ru')
    expect(period().text()).toContain('декабрь 2030')
    expect(period().text()).not.toMatch(/[A-Za-z]/)
    expect(logs().text()).toContain('5 декабря 2030')
    expect(logs().text()).toContain('За декабрь записей нет.')
    expect(logs().text()).not.toMatch(/[A-Za-z]/)
  })

  it('head each version of the changelog', () => {
    initializeLocale('ru')
    const release = {
      version: '9.1.0',
      date: '2030-03-05',
      features: [],
      fixes: [],
      improvements: [],
    }
    const wrapper = mount(Changelog, {
      props: { releases: [release] as never, model: { range: null } },
      global: { stubs: { Button: button, Icon: true } },
    })
    expect(wrapper.text()).toContain('Все версии')
    expect(wrapper.text()).toContain('1 версия')
    expect(wrapper.text()).toContain('5 мар')
    expect(wrapper.text()).not.toMatch(/[A-Za-z]/)
  })
})

describe('the card beside a bar of the timeline', () => {
  const at = (year: number, fuzzy = false) => ({ at: year, text: String(year), fuzzy })
  const card = (item: Record<string, unknown>, lang: 'en' | 'ru') =>
    mount(TimelineCard, {
      props: {
        item: { title: 'Пример', ending: 'date', cover: null, ...item } as never,
        x: 0,
        y: 0,
        t: 1840,
        selected: null,
        lang,
      },
    }).text()

  it('says how long a life or an event lasted', () => {
    const person = { kind: 'person', start: at(1800), end: at(1878), title: 'Sample' }
    expect(card(person, 'en')).toContain('Lived 78 years')
    expect(card(person, 'en')).toContain('Aged 40 in 1840')
    expect(card({ ...person, start: at(1800, true) }, 'en')).toContain('Lived about 78 years')
    expect(card({ ...person, kind: 'event', end: at(1801) }, 'en')).toContain('Lasted 1 year')
    expect(card({ ...person, kind: 'event', end: at(3300) }, 'en')).toContain('Lasted 1500 years')
    expect(card({ ...person, ending: 'fade', end: null }, 'en')).toContain('End unknown')
  })

  it('says it in Russian too', () => {
    initializeLocale('ru')
    const text = card({ kind: 'person', start: at(1800), end: at(1872, true) }, 'ru')
    expect(text).toContain('Продолжительность жизни: около 72 лет')
    expect(text).toContain('Возраст: 40, год: 1840')
    expect(text).not.toMatch(/[A-Za-z]/)
  })
})

describe('the heading of a day', () => {
  const heading = (offset: number) =>
    mount(DateDivider, {
      props: { date: dayjs().add(offset, 'day').format('YYYY-MM-DD') },
    }).text()
  const day = (offset: number) => dayjs().add(offset, 'day').format('DD.MM.YYYY')

  it('keeps its English words and date', () => {
    expect(heading(0)).toBe(`Today · ${day(0)}`)
    expect(heading(-1)).toBe(`Yesterday · ${day(-1)}`)
    expect(heading(1)).toBe(`Tomorrow · ${day(1)}`)
    expect(heading(-2)).toBe(day(-2))
  })

  it('names the near days in the interface language', () => {
    initializeLocale('ru')
    expect(heading(0)).toBe(`Сегодня · ${day(0)}`)
    expect(heading(-1)).toBe(`Вчера · ${day(-1)}`)
    expect(heading(-2)).toBe(day(-2))
  })
})
