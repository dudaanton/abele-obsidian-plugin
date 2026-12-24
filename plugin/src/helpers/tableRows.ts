const QUOTE = /^(?:[ \t]*>)+/
const RULE = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/
/** A line that starts something else, and so ends the table above it. */
const NEW_BLOCK = /^(?:#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]|```|~~~)/

const bare = (line: string): string => line.replace(QUOTE, '').trim()
const quoteDepth = (line: string): number => line.match(QUOTE)?.[0].replace(/[^>]/g, '').length ?? 0
/** The line without the bars that are only text in a cell. */
const cellBars = (line: string): string => bare(line).replace(/\\\|/g, '')
const hasBar = (line: string): boolean => cellBars(line).includes('|')
const cellCount = (line: string): number =>
  cellBars(line)
    .replace(/^(?:[-*+]|\d+[.)])[ \t]+/, '')
    .replace(/^\||\|$/g, '')
    .split('|').length
/** The row of dashes under a table's header. Dashes alone are a rule or a heading's underline. */
const isRule = (line: string): boolean => /[|:]/.test(line) && RULE.test(bare(line))

/**
 * Whether a line of a note is a table's row, where a bar inside a link has to be escaped.
 * `unsure` is a line readers may take either way: a header whose cells do not match the dashes
 * under it, or a line without bars right below a table.
 */
export function tableRowAt(lines: string[], index: number): 'row' | 'none' | 'unsure' {
  const line = lines[index]
  const depth = quoteDepth(line)
  const together = (at: number) => bare(lines[at]) !== '' && quoteDepth(lines[at]) === depth

  for (let at = index; at > 0 && together(at) && !NEW_BLOCK.test(bare(lines[at])); at--) {
    if (!isRule(lines[at]) || !together(at - 1) || !hasBar(lines[at - 1])) continue
    const matched = cellCount(lines[at - 1]) === cellCount(lines[at])
    if (matched) return hasBar(line) ? 'row' : 'unsure'
    return hasBar(line) ? 'unsure' : 'none'
  }

  const next = index + 1
  if (!hasBar(line) || next >= lines.length || !together(next) || !isRule(lines[next]))
    return 'none'
  return cellCount(line) === cellCount(lines[next]) ? 'row' : 'unsure'
}
