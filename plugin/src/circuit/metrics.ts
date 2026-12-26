export function grid(value: number): number {
  return Math.ceil(value / 4) * 4
}

export function glyphWidth(char: string): number {
  const code = char.charCodeAt(0)
  if (code >= 32 && code <= 126) {
    if ("ilI.,' ".includes(char)) return 5
    return 'MWmw@%&'.includes(char) ? 15 : 10
  }
  return /\p{Mark}/u.test(char) ? 0 : 16
}

export function textWidth(text: string): number {
  let width = 0
  for (const char of text) width += glyphWidth(char)
  return grid(width * 1.15)
}

export function visiblePinCaptions(pins: { name: string; number?: string }[]): string[] {
  const visible = pins.map(({ name }) => {
    const chars = Array.from(name)
    if (chars.length <= 28) return name
    return chars.slice(0, 13).join('') + '…' + chars.slice(-14).join('')
  })
  const originals = new Map(pins.map(({ name }) => [name, name]))
  const ambiguous = new Set<string>()
  for (const [id, label] of visible.entries()) {
    const name = pins[id].name
    const previous = originals.get(label)
    if (previous !== undefined && previous !== name) ambiguous.add(label)
    originals.set(label, name)
  }
  return visible.map((label, id) => {
    const { name, number } = pins[id]
    return (ambiguous.has(label) ? name : label) + (number ? ' ' + number : '')
  })
}
