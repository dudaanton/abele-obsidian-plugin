/** TinyASR supplies paragraph breaks inside word tokens as well as between them. */
export function joinSpeechText(parts: readonly string[]): string {
  return parts
    .filter(Boolean)
    .join(' ')
    .replace(/[^\S\r\n]*\r?\n[^\S\r\n]*/g, '\n')
}
