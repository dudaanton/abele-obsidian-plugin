import { diff } from '@codemirror/merge'

export const SAMPLE_BYTES = 64 * 1024
export const PREVIEW_BYTES = 2 * 1024 * 1024
export const EDIT_BYTES = 32 * 1024 * 1024
export const DECORATION_BYTES = 1024 * 1024

type Encoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be'
const boms: Record<Encoding, number[]> = {
  utf8: [],
  utf8bom: [0xef, 0xbb, 0xbf],
  utf16le: [0xff, 0xfe],
  utf16be: [0xfe, 0xff],
}
const startsWith = (bytes: Uint8Array, prefix: number[]) =>
  prefix.every((byte, i) => bytes[i] === byte)

export function codeEncoding(bytes: Uint8Array): Encoding {
  if (startsWith(bytes, boms.utf16le)) return 'utf16le'
  if (startsWith(bytes, boms.utf16be)) return 'utf16be'
  if (startsWith(bytes, boms.utf8bom)) return 'utf8bom'
  return 'utf8'
}

export function decodeCode(
  bytes: Uint8Array,
  encoding: Encoding,
  fatal = true,
  partial = false
): string {
  const label = encoding === 'utf16le' ? 'utf-16le' : encoding === 'utf16be' ? 'utf-16be' : 'utf-8'
  return new TextDecoder(label, { fatal, ignoreBOM: true }).decode(
    bytes.subarray(boms[encoding].length),
    { stream: partial }
  )
}

export function encodeCode(text: string, encoding: Encoding): Uint8Array<ArrayBuffer> {
  const bom = boms[encoding]
  if (encoding === 'utf8') return new TextEncoder().encode(text)
  if (encoding === 'utf8bom') {
    const body = new TextEncoder().encode(text)
    const bytes = new Uint8Array(bom.length + body.length)
    bytes.set(bom)
    bytes.set(body, bom.length)
    return bytes
  }
  const bytes = new Uint8Array(bom.length + text.length * 2)
  bytes.set(bom)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < text.length; i++) {
    view.setUint16(bom.length + i * 2, text.charCodeAt(i), encoding === 'utf16le')
  }
  return bytes
}

export function equalCodeBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function normalizeCodeLines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

/** Reuse the original separator on surviving line breaks, including mixed files. */
export function restoreCodeLines(original: string, text: string): string {
  const separator = original.match(/\r\n|\r|\n/)?.[0] ?? '\n'
  if (separator === '\n' && !original.includes('\r')) return text
  if (separator === '\r\n' && !/[\r\n]/.test(original.replaceAll(separator, '')))
    return text.replaceAll('\n', separator)
  if (separator === '\r' && !original.includes('\n')) return text.replaceAll('\n', separator)
  const base = normalizeCodeLines(original)
  if (text === base) return original
  const endings = new Map<number, string>()
  let extra = 0
  for (const match of original.matchAll(/\r\n|\r|\n/g)) {
    endings.set(match.index - extra, match[0])
    extra += match[0].length - 1
  }
  const changes = diff(base, text, { scanLimit: 500 })
  let next = 0
  let offset = 0
  return text.replace(/\n/g, (_line, index: number) => {
    while (next < changes.length && changes[next].toB <= index) {
      offset = changes[next].toA - changes[next].toB
      next++
    }
    return changes[next] && changes[next].fromB <= index
      ? separator
      : (endings.get(index + offset) ?? separator)
  })
}

const binarySignatures = [
  [0x4d, 0x5a], // PE
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0xfe, 0xed, 0xfa, 0xce],
  [0xfe, 0xed, 0xfa, 0xcf], // Mach-O
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe], // Java class / Mach-O
  [0x50, 0x4b, 3, 4],
  [0x50, 0x4b, 5, 6],
  [0x50, 0x4b, 7, 8], // ZIP
  [0x1f, 0x8b],
  [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], // gzip, 7-Zip
  [0x52, 0x61, 0x72, 0x21, 0x1a, 7], // RAR
  [0x89, 0x50, 0x4e, 0x47],
  [0xff, 0xd8, 0xff], // PNG, JPEG
]
const asciiAt = (bytes: Uint8Array, at: number, tag: string) =>
  Array.from(tag).every((char, i) => bytes[at + i] === char.charCodeAt(0))

export function maybeBinary(bytes: Uint8Array, partial = false): boolean {
  const encoding = codeEncoding(bytes)
  if (
    binarySignatures.some((prefix) => startsWith(bytes, prefix)) ||
    ['GIF87a', 'GIF89a', '%PDF-', 'OggS', 'fLaC', 'ID3', 'RIFF'].some((tag) =>
      asciiAt(bytes, 0, tag)
    ) ||
    asciiAt(bytes, 4, 'ftyp') ||
    asciiAt(bytes, 257, 'ustar')
  )
    return true
  try {
    return decodeCode(bytes, encoding, true, partial).includes('\0')
  } catch {
    return true
  }
}
