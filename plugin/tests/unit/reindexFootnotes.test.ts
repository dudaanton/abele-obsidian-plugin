/** Renumbering a note's footnotes: one number per footnote, and code left as written. */
import { describe, expect, it } from 'vitest'
import type { Editor } from 'obsidian'
import { reindexFootnotes } from '@/commands/footnoteCommands'

function reindexed(content: string): string {
  let text = content
  const editor = {
    getValue: () => text,
    setValue: (value: string) => (text = value),
    getCursor: () => ({ line: 0, ch: 0 }),
    setCursor: () => {},
  }
  reindexFootnotes(editor as unknown as Editor)
  return text
}

describe('reindexing footnotes', () => {
  it('numbers by first use and sorts the definitions', () => {
    expect(reindexed('One[^2] two[^1] again[^2]\n\n[^1]: First\n  more\n[^2]: Second')).toBe(
      'One[^1] two[^2] again[^1]\n\n[^1]: Second\n[^2]: First\n  more'
    )
  })

  it('numbers an unused definition after the used ones instead of doubling a number', () => {
    expect(reindexed('A[^3] b[^5]\n\n[^1]: Unused\n[^3]: Three\n[^5]: Five')).toBe(
      'A[^1] b[^2]\n\n[^1]: Three\n[^2]: Five\n[^3]: Unused'
    )
  })

  it('keeps a reference made only from another definition on its own footnote', () => {
    expect(reindexed('A[^3]\n\n[^1]: Deep\n[^3]: Three, see [^1]')).toBe(
      'A[^1]\n\n[^1]: Three, see [^2]\n[^2]: Deep'
    )
  })

  it('neither counts nor rewrites what is in code', () => {
    const code = '```\n[^7] and\n[^7]: shown\n```\nand `[^1]`'
    expect(reindexed(`${code}\nA[^4]\n\n[^4]: Four`)).toBe(`${code}\nA[^1]\n\n[^1]: Four`)
  })
})

describe('footnotes shown in a code block inside a quote or a list', () => {
  it.each([
    ['a callout', '> [!note]\n> ```\n> [^7] shown\n> ```'],
    ['a nested list', '- one\n\t- two\n\t\t```\n\t\t[^7] shown\n\t\t```'],
  ])('%s', (_, code) => {
    expect(reindexed(`${code}\n\nA[^4]\n\n[^4]: Four`)).toBe(`${code}\n\nA[^1]\n\n[^1]: Four`)
  })
})
