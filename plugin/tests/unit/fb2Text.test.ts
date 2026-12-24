/** Every word of a FictionBook reaches the page: poems with their titles and notes, annotations. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse, toRange } from '@/vendor/foliate-js/epubcfi.js'
import { makeFB2 } from '@/vendor/foliate-js/fb2.js'

// The app writes an element of an XML document as XML; the test environment leaves `<br>` open,
// and reading that back as XHTML stops there.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'outerHTML', 'get').mockImplementation(function (this: Element) {
    return new XMLSerializer().serializeToString(this)
  })
})
afterEach(() => vi.restoreAllMocks())

const open = async (section: string) => {
  const book = await makeFB2(
    new Blob([
      `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>Test verses</book-title></title-info></description>
<body><section>${section}</section></body>
<body name="notes"><section id="n1"><p>A note on the line.</p></section></body>
</FictionBook>`,
    ])
  )
  return (await book.sections[0].createDocument!()).body
}

describe('a FictionBook', () => {
  it('shows a poem with its title', async () => {
    const body = await open(
      '<poem><title><p>The sample poem</p></title><stanza><v>One line</v></stanza></poem>'
    )
    expect(body.querySelector('blockquote .title')?.textContent).toBe('The sample poem')
    expect(body.textContent).toContain('One line')
  })

  it('shows the annotation of a section', async () => {
    const body = await open(
      '<annotation><p>What this part is <emphasis>about</emphasis>.</p></annotation><p>Text.</p>'
    )
    expect(body.querySelector('aside')?.textContent).toBe('What this part is about.')
    expect(body.querySelector('aside em')?.textContent).toBe('about')
  })

  it('keeps emphasis and note links in a line of verse', async () => {
    const body = await open(
      '<poem><stanza><v>A <emphasis>marked</emphasis> line<a l:href="#n1" type="note">1</a></v><v>Next</v></stanza></poem>'
    )
    expect(body.querySelector('.stanza em')?.textContent).toBe('marked')
    expect(body.querySelector('.stanza a')?.textContent).toBe('1')
  })

  it('keeps plain lines of verse as bare text with a break after each, as places in them count', async () => {
    const stanza = (
      await open('<poem><stanza><v>First</v><v>Second</v></stanza></poem>')
    ).querySelector('.stanza')!
    expect(Array.from(stanza.childNodes, (n) => n.nodeName.toLowerCase())).toEqual([
      '#text',
      'br',
      '#text',
      'br',
    ])
  })

  it('says a place kept before a poem had its title is not there, rather than showing another', async () => {
    const lines = '<v>One</v><v>Two</v><v>Three</v>'
    const body = await open(`<poem><title><p>T</p></title><stanza>${lines}</stanza></poem>`)
    // The third line, when the stanza was the first thing in the poem.
    const parts = parse('epubcfi(/4/2/2/2/5:1)') as never
    expect(() => toRange(body.ownerDocument, parts)).toThrow()
  })

  it('keeps the words of a line that stand in a tag the format does not have', async () => {
    const line =
      'one <i>two</i> <emphasis>three <b>four</b></emphasis> <a l:href="#n1"><u>five</u></a>'
    const body = await open(`<poem><stanza><v>${line}</v></stanza></poem>`)
    expect(body.querySelector('.stanza')?.textContent).toBe('one two three four five')
    expect(body.querySelector('.stanza em')?.textContent).toBe('three four')
  })
})
