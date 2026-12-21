import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { encodeRewriteCopy, identifyRewriteText } from '@/ai/chatRewriteIdentity'

it('yields during a 63 MB rewrite hash and records exact UTF-8 identities', async () => {
  const original = 'x'.repeat(128 * 1024 - 1) + '🌱' + 'x'.repeat(63_000_000 - 128 * 1024 - 3)
  const target = original + '\nSample result\n'
  const NativeChannel = MessageChannel
  const posted = vi.fn()
  let time = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (time += 8))
  vi.stubGlobal(
    'MessageChannel',
    class extends NativeChannel {
      constructor() {
        super()
        const post = this.port2.postMessage.bind(this.port2)
        this.port2.postMessage = (message) => {
          posted()
          post(message)
        }
      }
    }
  )
  const copy = await encodeRewriteCopy('Sample.abchat', original, target).finally(() => {
    vi.unstubAllGlobals()
    clock.mockRestore()
  })
  // Force the scheduler to yield after each chunk, independent of host timer ordering.
  expect(posted.mock.calls.length).toBeGreaterThanOrEqual(Math.ceil(original.length / (128 * 1024)))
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
