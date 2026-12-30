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

export function codeKind(bytes: Uint8Array, partial = false): 'binary' | 'encoding' | 'text' {
  const encoding = codeEncoding(bytes)
  const signature =
    binarySignatures.some((prefix) => startsWith(bytes, prefix)) ||
    ['GIF87a', 'GIF89a', '%PDF-', 'OggS', 'fLaC', 'ID3', 'RIFF'].some((tag) =>
      asciiAt(bytes, 0, tag)
    ) ||
    asciiAt(bytes, 4, 'ftyp') ||
    asciiAt(bytes, 257, 'ustar')
  try {
    const text = decodeCode(bytes, encoding, true, partial)
    if (text.includes('\0')) return 'binary'
    if (signature) {
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127)
          return 'binary'
      }
    }
    return encoding === 'utf16le' || encoding === 'utf16be' ? 'encoding' : 'text'
  } catch {
    return signature ? 'binary' : 'encoding'
  }
}
