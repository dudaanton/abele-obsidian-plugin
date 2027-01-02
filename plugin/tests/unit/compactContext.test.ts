import { describe, expect, it } from 'vitest'
import { validateKeep } from '@/ai/tools/CompactContextTool'

describe('compact_context', () => {
  it('accepts a trimmed directive and rejects invalid lines', () => {
    expect(validateKeep('  Preserve the checkpoint  ')).toBe('Preserve the checkpoint')
    for (const invalid of ['', 'a\nb', 'x'.repeat(1001), 42])
      expect(() => validateKeep(invalid)).toThrow()
  })
})
