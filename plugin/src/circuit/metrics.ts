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

export function shortenPinCaption(caption: string): string {
  const capacity = Math.floor(128 / 1.15)
  let width = 0
  let prefix = ''
  for (const char of caption) {
    width += glyphWidth(char)
    if (width > capacity) return prefix.trimEnd() + '…'
    if (width <= capacity - glyphWidth('…')) prefix += char
  }
  return caption
}
