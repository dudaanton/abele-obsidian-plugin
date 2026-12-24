/** Which parts of a note are code, fences inside quotes and lists included. */
import { describe, expect, it } from 'vitest'
import { codeAt } from '@/helpers/markdownCode'

/** The lines whose first letter or digit is in code. */
function codeLines(text: string): string[] {
  const inCode = codeAt(text)
  let at = 0
  return text.split('\n').filter((line) => {
    const letter = line.search(/[a-z0-9]/i)
    const code = letter >= 0 && inCode(at + letter)
    at += line.length + 1
    return code
  })
}

describe('a code block', () => {
  it.each<[string, string, string[]]>([
    ['in a quote', '> say\n> ```\n> code\n> ```\n> say\nsay', ['> code']],
    ['in a callout', '> [!note]\n> ```js\n> code\n> ```\nsay', ['> ```js', '> code']],
    ['in a nested quote', '> > ~~~\n> > code\n> > ~~~\n> say', ['> > code']],
    ['in a list', '- say\n  ```\n  code\n  ```\n- say', ['  code']],
    ['in a list, four spaces in', '- say\n    ```\n    code\n    ```\n- say', ['    code']],
    [
      'in a nested list, after tabs',
      '- say\n\t- say\n\t\t```\n\t\tcode\n\n\t\tcode\n\t\t```\n\t- say',
      ['\t\tcode', '\t\tcode'],
    ],
    ['on the line of the list item', '- ```\n  code\n  ```\nsay', ['  code']],
    ['in a list in a quote', '> - say\n>   ```\n>   code\n>   ```\n> say', ['>   code']],
    ['never closed in a quote', '> ```\n> code\n\nsay', ['> code']],
    ['never closed in a list', '- say\n  ```\n  code\n\nsay', ['  code']],
    ['never closed at all', 'say\n```\ncode\n\ncode', ['code', 'code']],
    ['at the top', 'say\n```\n> code\n- code\n```\nsay', ['> code', '- code']],
    [
      'past ticks with text after them',
      '```md\n```js\ncode\n``` \nsay',
      ['```md', '```js', 'code'],
    ],
    ['past tildes with text after them', '~~~\n~~~ js\ncode\n~~~\nsay', ['~~~ js', 'code']],
    [
      'past ticks with text after them in a quote',
      '> ```md\n> ```js\n> code\n> ```\n> say',
      ['> ```md', '> ```js', '> code'],
    ],
    [
      'past ticks with text after them in a list',
      '- say\n  ```md\n  ```js\n  code\n  ```\n- say',
      ['  ```md', '  ```js', '  code'],
    ],
    ['with lines ending the Windows way', '```\r\ncode\r\n```\r\nsay', ['code\r']],
  ])('%s', (_, text, code) => {
    expect(codeLines(text)).toEqual(code)
  })

  it('does not begin at ticks that only stand on one line of a quote', () => {
    expect(codeLines('> ```a``` say\n> say')).toEqual(['> ```a``` say'])
  })

  it('leaves properties and inline code as they were', () => {
    expect(codeLines('---\na: 1\n---\nsay\n`code` say\n> `code` say')).toEqual([
      'a: 1',
      '`code` say',
      '> `code` say',
    ])
  })
})
