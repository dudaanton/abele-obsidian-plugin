import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { encodeRewriteCopy, identifyRewriteText } from '@/ai/chatRewriteIdentity'

it('yields during a 63 MB rewrite hash and records exact UTF-8 identities', async () => {
  const original = 'x'.repeat(128 * 1024 - 1) + '🌱' + 'x'.repeat(63_000_000 - 128 * 1024 - 3)
  const target = original + '\nSample result\n'
  let finished = false
  const pending = encodeRewriteCopy('Sample.abchat', original, target).then((copy) => {
    finished = true
    return copy
  })
  await delay(0)
  expect(finished).toBe(false)
  const copy = await pending
  for (const [identity, text] of [
    [copy.original, original],
    [copy.target, target],
  ] as const) {
    expect(identity.bytes).toBe(Buffer.byteLength(text))
    expect(identity.hash).toBe(createHash('sha256').update(text).digest('hex'))
  }
  expect(copy.original.bytes).toBe(63_000_000)
  expect(copy.raw.length).toBeLessThan(target.length + 4096)
})

it('recognizes a complete target even when it is a strict prefix of the original', async () => {
  const copy = await encodeRewriteCopy('Sample.abchat', 'first\nold\n', 'first\n')
  expect(await identifyRewriteText(copy, copy.targetText)).toBe('complete')
  expect(await identifyRewriteText(copy, 'fir')).toBe('torn')
})
