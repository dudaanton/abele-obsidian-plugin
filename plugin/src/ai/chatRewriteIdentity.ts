import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { finishChatWorkCooperatively } from './ChatLog'

const chunkSize = 128 * 1024
const marker = 'abele-rewrite-v1 '
interface Identity {
  chars: number
  bytes: number
  hash: string
}
interface DigestState {
  state: ReturnType<typeof sha256.create>
  bytes: number
}

function* encodedChunks(text: string): Generator<Uint8Array> {
  const encoder = new TextEncoder()
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + chunkSize, text.length)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end++
    yield encoder.encode(text.slice(start, end))
    start = end
  }
}

function* update(hash: ReturnType<typeof sha256.create>, text: string): Generator<void, number> {
  let bytes = 0
  for (const chunk of encodedChunks(text)) {
    hash.update(chunk)
    bytes += chunk.length
    yield
  }
  return bytes
}

function* prefix(text: string, value: string): Generator<void, boolean> {
  if (value.length > text.length) return false
  for (let start = 0; start < value.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, value.length)
    if (text.slice(start, end) !== value.slice(start, end)) return false
    yield
  }
  return true
}

function run<T>(length: number, work: Generator<void, T>): Promise<T> {
  if (length > chunkSize) return finishChatWorkCooperatively(work)
  let step = work.next()
  while (!step.done) step = work.next()
  return Promise.resolve(step.value)
}

export function exactRewriteText(a: string, b: string): Promise<boolean> {
  return a.length === b.length ? run(a.length, prefix(a, b)) : Promise.resolve(false)
}

// Keep independent chunks for the locked comparison. A slice would pin the entire
// two-byte source even when almost every chunk consists of ASCII image data.
export interface ChatPrefix extends DigestState {
  chars: number
  parts: string[]
}

// A screenshot already has a stable owner in the model history. Reuse its
// exact URL when it appears verbatim, keeping the surrounding JSON independent.
function* prefixParts(text: string, images?: ReadonlyMap<string, string>) {
  let offset = 0
  if (images?.size) {
    for (let at = text.indexOf('"data:image/'); at !== -1; at = text.indexOf('"data:image/', at)) {
      const start = at + 1
      at = text.indexOf('"', start)
      if (at === -1) break
      const url = images.get(text.slice(start, at))
      if (url) {
        yield* encodedChunks(text.slice(offset, start))
        yield url
        offset = at
      }
    }
  }
  yield* encodedChunks(text.slice(offset))
}

export function chatPrefix(
  text: string,
  previous?: ChatPrefix,
  images?: ReadonlyMap<string, string>
) {
  function* build() {
    const state = previous?.state.clone() ?? sha256.create()
    const parts = previous?.parts.slice() ?? []
    let bytes = previous?.bytes ?? 0
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
    let offset = 0
    for (const chunk of prefixParts(text, images)) {
      if (typeof chunk === 'string') {
        bytes += yield* update(state, chunk)
        parts.push(chunk)
        offset += chunk.length
        continue
      }
      const part = decoder.decode(chunk)
      if (part !== text.slice(offset, offset + part.length))
        throw new Error('Invalid Unicode in chat checkpoint')
      offset += part.length
      state.update(chunk)
      bytes += chunk.length
      parts.push(part)
      yield
    }
    return { state, parts, bytes, chars: (previous?.chars ?? 0) + text.length }
  }
  return run(text.length, build())
}

export function matchesPrefix(text: string, prefix: ChatPrefix) {
  if (text.length !== prefix.chars) return false
  let offset = 0
  for (const part of prefix.parts) {
    if (text.slice(offset, offset + part.length) !== part) return false
    offset += part.length
  }
  return true
}

export function appendCopy(path: string, prior: ChatPrefix, next: ChatPrefix): RewriteCopy {
  const identity = ({ chars, bytes, state }: ChatPrefix) => ({
    chars,
    bytes,
    hash: bytesToHex(state.clone().digest()),
  })
  const header = { path, shared: true, original: identity(prior), target: identity(next) }
  const preamble = marker + JSON.stringify(header) + '\n'
  return {
    ...header,
    preamble,
    body: next.parts,
    get raw() {
      return preamble + next.parts.join('')
    },
    get originalText() {
      return prior.parts.join('')
    },
    get targetText() {
      return next.parts.join('')
    },
  }
}

