import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { Notice } from 'obsidian'
import WordPage from '@/word/WordPage.vue'
import type { WordPageModel } from '@/word/pageModel'
import { PRINT_MODE } from '@/markdown/printMode'

const model = (): WordPageModel => ({
  styles: [{ id: 'Heading1', name: 'Heading 1' }],
  blocks: [
    {
      kind: 'paragraph',
      number: 1,
      runs: [{ text: 'Sample', marks: ['bold'] }, { text: ' text here' }],
    },
    { kind: 'paragraph', number: 2, runs: [{ text: 'Kept as written' }], locked: true },
  ],
})

const open = async () => {
  const page = mount(WordPage, { props: { model: model() }, attachTo: document.body })
  await page.find('[data-paragraph="1"] .abele-word-line__text').trigger('click')
  await nextTick()
  await nextTick()
  return page
}

const edits = (page: ReturnType<typeof mount>) =>
  (page.emitted('edit') ?? []).map(([edit]) => edit as Record<string, unknown>)

describe('the Word page', () => {
  it('prints all paragraphs without the editor chrome', () => {
    const blocks = Array.from({ length: 205 }, (_, i) => ({
      kind: 'paragraph' as const,
      number: i + 1,
      runs: [{ text: `Sample paragraph ${i + 1}` }],
    }))
    const page = mount(WordPage, {
      props: { model: { styles: [], blocks, readOnly: 'Sample document' } },
      global: { provide: { [PRINT_MODE as symbol]: true } },
    })
    try {
      expect(page.findAll('[data-paragraph]')).toHaveLength(205)
      expect(page.find('.abele-word-page__status').exists()).toBe(false)
    } finally {
      page.unmount()
    }
  })
  it('saves typing in an empty paragraph as an insertion', async () => {
    const page = mount(WordPage, {
      props: { model: { styles: [], blocks: [{ kind: 'paragraph', number: 1, runs: [] }] } },
    })
    await page.find('.abele-word-line__text').trigger('click')
    await page.find('textarea').setValue('Sample new text')
    await page.find('textarea').trigger('keydown', { key: 'Escape' })
    expect(edits(page)).toEqual([
      { operation: 'insert', paragraph: 1, offset: 0, text: 'Sample new text' },
    ])
    page.unmount()
  })

  it('keeps a failed text save in its field for correction or retry', async () => {
    const page = await open()
    await page.find('textarea').setValue('Sample draft here')
    await page.find('textarea').trigger('keydown', { key: 'Escape' })
    await page.setProps({ save: { state: 'failed', reason: 'Sample write failure' } })
    await nextTick()
    expect(page.find<HTMLTextAreaElement>('textarea').element.value).toBe('Sample draft here')
    expect(page.text()).toContain('Not saved: Sample write failure')
    page.unmount()
  })

  it('retains both drafts when moving between paragraphs before a save fails', async () => {
    const page = mount(WordPage, {
      props: {
        model: {
          styles: [],
          blocks: [
            { kind: 'paragraph', number: 1, runs: [{ text: 'Sample one' }] },
            { kind: 'paragraph', number: 2, runs: [{ text: 'Sample two' }] },
          ],
        },
      },
    })
    await page.find('[data-paragraph="1"] .abele-word-line__text').trigger('click')
    await page.find('textarea').setValue('Sample first draft')
    await page.find('[data-paragraph="2"] .abele-word-line__text').trigger('click')
    await page.find('textarea').setValue('Sample second draft')
    await page.find('textarea').trigger('keydown', { key: 'Escape' })
    await page.setProps({ save: { state: 'failed', reason: 'Sample failure' } })
    expect(page.find<HTMLTextAreaElement>('[data-paragraph="1"] textarea').element.value).toBe(
      'Sample first draft'
    )
    await page.find('[data-paragraph="2"] .abele-word-line__text').trigger('click')
    expect(page.find<HTMLTextAreaElement>('[data-paragraph="2"] textarea').element.value).toBe(
      'Sample second draft'
    )
    page.unmount()
  })
  it('keeps an unsaved draft on its own paragraph when others are added or taken out', async () => {
    const blocks = (...texts: string[]) => ({
      styles: [],
      blocks: texts.map((text, i) => ({
        kind: 'paragraph' as const,
        number: i + 1,
        runs: [{ text }],
      })),
    })
    const page = mount(WordPage, { props: { model: blocks('One', 'Two', 'Three') } })
    const field = () => page.find<HTMLTextAreaElement>('textarea').element.value
    const press = (number: number) =>
      page.find(`[data-paragraph="${number}"] .abele-word-line__text`).trigger('click')
    await press(2)
    await page.find('textarea').setValue('Two, unsaved')
    await press(1)
    await page.setProps({ save: { state: 'failed', reason: 'Sample failure' } })
    expect(field()).toBe('Two, unsaved')
    await page.find('textarea').trigger('keydown', { key: 'Escape' })

    // The first paragraph goes: the second is now the first, and the third the second.
    await page.setProps({ model: blocks('Two', 'Three'), save: { state: 'saved' } })
    await press(2)
    expect(field()).toBe('Three')
    await press(1)
    expect(field()).toBe('Two, unsaved')

    // Taken out itself, it takes its draft along.
    await page.find('[aria-label="Delete this paragraph"]').trigger('click')
    await page.setProps({ model: blocks('Three'), save: { state: 'saved' } })
    await press(1)
    expect(field()).toBe('Three')
    page.unmount()
  })
  it('turns the pressed paragraph into a field holding its text', async () => {
    const page = await open()
    const field = page.find<HTMLTextAreaElement>('[data-paragraph="1"] textarea')
    expect(field.element.value).toBe('Sample text here')
    page.unmount()
  })

  it('hands what was typed back as one replacement when the paragraph is left', async () => {
    const page = await open()
    const field = page.find('[data-paragraph="1"] textarea')
    await field.setValue('Sample words here')
    await field.trigger('keydown', { key: 'Escape' })
    expect(edits(page)).toEqual([
      {
        operation: 'replace',
        paragraph: 1,
        old_text: 'text',
        offset: 7,
        new_text: 'words',
      },
    ])
    page.unmount()
  })

  it('splits the paragraph where Enter is pressed', async () => {
    const page = await open()
    const field = page.find<HTMLTextAreaElement>('[data-paragraph="1"] textarea')
    field.element.setSelectionRange(6, 6)
    await field.trigger('select')
    await field.trigger('keydown', { key: 'Enter' })
    expect(edits(page)).toContainEqual({ operation: 'paragraph_split', paragraph: 1, offset: 6 })
    page.unmount()
  })

  it('splits where the caret stands, before the last key is let go', async () => {
    const page = await open()
    const field = page.find<HTMLTextAreaElement>('[data-paragraph="1"] textarea')
    field.element.value = 'Sample text here and more'
    await field.trigger('input')
    await field.trigger('keydown', { key: 'Enter' })
    expect(edits(page).at(-1)).toEqual({ operation: 'paragraph_split', paragraph: 1, offset: 25 })
    page.unmount()
  })

  it('marks the selected words, and takes the mark off words that already carry it', async () => {
    const page = await open()
    const field = page.find<HTMLTextAreaElement>('[data-paragraph="1"] textarea')
    field.element.setSelectionRange(0, 6)
    await field.trigger('select')
    await field.trigger('keydown', { key: 'b', metaKey: true })
    expect(edits(page).at(-1)).toEqual({
      operation: 'format',
      paragraph: 1,
      format: 'bold',
      from: 0,
      to: 6,
      enabled: false,
    })
    page.unmount()
  })

  it('leaves a paragraph Word keeps as it is closed to writing', async () => {
    const page = await open()
    await page.find('[data-paragraph="2"] .abele-word-line__text').trigger('click')
    await nextTick()
    expect(page.find('[data-paragraph="2"] textarea').exists()).toBe(false)
    page.unmount()
  })

  it('shows no ribbon on a document that cannot be changed here', () => {
    const page = mount(WordPage, {
      props: { model: { ...model(), readOnly: 'the file is protected' } },
    })
    expect(page.find('[role="toolbar"]').exists()).toBe(false)
    expect(page.text()).toContain('Read only: the file is protected')
    page.unmount()
  })
})

