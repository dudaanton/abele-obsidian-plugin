import type { SyntaxNode } from '@lezer/common'
import { GFM, parser } from '@lezer/markdown'
import { decodeHTML } from 'entities'

const wiki = /^!?\[\[([^\]\n]*?)(?:\|([^\]\n]*))?\]\]/
const markdown = parser.configure([
  ...GFM,
  {
    defineNodes: ['WikiLabel', 'HiddenNoteMarkup', 'NoteHighlight', 'NoteMath'],
    parseInline: [
      {
        name: 'NoteLabelMarkup',
        before: 'Link',
        parse(context, next, pos) {
          if (![33, 36, 37, 61, 91, 94].includes(next)) return -1
          const tail = context.slice(pos, context.end)
          const match = (pattern: RegExp, name: string) => {
            const found = pattern.exec(tail)
            return found ? context.addElement(context.elt(name, pos, pos + found[0].length)) : -1
          }
          switch (next) {
            case 33:
              return match(wiki, 'WikiLabel')
            case 91: {
              const link = match(wiki, 'WikiLabel')
              return link >= 0
                ? link
                : match(/^(?:\[\^[^\]\n]+\]|\[![\w-]+\][+-]?(?=\s|$))/, 'HiddenNoteMarkup')
            }
            case 37:
              return match(/^%%[\s\S]*?%%/, 'HiddenNoteMarkup')
            case 61:
              return match(/^==[^\n]*?==/, 'NoteHighlight')
            case 94:
              return match(/^\^[\w-]+(?=[ \t]*(?:\n|$))/, 'HiddenNoteMarkup')
            case 36:
              return match(/^\$\$[\s\S]+?\$\$|^\$(?!\s)(?:\\.|[^$\n])+?\$(?!\d)/, 'NoteMath')
            default:
              return -1
          }
        },
      },
    ],
  },
])

const hidden = new Set([
  'HeaderMark',
  'QuoteMark',
  'ListMark',
  'TaskMarker',
  'EmphasisMark',
  'StrikethroughMark',
  'CodeMark',
  'CodeInfo',
  'Comment',
  'HTMLTag',
  'HorizontalRule',
  'LinkReference',
  'HiddenNoteMarkup',
])

function basename(path: string): string {
  const name = path.split(/[?#]/)[0].split('/').pop() ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

function labelText(source: string): string {
  function text(node: SyntaxNode, end = node.to, start = node.from): string {
    let output = ''
    for (let child = node.firstChild; child && child.from < end; child = child.nextSibling) {
      if (child.from < start) continue
      output += source.slice(start, child.from) + visible(child)
      start = child.to
    }
    return output + source.slice(start, end)
  }

  function visible(node: SyntaxNode): string {
    if (hidden.has(node.name)) return ''
    const raw = source.slice(node.from, node.to)
    switch (node.name) {
      case 'WikiLabel': {
        const [, target, alias] = wiki.exec(raw) ?? []
        return (
          (raw.startsWith('!') && /^\d+(?:x\d+)?$/.test(alias ?? '') ? '' : alias?.trim()) ||
          basename(target ?? '')
        )
      }
      case 'InlineCode': {
        const ticks = node.firstChild
        return ticks ? source.slice(ticks.to, node.lastChild?.from) : raw
      }
      case 'NoteMath':
        return raw
      case 'NoteHighlight':
        return labelText(raw.slice(2, -2))
      case 'Escape':
        return raw.slice(1)
      case 'Entity':
        return decodeHTML(raw)
      case 'HTMLBlock':
        return decodeHTML(raw.replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, ''))
      case 'Link':
      case 'Image': {
        const url = node.getChild('URL')
        const marks = node.getChildren('LinkMark')
        const close = marks[1]
        if (!close || marks.length < 3) return raw
        const label = text(node, close.from, marks[0].to)
        return (
          label || (node.name === 'Image' && url ? basename(source.slice(url.from, url.to)) : '')
        )
      }
      default:
        return text(node)
    }
  }

  return text(markdown.parse(source).topNode)
}

/** The visible selection as one compact label. Count graphemes, including joined emoji. */
export function selectionLabel(source: string): string {
  const label = labelText(source)
    .replace(/\s+/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, (char, offset: number, input: string) =>
      char === '\u200D' &&
      /\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*$/u.test(input.slice(0, offset)) &&
      /^\p{Extended_Pictographic}/u.test(input.slice(offset + 1))
        ? char
        : ''
    )
    .trim()
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(label)
  let count = 0
  let end = 0
  let wordEnd = 0
  for (const { index, segment } of graphemes) {
    if (++count > 200) return label.slice(0, wordEnd || end).trimEnd() + '…'
    if (segment === ' ') wordEnd = index
    if (count < 200) end = index + segment.length
  }
  return label
}

const linkPunctuation: Record<string, string> = {
  '[': '(',
  ']': ')',
  '\\': '＼',
  '\x60': '｀',
  '<': '‹',
  '>': '›',
}

function literalLinkText(label: string): string {
  return label
    .replace(/[[\]\\\x60<>]/g, (char) => linkPunctuation[char])
    .replace(/%{2,}/g, (run) => '％'.repeat(run.length))
}

/** A wikilink label has no reliable escape syntax. Use readable literal substitutes. */
export function wikiLabel(label: string): string {
  return literalLinkText(label)
    .replace(/\|/g, '¦')
    .replace(/\$/g, '＄')
    .replace(/={2,}|~{2,}|&(?=[#\w]+;)/g, (run) =>
      Array.from(run, (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0)).join('')
    )
}

/** Live Preview can lose the closing label delimiter when the label contains escapes. */
export function markdownLabel(label: string): string {
  return literalLinkText(label).replace(/^\^(?=\S*$)/, '＾')
}
