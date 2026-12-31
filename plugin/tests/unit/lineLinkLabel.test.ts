import { describe, expect, it } from 'vitest'
import { selectionLabel, wikiLabel, markdownLabel } from '@/lineLinks/label'
import { internalLinkPartsInLine } from '@/lineLinks/parse'

describe('selection link labels', () => {
  it('uses the visible words in markdown, including Obsidian syntax', () => {
    expect(
      selectionLabel(
        '## **Heading**\n> [!note] Title\n> - [x] ==done== [[Folder/Note]] [[Note|a label]]\n' +
          '[**link**](https://example.test/a(b)) ![alt](pic.png) ![[media/photo.png|300]]\n' +
          '<b>HTML</b> <!--hidden--> %%hidden%% next[^1] ^sample'
      )
    ).toBe('Heading Title done Note a label link alt photo.png HTML next')
  })

  it('preserves literal code, arithmetic, formulas and prices', () => {
    expect(selectionLabel('\x60x_1 * [a]\x60 foo_bar 2 * 3 and 4 * 5, $10 and $20, $x^2$')).toBe(
      'x_1 * [a] foo_bar 2 * 3 and 4 * 5, $10 and $20, $x^2$'
    )
    expect(selectionLabel('~~~js\nconst x = 2 * 3\n~~~')).toBe('const x = 2 * 3')
  })

  it('removes invisible characters and empty markup, preserving joined emoji', () => {
    expect(selectionLabel('  a\u200B \n\tb\u0007 👩‍💻 ')).toBe('a b 👩‍💻')
    expect(selectionLabel('## \n![]() <!--hidden--> %%hidden%%')).toBe('')
    expect(selectionLabel('![](folder/pic.png)')).toBe('pic.png')
  })

  it('shortens at a word or whole grapheme', () => {
    expect(selectionLabel('word '.repeat(60))).toBe('word '.repeat(40).trimEnd() + '…')
    expect(selectionLabel('👩‍💻'.repeat(220))).toBe('👩‍💻'.repeat(199) + '…')
  })

  it('escapes Markdown punctuation without changing the displayed text', () => {
    const raw = '[x] \\ * _ == %% $ <b> &amp; !'
    const escaped = markdownLabel(raw)
    expect(escaped.replace(/\\(.)/g, '$1')).toBe(raw)
    expect(escaped).toContain('\\[x\\] \\\\ \\* \\_ \\=\\= \\%\\% \\$ \\<')
  })

  it('round-trips punctuation-heavy random selections through the line link parser', () => {
    const alphabet = Array.from('|[]\\\x60*_= %$<>#^\n👩‍💻abc')
    let seed = 43
    const target = 'Folder/Sample#L2-L3'
    for (let sample = 0; sample < 300; sample++) {
      const input = Array.from({ length: sample % 80 }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return alphabet[seed % alphabet.length]
      }).join('')
      const label = wikiLabel(selectionLabel('Sample ' + input))
      const link = '[[' + target + '|' + label + ']]'
      expect(link.match(/\[\[|\]\]|\|/g)).toEqual(['[[', '|', ']]'])
      expect(internalLinkPartsInLine(link, link.indexOf('|') + 1)).toEqual({ target, label })
    }
  })
})
