import { describe, expect, it } from 'vitest'
import {
  codeEncoding,
  decodeCode,
  encodeCode,
  maybeBinary,
  restoreCodeLines,
} from '@/views/codeFile'
import { installCodeFallback } from '@/views/codeFallback'

describe('code file bytes', () => {
  it('distinguishes binary and broken UTF-8 from an incomplete sample of text', () => {
    expect(maybeBinary(new Uint8Array([0x61, 0]))).toBe(true)
    expect(maybeBinary(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe(true)
    expect(maybeBinary(new Uint8Array([0xc3, 0x28]))).toBe(true)
    expect(maybeBinary(new Uint8Array([0x61, 0xc3]), true)).toBe(false)
  })

  it.each(['utf16le', 'utf16be', 'utf8bom', 'utf8'] as const)(
    'round trips %s with its original line endings',
    (encoding) => {
      const text = 'sample 🎈\r\nnext\r\n'
      const bytes = encodeCode(text, encoding)
      expect(codeEncoding(bytes)).toBe(encoding)
      expect(maybeBinary(bytes)).toBe(false)
      expect(decodeCode(bytes, encoding)).toBe(text)
      expect(encodeCode(decodeCode(bytes, encoding), encoding)).toEqual(bytes)
    }
  )

  it('rejects malformed UTF-16 and embedded NULs in UTF-16 text', () => {
    expect(maybeBinary(new Uint8Array([0xff, 0xfe, 0x00, 0xd8]))).toBe(true)
    expect(maybeBinary(encodeCode('a\0b', 'utf16le'))).toBe(true)
  })

  it('preserves mixed line separators through an edit', () => {
    expect(restoreCodeLines('one\r\ntwo\nthree\r', 'first\ntwo\nthree\nfour\n')).toBe(
      'first\r\ntwo\nthree\rfour\r\n'
    )
  })
})

it('falls back at lookup time for unknown and empty extensions, and restores lookup', () => {
  const extensions: Record<string, string> = { md: 'markdown' }
  const lookup = (ext: string) => extensions[ext]
  const viewRegistry = { getTypeByExtension: lookup }
  const restore = installCodeFallback({ viewRegistry }, 'abele-code')
  expect(viewRegistry.getTypeByExtension('')).toBe('abele-code')
  expect(viewRegistry.getTypeByExtension('ps1')).toBe('abele-code')
  expect(viewRegistry.getTypeByExtension('constructor')).toBe('abele-code')
  expect(viewRegistry.getTypeByExtension('md')).toBe('markdown')
  extensions.ps1 = 'powershell'
  expect(viewRegistry.getTypeByExtension('ps1')).toBe('powershell')
  restore()
  expect(viewRegistry.getTypeByExtension).toBe(lookup)
})
