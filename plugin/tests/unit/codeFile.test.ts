import { describe, expect, it } from 'vitest'
import { codeEncoding, decodeCode, codeKind } from '@/views/codeFile'
import { installCodeFallback } from '@/views/codeFallback'

describe('code file bytes', () => {
  it.each(['ID3 = 1', 'RIFF = 1', 'GIF87a = 1', '%PDF- notes', 'MZ = 1'])(
    'keeps valid UTF-8 text with a signature-like prefix editable: %s',
    (text) => expect(codeKind(new TextEncoder().encode(text))).toBe('text')
  )
  it('distinguishes binaries, unsupported encodings and a truncated UTF-8 sample', () => {
    expect(codeKind(new Uint8Array([0x61, 0]))).toBe('binary')
    expect(codeKind(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe('binary')
    expect(codeKind(new Uint8Array([0xc3, 0x28]))).toBe('encoding')
    expect(codeKind(new Uint8Array([0x61, 0xc3]), true)).toBe('text')
    const utf16 = new Uint8Array([0xff, 0xfe, 0x61, 0])
    expect(codeKind(utf16)).toBe('encoding')
    expect(decodeCode(utf16, codeEncoding(utf16))).toBe('a')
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