/** A document of paragraphs with these texts. */
const pageOf = (...texts: string[]): WordPageModel => ({
  styles: [],
  blocks: texts.map((text, i) => ({ kind: 'paragraph', number: i + 1, runs: [{ text }] })),
})

describe('typing while another edit is being saved', () => {
  async function typing(texts: string[], number: number, text: string) {
    Notice.shown.length = 0
    const page = mount(WordPage, { props: { model: pageOf(...texts) }, attachTo: document.body })
    await page.find(`[data-paragraph="${number}"] .abele-word-line__text`).trigger('click')
    await page.find('textarea').setValue(text)
    return page
  }

  it('shows text that lost its paragraph instead of putting it into another', async () => {
    const page = await typing(['One', 'Two', 'Three'], 2, 'Two, typed late')
    await page.setProps({ model: pageOf('One', 'Three'), save: { state: 'saved' } })
    expect(page.find('textarea').exists()).toBe(false)
    expect(Notice.shown).toEqual(['Not saved: Two, typed late'])
    page.unmount()
  })

  it('shows a kept draft that lost its paragraph', async () => {
    const page = await typing(['One', 'Two', 'Three'], 2, 'Two, typed late')
    await page.find('textarea').trigger('keydown', { key: 'Escape' })
    await page.setProps({ model: pageOf('One', 'Three'), save: { state: 'saved' } })
    expect(Notice.shown).toEqual(['Not saved: Two, typed late'])
    page.unmount()
  })

  it('follows the open paragraph when the ones around it look the same', async () => {
    const page = await typing(['', '', ''], 2, 'Typed late')
    const moved = (number: number) => (number === 1 ? null : number - 1)
    await page.setProps({ model: pageOf('', ''), moved, save: { state: 'saved' } })
    expect(page.find('[data-paragraph="1"] textarea').exists()).toBe(true)
    expect(Notice.shown).toEqual([])
    page.unmount()
  })

  it('does not pull the caret or the text away when another paragraph fails to save', async () => {
    const page = await typing(['One', 'Two'], 1, 'One, changed')
    await page.find('[data-paragraph="2"] .abele-word-line__text').trigger('click')
    await page.find('textarea').setValue('Two, being typed')
    await page.setProps({ save: { state: 'failed', reason: 'Sample failure' } })
    expect(page.find<HTMLTextAreaElement>('[data-paragraph="2"] textarea').element.value).toBe(
      'Two, being typed'
    )
    page.unmount()
  })
})