export function encodeRewriteCopy(path: string, original: string, target: string) {
  function* encode() {
    // Appends implemented through a protected rewrite share their entire old prefix.
    const last = original.charCodeAt(original.length - 1)
    const shared = !(last >= 0xd800 && last <= 0xdbff) && (yield* prefix(target, original))
    const suffix = shared ? target.slice(original.length) : target
    const priorHash = sha256.create()
    const priorBytes = yield* update(priorHash, original)
    const targetHash = shared ? priorHash.clone() : sha256.create()
    const targetBytes = (shared ? priorBytes : 0) + (yield* update(targetHash, suffix))
    const header = {
      path,
      shared,
      original: { chars: original.length, bytes: priorBytes, hash: bytesToHex(priorHash.digest()) },
      target: {
        chars: target.length,
        bytes: targetBytes,
        hash: bytesToHex(targetHash.clone().digest()),
      },
    }
    const preamble = marker + JSON.stringify(header) + '\n'
    const body = shared ? [target] : [original, target]
    return {
      preamble,
      body,
      get raw() {
        return preamble + original + suffix
      },
      ...header,
      originalText: original,
      targetText: target,
    }
  }
  return run(original.length + target.length, encode())
}

export async function decodeRewriteCopy(raw: string, path: string) {
  if (!raw.startsWith(marker)) return undefined
  const end = raw.slice(0, 4097).indexOf('\n')
  if (end < 0) return null
  try {
    const header = JSON.parse(raw.slice(marker.length, end)) as {
      path: string
      shared: boolean
      original: Identity
      target: Identity
    }
    if (header.path !== path || typeof header.shared !== 'boolean') return null
    const start = end + 1
    const split = start + header.original.chars
    const storedTargetLength = header.target.chars - (header.shared ? header.original.chars : 0)
    if (
      !Number.isSafeInteger(split) ||
      split < start ||
      storedTargetLength < 0 ||
      split + storedTargetLength !== raw.length
    )
      return null
    const original = raw.slice(start, split)
    const target = header.shared ? original + raw.slice(split) : raw.slice(split)
    const encoded = await encodeRewriteCopy(path, original, target)
    for (const key of ['original', 'target'] as const) {
      if (encoded[key].hash !== header[key].hash || encoded[key].bytes !== header[key].bytes)
        return null
    }
    return encoded
  } catch {
    return null
  }
}

export type RewriteCopy = Awaited<ReturnType<typeof encodeRewriteCopy>>

export function identifyRewriteText(copy: RewriteCopy, current: string) {
  function* identify(): Generator<void, 'complete' | 'torn' | 'unknown'> {
    for (const identity of [copy.original, copy.target]) {
      if (current.length === identity.chars) {
        const hash = sha256.create()
        const bytes = yield* update(hash, current)
        if (bytes === identity.bytes && bytesToHex(hash.digest()) === identity.hash)
          return 'complete'
      }
    }
    for (const text of [copy.originalText, copy.targetText])
      if (current.length < text.length && (yield* prefix(text, current))) return 'torn'
    return 'unknown'
  }
  return run(current.length, identify())
}

/** UTF-8 decoding can replace a final partial character. Check those bytes directly. */
export function identifyRewriteBytes(copy: RewriteCopy, current: Uint8Array) {
  function* identify(): Generator<void, 'complete' | 'torn' | 'unknown'> {
    if ([copy.original.bytes, copy.target.bytes].includes(current.length)) {
      const hash = sha256.create()
      for (let start = 0; start < current.length; start += chunkSize) {
        hash.update(current.subarray(start, start + chunkSize))
        yield
      }
      const digest = bytesToHex(hash.digest())
      if (
        [copy.original, copy.target].some(
          ({ bytes, hash }) => bytes === current.length && hash === digest
        )
      )
        return 'complete'
    }
    for (const [identity, text] of [
      [copy.original, copy.originalText],
      [copy.target, copy.targetText],
    ] as const) {
      if (current.length >= identity.bytes) continue
      let offset = 0
      for (const chunk of encodedChunks(text)) {
        const remaining = current.length - offset
        if (!chunk.subarray(0, remaining).every((byte, i) => byte === current[offset + i])) break
        offset += Math.min(chunk.length, remaining)
        if (offset === current.length) return 'torn'
        yield
      }
    }
    return 'unknown'
  }
  return run(current.length, identify())
}
