import { describe, expect, it } from 'vitest'
import { validateKeep } from '@/ai/tools/CompactContextTool'
import { compactionThreshold } from '@/ai/agents/compactionThreshold'

describe('compact_context', () => {
  it('caps the configured threshold against the model window and preserves zero', () => {
    expect(compactionThreshold(undefined, 128_000)).toBe(96_000)
    expect(compactionThreshold(undefined, 1_000_000)).toBe(300_000)
    expect(compactionThreshold(450_000, 1_000_000)).toBe(450_000)
    expect(compactionThreshold(450_000)).toBe(450_000)
    expect(compactionThreshold(0, 128_000)).toBe(0)
  })

  it('accepts a trimmed directive and rejects invalid lines', () => {
    expect(validateKeep('  Preserve the checkpoint  ')).toBe('Preserve the checkpoint')
    for (const invalid of ['', 'a\nb', 'x'.repeat(1001), 42])
      expect(() => validateKeep(invalid)).toThrow()
  })
})
