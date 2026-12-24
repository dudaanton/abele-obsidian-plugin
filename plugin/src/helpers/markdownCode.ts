import { excludedRegions } from '@/editor/commentMarkers'

/** What a block stands in: a quote, or a list item whose text begins `indent` columns in. */
type Container = 'quote' | { indent: number }

const QUOTE_RE = /^ {0,3}> ?/
const ITEM_RE = /^( *(?:[-*+]|\d{1,9}[.)]))( +|$)/
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
/** Inside a quote or a list people indent as they like, and ticks also stand around words. */
const INNER_FENCE_RE = /^ *(`{3,}(?=[^`]*$)|~{3,})/

/** Tabs count to the next fourth column, as Markdown has it. */
function withoutTabs(line: string): string {
  if (!line.includes('\t')) return line
  let out = ''
  for (const char of line) out += char === '\t' ? ' '.repeat(4 - (out.length % 4)) : char
  return out
}

/**
 * The code blocks between ``` or ~~~ lines, those inside quotes, callouts and lists included. One
 * nobody closed ends with the quote or list it stands in, or else with the text.
 */
function fencedBlocks(text: string, start: number): { from: number; to: number }[] {
  const blocks: { from: number; to: number }[] = []
  let containers: Container[] = []
  let fence: { marker: string; from: number; depth: number } | null = null
  let from = start

  for (const line of text.slice(start).split('\n')) {
    const at = from
    from += line.length + 1

    let rest = withoutTabs(line)
    let depth = 0
    for (const container of containers) {
      if (container === 'quote') {
        const quote = QUOTE_RE.exec(rest)
        if (!quote) break
        rest = rest.slice(quote[0].length)
      } else if (rest.trim() !== '') {
        if (rest.search(/\S/) < container.indent) break
        rest = rest.slice(container.indent)
      }
      depth++
    }

    if (fence && depth >= fence.depth) {
      const ticks = (fence.depth ? INNER_FENCE_RE : FENCE_RE).exec(rest)
      const closing = ticks?.[1]
      if (
        closing?.[0] === fence.marker[0] &&
        closing.length >= fence.marker.length &&
        // With text after it the line is one more line of the code.
        rest.slice(ticks[0].length).trim() === ''
      ) {
        blocks.push({ from: fence.from, to: at + line.length })
        fence = null
      }
      continue
    }
    if (fence) {
      blocks.push({ from: fence.from, to: at - 1 })
      fence = null
    }

    containers = containers.slice(0, depth)
    for (;;) {
      const quote = QUOTE_RE.exec(rest)
      const item = quote ? null : ITEM_RE.exec(rest)
      if (quote) {
        containers.push('quote')
        rest = rest.slice(quote[0].length)
      } else if (item && (containers.length > 0 || rest.search(/\S/) < 4)) {
        // Text more than four columns after the bullet begins with its own spaces.
        const gap = item[2].length >= 1 && item[2].length <= 4 ? item[2].length : 1
        containers.push({ indent: item[1].length + gap })
        rest = rest.slice(item[1].length + gap)
      } else break
    }

    const opening = (containers.length ? INNER_FENCE_RE : FENCE_RE).exec(rest)
    if (opening) fence = { marker: opening[1], from: at, depth: containers.length }
  }

  if (fence) blocks.push({ from: fence.from, to: text.length })
  return blocks
}

/** Says of an offset in the text whether it is in its properties, a code block or inline code. */
export function codeAt(text: string): (offset: number) => boolean {
  const properties = excludedRegions(text).filter((region) => region.kind === 'frontmatter')
  const blocks = fencedBlocks(text, properties[0] ? properties[0].to + 1 : 0)
  // Inline code is looked for in what is left, so that no tick of a block is taken for its own.
  let prose = ''
  let copied = 0
  for (const block of blocks) {
    prose += text.slice(copied, block.from) + text.slice(block.from, block.to).replace(/\S/g, ' ')
    copied = block.to
  }
  prose += text.slice(copied)
  const regions = [...blocks, ...excludedRegions(prose)]
  return (offset) => regions.some((region) => offset >= region.from && offset < region.to)
}
