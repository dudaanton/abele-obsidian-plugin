/**
 * What a book tab shows around the page (`BookReader.vue`) and its text and layout settings
 * (`ReaderSettingsForm.vue`). happy-dom lays nothing out: the drawer over a phone's page is the
 * e2e tier's (`tests/e2e/bookPhone.e2e.test.ts`).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { Menu } from 'obsidian'
import BookReader from '@/components/reader/BookReader.vue'
import ReaderSettingsForm from '@/components/reader/ReaderSettingsForm.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_READER_SETTINGS } from '@/reader/settings'
import { emptyBookModel, emptySearch, tocEntries, type BookModel } from '@/reader/model'
import { useVault } from '../helpers/testEnv'
import type { Bookmark } from '@/reader/bookmarks'
import { initZen } from '@/reader/zen'

const readyModel = (over: Partial<BookModel> = {}): BookModel =>
  reactive({
    ...emptyBookModel(),
    status: 'ready',
    title: 'Rich',
    chapter: 'Chapter 2',
    fraction: 0.425,
    toc: tocEntries([
      { label: 'Chapter 1', href: 'c1', subitems: [{ label: 'Part two', href: 'c1#s2' }] },
      { label: 'Chapter 2', href: 'c2' },
    ]),
    currentHref: 'c1#s2',
    ...over,
  }) as BookModel

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().reader = { ...DEFAULT_READER_SETTINGS }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
})

describe('the line under the page', () => {
  it('keeps the existing swipe ownership while zen is on', () => {
    initZen({ loadLocalStorage: () => ({ on: true }), saveLocalStorage: () => {} })
    const view = mount(BookReader, { props: { model: readyModel() } })
    try {
      expect(view.find('.abele-book-reader__footer').attributes('data-ignore-swipe')).toBe('true')
      expect(view.find('input.slider').attributes('data-ignore-swipe')).toBe('true')
    } finally {
      view.unmount()
      initZen(null)
    }
  })

  it('leaves track swipes to the host and reserves only thumb drags', async () => {
    const view = mount(BookReader, { props: { model: readyModel() } })
    const slider = view.find('input.slider')
    const el = slider.element as HTMLInputElement
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 44,
      right: 200,
      bottom: 44,
    } as DOMRect)
    const touch = async (type: string, x: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      const point = { clientX: x, clientY: 22 }
      Object.defineProperty(event, 'changedTouches', { value: [point] })
      Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [point] })
      el.dispatchEvent(event)
      await view.vm.$nextTick()
      return event
    }
    expect(view.find('.abele-book-reader__footer').attributes('data-ignore-swipe')).toBeUndefined()
    expect(slider.attributes('data-ignore-swipe')).toBeUndefined()
    expect((await touch('touchstart', 150)).defaultPrevented).toBe(true)
    expect(slider.attributes('data-ignore-swipe')).toBeUndefined()
    await touch('touchmove', 190)
    await touch('touchend', 190)
    expect(view.emitted('seek')).toBeUndefined()
    await touch('touchstart', 86)
    expect(slider.attributes('data-ignore-swipe')).toBe('true')
    await slider.setValue('650')
    expect(view.emitted('seek')).toEqual([[0.65]])
    await touch('touchend', 130)
    expect(slider.attributes('data-ignore-swipe')).toBeUndefined()
    await touch('touchstart', 150)
    await touch('touchend', 150)
    expect(view.emitted('seek')).toHaveLength(2)
    await touch('touchstart', 20)
    await touch('touchcancel', 20)
    await touch('touchend', 20)
    expect(view.emitted('seek')).toHaveLength(2)
    expect(slider.attributes('data-ignore-swipe')).toBeUndefined()
    view.unmount()
  })

  it('shows and forwards both available history actions', async () => {
    const model = readyModel({ canGoBack: true, canGoForward: true })
    const view = mount(BookReader, { props: { model } })
    const icons = view.findAllComponents({ name: 'Icon' })
    await icons.find((icon) => icon.props('icon') === 'undo-2')!.trigger('click')
    await icons.find((icon) => icon.props('icon') === 'redo-2')!.trigger('click')
    expect(view.emitted('back')).toEqual([[]])
    expect(view.emitted('forward')).toEqual([[]])
    model.canGoBack = false
    model.canGoForward = false
    await flushPromises()
    expect(
      view
        .findAllComponents({ name: 'Icon' })
        .some((icon) => ['undo-2', 'redo-2'].includes(icon.props('icon')))
    ).toBe(false)
  })

  it('names the chapter and says how far into the book', () => {
    const view = mount(BookReader, { props: { model: readyModel() } })
    expect(view.find('.abele-book-reader__chapter').text()).toBe('Chapter 2')
    expect(view.find('.abele-book-reader__percent').text()).toBe('42%')
    expect((view.find('input.slider').element as HTMLInputElement).value).toBe('425')
  })

  it('goes to where the slider is let go, and shows the place while it is dragged', async () => {
    const view = mount(BookReader, { props: { model: readyModel() } })
    const slider = view.find('input.slider')
    ;(slider.element as HTMLInputElement).value = '800'
    await slider.trigger('input')
    expect(view.find('.abele-book-reader__percent').text()).toBe('80%')
    await slider.trigger('change')
    expect(view.emitted('seek')).toEqual([[0.8]])
  })

  it('shows the page of the chapter, and a tap goes round pages left, the place in the book and percent, kept', async () => {
    const config = AbeleConfig.getInstance()
    const progress = { page: 3, pages: 12, location: 120, locations: 830 }
    const view = mount(BookReader, { props: { model: readyModel({ progress }) } })
    const measure = () => view.find('.abele-book-reader__measure')
    expect(measure().text()).toBe('Page 3 of 12')
    await measure().trigger('click')
    expect(measure().text()).toBe('9 pages left in chapter')
    expect(config.reader?.progressShow).toBe('left')
    expect(config.saveSettings).toHaveBeenCalled()
    await measure().trigger('click')
    expect(measure().text()).toBe('Loc 120 of 830')
    await measure().trigger('click')
    expect(measure().text()).toBe('42%')
    await measure().trigger('click')
    expect(measure().text()).toBe('Page 3 of 12')
    // Held, the slider shows where it would go, as a percentage.
    const slider = view.find('input.slider')
    ;(slider.element as HTMLInputElement).value = '800'
    await slider.trigger('input')
    expect(measure().text()).toBe('80%')
  })

  it('opens a book with the way the measure was last shown', () => {
    AbeleConfig.getInstance().reader = { ...DEFAULT_READER_SETTINGS, progressShow: 'location' }
    const progress = { page: 3, pages: 12, location: 120, locations: 830 }
    const view = mount(BookReader, { props: { model: readyModel({ progress }) } })
    expect(view.find('.abele-book-reader__measure').text()).toBe('Loc 120 of 830')
  })

  it('offers the way back only after a link was followed', async () => {
    const model = readyModel()
    const view = mount(BookReader, { props: { model } })
    expect(
      view
        .find('.abele-book-reader__footer .abele-obsidian-icon:not(.abele-book-reader__bookmark)')
        .exists()
    ).toBe(false)
    model.canGoBack = true
    await flushPromises()
    await view
      .find('.abele-book-reader__footer .abele-obsidian-icon:not(.abele-book-reader__bookmark)')
      .trigger('click')
    expect(view.emitted('back')).toHaveLength(1)
  })

  it('shows the message instead while the book opens or fails', () => {
    const view = mount(BookReader, {
      props: { model: readyModel({ status: 'error', message: 'This book could not be opened.' }) },
    })
    expect(view.find('.abele-book-reader__message').text()).toBe('This book could not be opened.')
    expect(view.find('.abele-book-reader__footer').exists()).toBe(false)
  })

  it('hands its stage to the tab once it is there', () => {
    const view = mount(BookReader, { props: { model: readyModel() } })
    const [[el]] = view.emitted('stage') as [[HTMLElement]]
    expect(el.classList.contains('abele-book-reader__stage')).toBe(true)
  })
})

describe('the contents panel', () => {
  it('opens the way to the chapter on screen and marks it', async () => {
    const view = mount(BookReader, { props: { model: readyModel({ panel: true }) } })
    await flushPromises()
    const rows = view.findAll('.abele-book-contents .tree-item-self')
    expect(rows.map((r) => r.text())).toEqual(['Chapter 1', 'Part two', 'Chapter 2'])
    expect(view.find('.tree-item-self.is-active').text()).toBe('Part two')
  })

  it('goes to a chapter picked in it, and closes from its own button', async () => {
    const view = mount(BookReader, { props: { model: readyModel({ panel: true }) } })
    await flushPromises()
    const chapter2 = view.findAll('.tree-item-self').find((r) => r.text() === 'Chapter 2')!
    await chapter2.trigger('click')
    expect(view.emitted('go')?.[0]?.[0]).toBe('c2')
    await view.find('.abele-book-reader__panel-head > .abele-obsidian-icon').trigger('click')
    expect(view.emitted('panel')).toEqual([[false]])
  })

  it('says so when the book has no contents', async () => {
    const view = mount(BookReader, { props: { model: readyModel({ panel: true, toc: [] }) } })
    await flushPromises()
    expect(view.find('.abele-book-contents').text()).toContain('no table of contents')
  })
})

describe('the text and layout settings', () => {
  it('keeps a flow edit when another open form saves before publication', async () => {
    const first = mount(ReaderSettingsForm, { props: { kind: 'epub' } })
    const second = mount(ReaderSettingsForm, { props: { kind: 'epub' } })
    try {
      await first.findAll('select')[0].setValue('scrolled')
      await second.findAll('select')[2].setValue('150')
      expect(AbeleConfig.getInstance().reader).toMatchObject({ flow: 'scrolled', fontSize: 150 })
    } finally {
      first.unmount()
      second.unmount()
    }
  })

  it('save each choice at once, within range', async () => {
    const form = mount(ReaderSettingsForm, { props: { kind: 'epub' } })
    const selects = form.findAll('select')
    // Six for the text, two for reading aloud.
    expect(selects).toHaveLength(8)
    await selects[2].setValue('150')
    const config = AbeleConfig.getInstance()
    expect(config.reader.fontSize).toBe(150)
    expect(config.saveSettings).toHaveBeenCalled()
    await selects[0].setValue('scrolled')
    expect(config.reader.flow).toBe('scrolled')
  })

  it('switch theme colours and two columns', async () => {
    const form = mount(ReaderSettingsForm, { props: { kind: 'epub' } })
    const toggles = form.findAll('.checkbox-container')
    await toggles[0].trigger('click')
    await toggles[1].trigger('click')
    expect(AbeleConfig.getInstance().reader.columns).toBe(1)
    expect(AbeleConfig.getInstance().reader.themeColors).toBe(false)
  })
})

describe('the file the places of books are kept in', () => {
  const row = (form: ReturnType<typeof mount>) =>
    form
      .findAll('.setting-item')
      .find((r) => r.find('.setting-item-name').text() === 'Reading places file')

  it('is set in Settings only, not from a book’s tab, and saved a moment after typing stops', async () => {
    vi.useFakeTimers()
    try {
      expect(row(mount(ReaderSettingsForm, { props: { kind: 'epub' } }))).toBeUndefined()
      const form = mount(ReaderSettingsForm, { props: { kind: 'all' } })
      const field = row(form)!.find('input')
      expect((field.element as HTMLInputElement).value).toBe('abele-book-places.json')
      // It says what Obsidian Sync needs to carry it.
      expect(row(form)!.find('.setting-item-description').text()).toMatch(/Sync all other types/)
      const config = AbeleConfig.getInstance()
      await field.setValue('Books/places.json')
      expect(config.reader.placesPath).toBe('abele-book-places.json')
      await vi.advanceTimersByTimeAsync(600)
      expect(config.reader.placesPath).toBe('Books/places.json')
      expect(config.saveSettings).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the PDF settings', () => {
  const names = (form: ReturnType<typeof mount>) =>
    form.findAll('.setting-item-name').map((n) => n.text())

  it("show only a PDF's own in a PDF's tab, and the switch to open PDFs here in Settings", () => {
    const pdf = names(mount(ReaderSettingsForm, { props: { kind: 'pdf' } }))
    expect(pdf).toEqual([
      'Layout',
      'Page size',
      'Dark pages in a dark theme',
      'Pen thickness',
      'E-ink mode',
      'Show the keys the reader hears',
      'Voice',
      'Speed',
    ])
    // Two pages side by side is a choice of the page-at-a-time layout only.
    AbeleConfig.getInstance().reader = { ...DEFAULT_READER_SETTINGS, pdfLayout: 'paginated' }
    expect(names(mount(ReaderSettingsForm, { props: { kind: 'pdf' } }))).toEqual([
      'Layout',
      'Page size',
      'Two pages side by side',
      'Dark pages in a dark theme',
      'Pen thickness',
      'E-ink mode',
      'Show the keys the reader hears',
      'Voice',
      'Speed',
    ])
    const all = names(mount(ReaderSettingsForm, { props: { kind: 'all' } }))
    expect(all).toContain('Open PDF files in the Abele reader')
    expect(all).toContain('Font')
    // The drawings' pen beside the PDF's, in Settings only: a PDF's tab has nothing of drawings.
    expect(all.indexOf('Pen thickness on drawings')).toBe(all.indexOf('Pen thickness') + 1)
    expect(names(mount(ReaderSettingsForm, { props: { kind: 'epub' } }))).not.toContain('Page size')
  })

  it('save the page size and the switches', async () => {
    AbeleConfig.getInstance().reader = { ...DEFAULT_READER_SETTINGS, pdfLayout: 'paginated' }
    const form = mount(ReaderSettingsForm, { props: { kind: 'all' } })
    const config = AbeleConfig.getInstance()
    const rowOf = (name: string) =>
      form.findAll('.setting-item').find((r) => r.find('.setting-item-name').text() === name)!
    await rowOf('Page size').find('select').setValue('fit-width')
    expect(config.reader.pdfZoom).toBe('fit-width')
    const rows = form.findAll('.setting-item')
    const toggle = (name: string) =>
      rows.find((r) => r.find('.setting-item-name').text() === name)!.find('.checkbox-container')
    await toggle('Open PDF files in the Abele reader').trigger('click')
    await toggle('Two pages side by side').trigger('click')
    await toggle('Dark pages in a dark theme').trigger('click')
    expect(config.reader).toMatchObject({
      pdfInReader: false,
      pdfTwoPages: true,
      pdfDarkPages: false,
    })
  })
})

describe('the panel', () => {
  it('switches between the contents, the search, the highlights and the bookmarks', async () => {
    const model = readyModel({ panel: true })
    const view = mount(BookReader, { props: { model } })
    await flushPromises()
    const tabs = view.findAll('.abele-book-reader__panel-tabs .abele-book-reader__panel-tab')
    expect(tabs.map((t) => t.attributes('aria-label'))).toEqual([
      'Contents',
      'Search',
      'Highlights',
      'Bookmarks',
    ])
    expect(tabs.map((t) => t.attributes('role'))).toEqual(['tab', 'tab', 'tab', 'tab'])
    // The open one is pressed.
    expect(tabs.map((t) => t.attributes('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ])
    expect(tabs[0].classes()).toContain('abele-obsidian-icon_active')
    await tabs[1].trigger('click')
    expect(view.emitted('panel-tab')).toEqual([['search']])
  })
})

describe('the search', () => {
  const searching = (over: Partial<BookModel['search']>) =>
    readyModel({ panel: true, panelTab: 'search', search: { ...emptySearch(), ...over } })

  it('says how far it has got and lists what it found under each chapter', async () => {
    const view = mount(BookReader, {
      props: {
        model: searching({
          query: 'fox',
          running: true,
          progress: 0.5,
          count: 2,
          groups: [
            {
              label: 'Chapter 1',
              hits: [
                { cfi: 'a', excerpt: { pre: 'the quick brown ', match: 'fox', post: ' jumps' } },
                { cfi: 'b', excerpt: { pre: 'a ', match: 'Fox', post: '' } },
              ],
            },
          ],
        }),
      },
    })
    await flushPromises()
    expect(view.find('.abele-book-search__status').text()).toBe('2 results so far · 50%')
    expect(view.find('.abele-book-search__label').text()).toBe('Chapter 1')
    const hits = view.findAll('.abele-book-search__hit')
    expect(hits[0].find('mark').text()).toBe('fox')
    await hits[1].trigger('click')
    expect(view.emitted('search-hit')?.[0]?.[0]).toMatchObject({ cfi: 'b' })
  })

  it('draws the first of many results, the rest as the list is scrolled to them', async () => {
    const groups = Array.from({ length: 300 }, (_, p) => ({
      label: `Page ${p + 1}`,
      hits: [0, 1, 2].map((n) => ({
        cfi: `${p}-${n}`,
        excerpt: { pre: '', match: 'fox', post: ` ${p}-${n}` },
      })),
    }))
    const model = searching({ query: 'fox', count: 900, groups })
    const view = mount(BookReader, { props: { model } })
    await flushPromises()
    const rows = () => view.findAll('.abele-book-search__hit')
    const first = rows().length
    expect(first).toBeGreaterThan(50)
    expect(first).toBeLessThan(300)
    const list = view.find('.abele-book-search__list')
    let last = 0
    while (rows().length > last) {
      last = rows().length
      await list.trigger('scroll')
    }
    expect(last).toBe(900)
    expect(rows()[899].text()).toBe('fox 299-2')
    await rows()[899].trigger('click')
    expect(view.emitted('search-hit')?.[0]?.[0]).toMatchObject({ cfi: '299-2' })
    // Another search starts from its top again.
    await view.setProps({ model: searching({ query: 'fo', count: 900, groups: [...groups] }) })
    expect(rows()).toHaveLength(first)
  })

  it('says when nothing was found, and asks for two letters first', async () => {
    const done = mount(BookReader, { props: { model: searching({ query: 'zzz' }) } })
    await flushPromises()
    expect(done.find('.abele-book-search__status').text()).toBe('Nothing found.')
    const short = mount(BookReader, { props: { model: searching({ query: 'z' }) } })
    await flushPromises()
    expect(short.find('.abele-book-search__status').text()).toBe('Type at least two letters.')
  })

  it('searches a moment after typing stops', async () => {
    vi.useFakeTimers()
    try {
      const view = mount(BookReader, { props: { model: searching({}) } })
      await flushPromises()
      const input = view.find('.abele-book-search__field input')
      await input.setValue('fo')
      await input.setValue('fox')
      expect(view.emitted('search')).toBeUndefined()
      vi.advanceTimersByTime(450)
      expect(view.emitted('search')).toEqual([['fox']])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('highlights', () => {
  const h = {
    cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
    color: 'green' as const,
    text: 'Fear is the mind-killer.',
    comment: 'A good line',
    label: 'Chapter 3',
  }

  it('are listed with their colour, words, comment and chapter, and go to their place', async () => {
    const view = mount(BookReader, {
      props: { model: readyModel({ panel: true, panelTab: 'highlights', highlights: [h] }) },
    })
    await flushPromises()
    const item = view.find('.abele-book-highlights__item')
    expect(item.classes()).toContain('abele-book-highlights__item_green')
    expect(item.text()).toContain('Fear is the mind-killer.')
    expect(item.text()).toContain('A good line')
    await item.trigger('click')
    expect(view.emitted('go-highlight')?.[0]?.[0]).toEqual(h)
  })

  it('say how to make one when there are none', async () => {
    const view = mount(BookReader, {
      props: { model: readyModel({ panel: true, panelTab: 'highlights' }) },
    })
    await flushPromises()
    expect(view.text()).toContain('No highlights yet')
  })

  it('are made from a selection by a colour, and the selection offers a link and a quote', async () => {
    const selection = { cfi: 'c', text: 'Words', label: 'Chapter 1' }
    const view = mount(BookReader, { props: { model: readyModel({ selection }) } })
    const bar = view.find('.abele-book-selection')
    const icons = bar.findAll('.abele-obsidian-icon')
    await icons[2].trigger('click') // the third colour, blue
    expect(view.emitted('highlight')).toEqual([['blue']])
    const show = vi.spyOn(Menu.prototype, 'showAtMouseEvent')
    await bar.find('.abele-book-selection__more').trigger('click')
    const menu = show.mock.contexts[0] as unknown as {
      items: { title: string; handler: () => void }[]
    }
    const action = (label: string) => menu.items.find((item) => item.title === label)!.handler()
    action('Copy a link to this place')
    expect(view.emitted('copy-link')).toEqual([[selection]])
    action('Quote into the last note')
    expect(view.emitted('quote')).toEqual([[{ cfi: 'c', label: 'Chapter 1', text: 'Words' }]])
    action('Read aloud from here')
    expect(view.emitted('read-aloud')).toHaveLength(1)
    show.mockRestore()
  })

  it('once tapped, can be recoloured, commented, underlined everywhere, removed and closed', async () => {
    const view = mount(BookReader, { props: { model: readyModel({ active: h }) } })
    const bar = view.find('.abele-book-selection')
    await bar.findAll('.abele-book-selection__colors .abele-obsidian-icon')[0].trigger('click')
    expect(view.emitted('recolor')).toEqual([[h, 'yellow']])
    const actions = bar.findAll('.abele-book-selection__actions .abele-obsidian-icon')
    expect(actions).toHaveLength(3)
    await actions[0].trigger('click')
    expect(view.emitted('edit-comment')).toEqual([[h]])
    const show = vi.spyOn(Menu.prototype, 'showAtMouseEvent')
    await actions[1].trigger('click')
    const menu = show.mock.contexts[0] as unknown as {
      items: { title: string; handler: () => void }[]
    }
    menu.items.find((item) => item.title === 'Underline this word in the book')!.handler()
    expect(view.emitted('edit-forms')).toEqual([[h]])
    menu.items.find((item) => item.title === 'Remove the highlight')!.handler()
    expect(view.emitted('delete-highlight')).toEqual([[h]])
    await actions[2].trigger('click')
    expect(view.emitted('close-active')).toHaveLength(1)
    show.mockRestore()
  })

  it('opens the dialog of forms with the highlighted word, and saves what is written', async () => {
    const model = readyModel({ wording: { ...h, text: ' Words, ' } })
    const view = mount(BookReader, { props: { model }, attachTo: document.body })
    await flushPromises()
    const field = document.querySelector<HTMLTextAreaElement>('.abele-book-forms textarea')!
    expect(field.value).toBe('Words')
    field.value = 'word, words; Words'
    field.dispatchEvent(new Event('input'))
    await flushPromises()
    document.querySelector<HTMLElement>('.modal .mod-cta')!.click()
    expect(view.emitted('save-forms')).toEqual([[model.wording, ['word', 'words']]])
    view.unmount()
  })
})

describe('a search with results', () => {
  it('shows a bar under the page to go back and on, see the list, or close it', async () => {
    const model = readyModel()
    const view = mount(BookReader, { props: { model } })
    expect(view.find('.abele-book-search-bar').exists()).toBe(false)
    model.search = {
      ...model.search,
      query: 'māja, mājas',
      words: ['māja', 'mājas'],
      count: 12,
      current: 2,
    }
    await flushPromises()
    const bar = view.find('.abele-book-search-bar')
    expect(bar.text()).toContain('māja, mājas · 3 of 12')
    const icons = bar.findAll('.abele-obsidian-icon')
    expect(icons.map((i) => i.attributes('aria-label'))).toEqual([
      'The result before',
      'The next result',
      'Every result',
      'Close the search',
    ])
    await icons[0].trigger('click')
    await icons[1].trigger('click')
    expect(view.emitted('search-step')).toEqual([[-1], [1]])
    await icons[2].trigger('click')
    expect(view.emitted('panel-tab')).toEqual([['search']])
    expect(view.emitted('panel')).toEqual([[true]])
    await icons[3].trigger('click')
    expect(view.emitted('search-close')).toHaveLength(1)
  })
})

describe('reading aloud', () => {
  it('shows its bar while reading, and each control says what it does', async () => {
    const model = readyModel()
    const view = mount(BookReader, { props: { model } })
    expect(view.find('.abele-book-speech').exists()).toBe(false)
    model.speech = 'playing'
    await flushPromises()
    const icons = view.findAll('.abele-book-speech .abele-obsidian-icon')
    expect(icons.map((i) => i.attributes('aria-label'))).toEqual([
      'Read the last sentence again',
      'Pause',
      'Skip to the next sentence',
      'Voice and speed',
      'Stop reading aloud',
    ])
    for (const icon of icons) await icon.trigger('click')
    expect(view.emitted('speech')).toEqual([['prev'], ['toggle'], ['next'], ['settings'], ['stop']])
    model.speech = 'paused'
    await flushPromises()
    expect(view.find('.abele-book-speech__label').text()).toBe('Paused')
  })

  it('saves the voice and the speed', async () => {
    const form = mount(ReaderSettingsForm, { props: { kind: 'epub' } })
    const row = (name: string) =>
      form.findAll('.setting-item').find((r) => r.find('.setting-item-name').text() === name)!
    await row('Speed').find('select').setValue('1.5')
    expect(AbeleConfig.getInstance().reader.ttsRate).toBe(1.5)
  })
})

describe('the bar for selected words while they are being selected', () => {
  it('is hidden while a finger or the mouse is still at it, and comes back once they are made', async () => {
    const model = readyModel({ selection: { cfi: 'x', text: 'Words', label: '' }, selecting: true })
    const view = mount(BookReader, { props: { model } })
    expect(view.find('.abele-book-selection').exists()).toBe(false)
    model.selecting = false
    await view.vm.$nextTick()
    expect(view.find('.abele-book-selection').exists()).toBe(true)
  })

  it('offers no buttons beside the page to carry the selection over: the page’s edges do that', () => {
    const view = mount(BookReader, {
      props: { model: readyModel({ selection: { cfi: 'x', text: 'Words', label: '' } }) },
    })
    expect(view.find('.abele-book-reader__extend').exists()).toBe(false)
  })
})

describe('the row under the page', () => {
  const slot = (view: ReturnType<typeof mount>) => view.find('.abele-book-reader__foot')

  it('holds the line with the slider, and the bar for words in its place while they are selected', async () => {
    const model = readyModel()
    const view = mount(BookReader, { props: { model } })
    expect(slot(view).find('.abele-book-reader__footer').exists()).toBe(true)
    model.selection = { cfi: 'x', text: 'Words', label: '' }
    await view.vm.$nextTick()
    expect(slot(view).find('.abele-book-selection').exists()).toBe(true)
    expect(view.find('.abele-book-reader__footer').exists()).toBe(false)
    // Nothing stands over the page any more: the bar is in the row, not over the text.
    expect(view.find('.abele-book-reader__page .abele-book-selection').exists()).toBe(false)
    // Still being selected: the line with the slider stays, the bar comes once they are made.
    model.selecting = true
    await view.vm.$nextTick()
    expect(slot(view).find('.abele-book-reader__footer').exists()).toBe(true)
    model.selecting = false
    model.selection = null
    model.active = { cfi: 'y', color: 'yellow', text: 't', comment: '', label: '' }
    await view.vm.$nextTick()
    expect(slot(view).find('.abele-book-selection').exists()).toBe(true)
    model.active = null
    await view.vm.$nextTick()
    expect(slot(view).find('.abele-book-reader__footer').exists()).toBe(true)
  })

  it('holds the bar for reading aloud while it reads, and the bar for words over it while there are some', async () => {
    const model = readyModel({ speech: 'playing' })
    const view = mount(BookReader, { props: { model } })
    expect(slot(view).find('.abele-book-speech').exists()).toBe(true)
    expect(view.find('.abele-book-reader__footer').exists()).toBe(false)
    model.selection = { cfi: 'x', text: 'Words', label: '' }
    await view.vm.$nextTick()
    expect(slot(view).find('.abele-book-selection').exists()).toBe(true)
    expect(view.find('.abele-book-speech').exists()).toBe(false)
    model.selection = null
    model.speech = 'idle'
    await view.vm.$nextTick()
    expect(slot(view).find('.abele-book-reader__footer').exists()).toBe(true)
  })
})

describe('bookmarks', () => {
  const bm = (id: string, over: Partial<Bookmark> = {}): Bookmark => ({
    id,
    cfi: `epubcfi(/6/${id.length * 2}!/4/2/1:0)`,
    fraction: 0.2,
    label: 'Chapter 1',
    text: 'It was a bright cold day in April',
    created: Date.UTC(2026, 8, 20),
    at: Date.UTC(2026, 8, 20),
    ...over,
  })

  it('the bookmark under the page is filled when the page has one, and a tap marks or unmarks it', async () => {
    const model = readyModel()
    const view = mount(BookReader, { props: { model } })
    const button = () => view.find('.abele-book-reader__bookmark')
    expect(button().classes()).not.toContain('abele-obsidian-icon_active')
    await button().trigger('click')
    expect(view.emitted('bookmark')).toHaveLength(1)
    model.bookmarksHere = ['a']
    await view.vm.$nextTick()
    expect(button().classes()).toContain('abele-obsidian-icon_active')
    expect(button().attributes('aria-pressed')).toBe('true')
  })

  it('has a tab of its own beside the contents, which says how to make one while there are none', async () => {
    const model = readyModel({ panel: true })
    const view = mount(BookReader, { props: { model } })
    const tabs = view.findAll('.abele-book-reader__panel-head .abele-book-reader__panel-tab')
    expect(tabs.map((t) => t.attributes('aria-label'))).toContain('Bookmarks')
    await tabs.find((t) => t.attributes('aria-label') === 'Bookmarks')!.trigger('click')
    expect(view.emitted('panel-tab')).toEqual([['bookmarks']])
    model.panelTab = 'bookmarks'
    await view.vm.$nextTick()
    expect(view.find('.abele-book-bookmarks').text()).toMatch(/No bookmarks yet/)
  })

  it('lists each with its chapter, its first words and its day, marks the ones on the page, goes there and removes', async () => {
    const model = readyModel({
      panel: true,
      panelTab: 'bookmarks',
      bookmarks: [bm('a'), bm('bb', { label: 'Chapter 2', text: '' })],
      bookmarksHere: ['bb'],
    })
    const view = mount(BookReader, { props: { model } })
    const rows = view.findAll('.abele-book-bookmarks__item')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.abele-book-bookmarks__label').text()).toBe('Chapter 1')
    expect(rows[0].find('.abele-book-bookmarks__text').text()).toBe(
      'It was a bright cold day in April'
    )
    // The short date of the other lists, on the head line: day and month, the year when not this one.
    expect(rows[0].find('.abele-entry-row__codes .abele-book-bookmarks__date').text()).toMatch(
      /^20\.09(\.2026)?$/
    )
    expect(rows[1].find('.abele-book-bookmarks__text').exists()).toBe(false)
    expect(rows.map((r) => r.classes().includes('is-active'))).toEqual([false, true])
    await rows[0].trigger('click')
    expect(view.emitted('go-bookmark')?.[0]?.[0]).toMatchObject({ id: 'a' })
    await rows[1].find('.abele-book-bookmarks__remove').trigger('click')
    expect(view.emitted('remove-bookmark')?.[0]?.[0]).toMatchObject({ id: 'bb' })
    // Removing is not going there.
    expect(view.emitted('go-bookmark')).toHaveLength(1)
  })
})
