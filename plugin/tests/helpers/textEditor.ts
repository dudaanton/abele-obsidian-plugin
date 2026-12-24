/** Obsidian's plain text editor over a string: positions, a selection and the edits made by them. */
interface Pos {
  line: number
  ch: number
}

export function textEditor(initial: string, selected = '') {
  let text = initial
  let from = selected ? initial.indexOf(selected) : 0
  let to = from + selected.length
  const posToOffset = ({ line, ch }: Pos) =>
    text
      .split('\n')
      .slice(0, line)
      .reduce((sum, each) => sum + each.length + 1, 0) + ch
  const offsetToPos = (offset: number): Pos => {
    const before = text.slice(0, offset).split('\n')
    return { line: before.length - 1, ch: before[before.length - 1].length }
  }
  const replace = (start: number, end: number, insert: string) => {
    text = text.slice(0, start) + insert + text.slice(end)
    from = to = start + insert.length
  }
  return {
    getValue: () => text,
    setValue: (value: string) => {
      text = value
    },
    posToOffset,
    offsetToPos,
    getSelection: () => text.slice(from, to),
    getCursor: (side?: 'from' | 'to') => offsetToPos(side === 'to' ? to : from),
    setSelection: (anchor: Pos, head = anchor) => {
      from = posToOffset(anchor)
      to = posToOffset(head)
    },
    setCursor: (at: Pos) => {
      from = to = posToOffset(at)
    },
    replaceSelection: (insert: string) => replace(from, to, insert),
    replaceRange: (insert: string, start: Pos, end = start) =>
      replace(posToOffset(start), posToOffset(end), insert),
  }
}