it('leaves the caret where it was put when the paragraph before it fails to save', async () => {
  const page = mount(WordPage, { props: { model: pageOf('One', 'Two') }, attachTo: document.body })
  await page.find('[data-paragraph="1"] .abele-word-line__text').trigger('click')
  await page.find('textarea').setValue('One, changed')
  await page.find('[data-paragraph="2"] .abele-word-line__text').trigger('click')
  await nextTick()
  expect(document.activeElement).toBe(page.find('[data-paragraph="2"] textarea').element)
  await page.setProps({ save: { state: 'failed', reason: 'Sample failure' } })
  expect(page.find('[data-paragraph="2"] textarea').exists()).toBe(true)
  expect(page.text()).toContain('Not saved: Sample failure')
  // The refused words are still in their own paragraph.
  await page.find('[data-paragraph="1"] .abele-word-line__text').trigger('click')
  expect(page.find('textarea').element.value).toBe('One, changed')
  page.unmount()
})

describe('writing on after Enter', () => {
  const field = (page: ReturnType<typeof mount>, number: number) =>
    page.find<HTMLTextAreaElement>(`[data-paragraph="${number}"] textarea`)
  const settle = async () => {
    for (let i = 0; i < 4; i++) await nextTick()
  }
  /** What the keyboard does: letters go to whatever holds the caret. */
  const type = (text: string) => {
    const active = document.activeElement as HTMLTextAreaElement
    expect(active.tagName).toBe('TEXTAREA')
    active.setRangeText(text, active.selectionStart, active.selectionEnd, 'end')
    active.dispatchEvent(new Event('input'))
  }
  const press = (key: string) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(event)
    if (key === 'Enter' && !event.defaultPrevented) type('\n')
  }
  async function writing(texts: string[], number: number) {
    Notice.shown.length = 0
    const page = mount(WordPage, { props: { model: pageOf(...texts) }, attachTo: document.body })
    await page.find(`[data-paragraph="${number}"] .abele-word-line__text`).trigger('click')
    await settle()
    return page
  }
  const land = async (page: ReturnType<typeof mount>, ...texts: string[]) => {
    await page.setProps({ model: pageOf(...texts), save: { state: 'saved' } })
    await settle()
  }

  it('opens the new paragraph with the caret at its start', async () => {
    const page = await writing(['Sample words', 'Next'], 1)
    field(page, 1).element.setSelectionRange(7, 7)
    press('Enter')
    await settle()
    await land(page, 'Sample ', 'words', 'Next')
    expect(document.activeElement).toBe(field(page, 2).element)
    expect(field(page, 2).element.value).toBe('words')
    expect(field(page, 2).element.selectionStart).toBe(0)
    page.unmount()
  })

  it('puts what is typed during the save into the new paragraph', async () => {
    const page = await writing(['Sample', 'Next'], 1)
    press('Enter')
    await settle()
    type('typed at once')
    await land(page, 'Sample', '', 'Next')
    expect(field(page, 2).element.value).toBe('typed at once')
    type(' and on')
    press('Escape')
    expect(edits(page).slice(1)).toEqual([
      { operation: 'insert', paragraph: 2, offset: 0, text: 'typed at once and on' },
    ])
    page.unmount()
  })

  it('makes a paragraph of every Enter pressed during the save', async () => {
    const page = await writing(['Sample'], 1)
    press('Enter')
    await settle()
    type('one')
    press('Enter')
    type('two')
    await land(page, 'Sample', '')
    expect(edits(page).slice(1)).toEqual([
      { operation: 'insert', paragraph: 2, offset: 0, text: 'one' },
      { operation: 'paragraph_split', paragraph: 2, offset: 3 },
    ])
    type(' more')
    await land(page, 'Sample', 'one')
    await land(page, 'Sample', 'one', '')
    expect(document.activeElement).toBe(field(page, 3).element)
    expect(field(page, 3).element.value).toBe('two more')
    page.unmount()
  })

  it('writes the words into their paragraph when another is opened meanwhile', async () => {
    const page = await writing(['Sample', 'Next'], 1)
    press('Enter')
    await settle()
    type('typed at once')
    await page.find('[data-paragraph="2"] .abele-word-line__text').trigger('click')
    await settle()
    type(' too')
    await land(page, 'Sample', '', 'Next')
    expect(edits(page).at(-1)).toEqual({
      operation: 'insert',
      paragraph: 2,
      offset: 0,
      text: 'typed at once',
    })
    expect(field(page, 3).element.value).toBe('Next too')
    expect(document.activeElement).toBe(field(page, 3).element)
    page.unmount()
  })

  const pressLine = (page: ReturnType<typeof mount>, number: number) =>
    page.find(`[data-paragraph="${number}"] .abele-word-line__text`).trigger('click')

  it('keeps the field opened meanwhile when several lines land behind it', async () => {
    const page = await writing(['Sample', 'Next'], 1)
    press('Enter')
    await settle()
    type('one')
    press('Enter')
    type('two')
    await pressLine(page, 2)
    await settle()
    type(' too')
    await land(page, 'Sample', '', 'Next')
    expect(field(page, 3).element.value).toBe('Next too')
    await land(page, 'Sample', 'one', 'Next')
    await land(page, 'Sample', 'one', '', 'Next')
    expect(edits(page).at(-1)).toEqual({
      operation: 'insert',
      paragraph: 3,
      offset: 0,
      text: 'two',
    })
    expect(document.activeElement).toBe(field(page, 4).element)
    type(' and on')
    expect(field(page, 4).element.value).toBe('Next too and on')
    page.unmount()
  })

  it('puts returned words into the open field of their paragraph when the save fails', async () => {
    const page = await writing(['Sample'], 1)
    press('Enter')
    await settle()
    type(' hello')
    await pressLine(page, 1)
    await settle()
    type(' more')
    await page.setProps({ save: { state: 'failed', reason: 'Sample failure' } })
    await settle()
    expect(field(page, 1).element.value).toBe('Sample more hello')
    // The caret stays where it was typing.
    type('!')
    press('Escape')
    expect(edits(page).at(-1)).toMatchObject({ operation: 'insert', text: ' more! hello' })
    page.unmount()
  })

  it('puts landed words into the open field of the same paragraph', async () => {
    const page = await writing(['Words'], 1)
    field(page, 1).element.setSelectionRange(0, 0)
    press('Enter')
    await settle()
    type('x')
    await pressLine(page, 1)
    await settle()
    type('y')
    await land(page, '', 'Words')
    expect(field(page, 2).element.value).toBe('xWordsy')
    type('z')
    expect(field(page, 2).element.value).toBe('xWordsyz')
    page.unmount()
  })

  it('gives the words back to the paragraph Enter was pressed in when the save fails', async () => {
    const page = await writing(['Sample words'], 1)
    field(page, 1).element.setSelectionRange(7, 7)
    press('Enter')
    await settle()
    type('typed ')
    await page.setProps({ save: { state: 'failed', reason: 'Sample failure' } })
    await settle()
    expect(field(page, 1).element.value).toBe('Sample typed words')
    page.unmount()
  })

  it('opens the paragraph added below from the ribbon', async () => {
    const page = await writing(['Sample', 'Next'], 1)
    await page.find('[aria-label="Add a paragraph below"]').trigger('click')
    await settle()
    type('below')
    await land(page, 'Sample', '', 'Next')
    expect(field(page, 2).element.value).toBe('below')
    page.unmount()
  })

  it('draws the new last paragraph of a long document at once', async () => {
    const many = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}`)
    const page = await writing(many, 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await page.find('[data-paragraph="120"] .abele-word-line__text').trigger('click')
    await settle()
    press('Enter')
    await settle()
    await land(page, ...many, '')
    expect(document.activeElement).toBe(field(page, 121).element)
    page.unmount()
  })
})
