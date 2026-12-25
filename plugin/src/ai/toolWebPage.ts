import type { ChatMessage } from './types'

// Only the built-in executor can attach navigation metadata to its result.
export const toolWebPages = new WeakMap<object, NonNullable<ChatMessage['toolWebPage']>>()

export const PRIVATE_FIELD = /secret|token|key|header|auth|pass|signature|credential|cookie/i

export function webAddress(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 8192 || !/^https?:\/\//i.test(value)) return
  try {
    const url = new URL(value)
    if (url.username || url.password) return
    // Keep sensitive URLs in the call details. A redacted destination must not be followed.
    if (/[<>{}*]|%3c|%7b/i.test(value)) return
    const fragment = new URLSearchParams(url.hash.slice(1))
    if ([...url.searchParams.keys(), ...fragment.keys()].some((key) => PRIVATE_FIELD.test(key)))
      return
    return url
  } catch {
    return
  }
}
