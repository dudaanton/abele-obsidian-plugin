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

it('extends a chunked checkpoint without copying the transcript into the journal', async () => {
  const { chatPrefix, matchesPrefix, appendCopy } = await import('@/ai/chatRewriteIdentity')
  const original = 'a'.repeat(128 * 1024 - 1) + '🌱' + '\ufeff' + 'b'.repeat(500000) + '\n'
  const extra = 'Sample reply\n'
  const prior = await chatPrefix(original)
  const next = await chatPrefix(extra, prior)
  expect(matchesPrefix(original, prior)).toBe(true)
  expect(matchesPrefix(original.replace('b', 'c'), prior)).toBe(false)
  expect(matchesPrefix(original + extra, next)).toBe(true)
  const copy = appendCopy('Sample.abchat', prior, next)
  expect(Math.max(...copy.body.map((part) => part.length))).toBeLessThan(150000)
  expect(copy.raw).toBe((await encodeRewriteCopy('Sample.abchat', original, original + extra)).raw)
})

it('uses the parsed image as one checkpoint part even across chunk boundaries', async () => {
  const { chatPrefix, matchesPrefix } = await import('@/ai/chatRewriteIdentity')
  const url = 'data:image/png;base64,' + 'A'.repeat(450000)
  const text = JSON.stringify({ content: [{ type: 'image_url', image_url: { url } }] }) + '\n'
  const prefix = await chatPrefix(text, undefined, new Map([[url, url]]))
  expect(prefix.parts.includes(url)).toBe(true)
  expect(matchesPrefix(text, prefix)).toBe(true)
})
