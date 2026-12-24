/**
 * The wire format of a settings transfer: what one QR code carries.
 *
 * A transfer is a blob cut into frames, each of which has to survive on its own — the reader
 * points a camera at a looping series and catches them in whatever order they happen to land,
 * misses some, and sees the same ones again on the next pass. So a frame says which transfer
 * it belongs to, where it sits, and whether it arrived intact.
 */
import { describe, it, expect } from 'vitest'
import { toFrames, toText, parseFrame, createReceiver, FRAME_PREFIX } from '@/transfer/frames'

const blob = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 7 + 11) % 256)

describe('cutting a blob into frames', () => {
  it('fits a small one into a single frame', () => {
    const frames = toFrames(blob(30), 'ABCD')

    expect(frames).toHaveLength(1)
    expect(frames[0].startsWith(`${FRAME_PREFIX}:ABCD:1/1:`)).toBe(true)
  })

  it('numbers the frames of a longer one from one', () => {
    const frames = toFrames(blob(4000), 'ABCD')

    expect(frames.length).toBeGreaterThan(1)
    expect(frames.map((f) => parseFrame(f)?.index)).toEqual(frames.map((_, i) => i + 1))
    expect(new Set(frames.map((f) => parseFrame(f)?.total))).toEqual(new Set([frames.length]))
  })

  /**
   * QR packs the 45 characters of its alphanumeric mode into 5.5 bits each, against 8 for
   * anything else — so a frame written in that alphabet is about a sixth shorter, which is a
   * whole code saved on a transfer of six. Base32 and the three separators are all inside it.
   */
  it('writes them in the alphabet QR encodes most densely', () => {
    const frames = toFrames(blob(2000), 'ABCD')

    for (const frame of frames) expect(frame).toMatch(/^[0-9A-Z$%*+\-./: ]+$/)
  })
})

describe('reading a frame', () => {
  it('rejects anything that is not one of ours', () => {
    expect(parseFrame('https://example.com')).toBeNull()
    expect(parseFrame('')).toBeNull()
    expect(parseFrame('ABL9:ABCD:1/1:AAAA')).toBeNull()
  })

  it('rejects one whose contents do not match its checksum', () => {
    const [frame] = toFrames(blob(50), 'ABCD')
    const damaged = frame.slice(0, -2) + (frame.endsWith('A') ? 'BB' : 'AA')

    expect(parseFrame(damaged)).toBeNull()
  })
})

describe('collecting a series', () => {
  it('puts the blob back together whatever order the frames arrive in', () => {
    const original = blob(3000)
    const frames = toFrames(original, 'ABCD')
    const receiver = createReceiver()

    for (const frame of [...frames].reverse()) receiver.accept(frame)

    expect(receiver.done).toBe(true)
    expect(receiver.assemble()).toEqual(original)
  })

  it('says what it is still waiting for', () => {
    const frames = toFrames(blob(3000), 'ABCD')
    const receiver = createReceiver()

    receiver.accept(frames[0])

    expect(receiver.done).toBe(false)
    expect(receiver.received).toBe(1)
    expect(receiver.total).toBe(frames.length)
    expect(receiver.missing).toEqual(frames.map((_, i) => i + 1).slice(1))
  })

  it('is unmoved by the same frame coming round again', () => {
    const frames = toFrames(blob(3000), 'ABCD')
    const receiver = createReceiver()

    receiver.accept(frames[0])
    receiver.accept(frames[0])

    expect(receiver.received).toBe(1)
  })

  it('ignores a frame from a different transfer rather than mixing the two', () => {
    const first = toFrames(blob(3000), 'ABCD')
    const second = toFrames(blob(3000), 'WXYZ')
    const receiver = createReceiver()

    receiver.accept(first[0])
    const taken = receiver.accept(second[1])

    expect(taken).toBe(false)
    expect(receiver.received).toBe(1)
  })

  /** Pointing the camera at a second transfer is how you correct a mistake, not an error. */
  it('starts over when a different transfer arrives with nothing of the first collected', () => {
    const first = toFrames(blob(3000), 'ABCD')
    const second = toFrames(blob(3000), 'WXYZ')
    const receiver = createReceiver()

    receiver.accept(first[0])
    receiver.reset()
    receiver.accept(second[0])

    expect(receiver.id).toBe('WXYZ')
    expect(receiver.received).toBe(1)
  })
})

/**
 * A transfer that is not going through a camera has no reason to be cut up: the frame size is
 * what a phone can read off a screen, and a message or a file does not care.
 */
describe('the whole transfer as one line', () => {
  it('holds a blob that would have taken many codes', () => {
    const original = blob(40_000)

    expect(toFrames(original, 'ABCD').length).toBeGreaterThan(50)
    expect(toText(original, 'ABCD').split('\n')).toHaveLength(1)
  })

  it('is read by the same receiver, which finds it whole', () => {
    const original = blob(40_000)
    const receiver = createReceiver()

    expect(receiver.accept(toText(original, 'ABCD'))).toBe(true)

    expect(receiver.done).toBe(true)
    expect(receiver.assemble()).toEqual(original)
  })

  it('replaces the codes already read when the whole of the same transfer arrives', () => {
    const original = blob(3000)
    for (const index of [0, 2]) {
      const receiver = createReceiver()
      receiver.accept(toFrames(original, 'ABCD')[index])

      expect(receiver.accept(toText(original, 'ABCD'))).toBe(true)
      expect(receiver.done).toBe(true)
      expect(receiver.assemble()).toEqual(original)
    }
  })

  it('leaves the codes already read alone when the whole of another transfer passes by', () => {
    const receiver = createReceiver()
    receiver.accept(toFrames(blob(3000), 'ABCD')[0])

    expect(receiver.accept(toText(blob(3000), 'WXYZ'))).toBe(false)
    expect(receiver.id).toBe('ABCD')
    expect(receiver.received).toBe(1)
  })

  it('says it is the first of one, so nothing waits for a second', () => {
    const parsed = parseFrame(toText(blob(9000), 'ABCD'))

    expect(parsed?.index).toBe(1)
    expect(parsed?.total).toBe(1)
  })

  it('is refused whole when it arrives cut short', () => {
    const text = toText(blob(9000), 'ABCD')

    expect(parseFrame(text.slice(0, 400) + text.slice(-8))).toBeNull()
  })
})
