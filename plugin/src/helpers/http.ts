import { requestUrl, type RequestUrlParam, type RequestUrlResponse } from 'obsidian'
import { desktopTransport, getDesktopNet, type RequestTransport } from './netTransport'
import type { RequestKeyConsent } from '@/secrets/destinations'
import {
  NativeJsonBytesUnavailable,
  singleHopRequest,
  type NativeMultipartPart,
} from '@/github/transport'

export interface NetworkRequest extends RequestUrlParam {
  /** Values substituted into arbitrary headers, URL or body. Never included in errors. */
  secretValues?: string[]
  maxRedirects?: number
  /** Zero disables the total deadline; omitted uses the normal network default. */
  timeoutMs?: number
  signal?: AbortSignal
  keyConsent?: RequestKeyConsent
  /** Credential-bearing downloads need redirect control on every platform. */
  requireManualRedirects?: boolean
  /** Inspect each hop and return the redirect itself before leaving the original origin. */
  sameOriginRedirects?: boolean
  maxBytes?: number
  /** Capacitor form entries for a multipart body already serialized for desktop. */
  nativeMultipart?: () => NativeMultipartPart[]
}

export const DEFAULT_TIMEOUT_MS = 30_000
export const DEFAULT_MAX_BYTES = 20 * 1024 * 1024

/** A deadline even for platform operations that cannot be cancelled. Never includes URL keys. */
export function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  onTimeout?: () => void,
  backgroundActive?: () => boolean
): Promise<T> {
  let timer: number
  let due = Date.now() + ms
  const expiry = new Promise<never>((_, reject) => {
    const expire = () => {
      const lateMs = Date.now() - due
      if (backgroundActive?.() && lateMs >= 1000) {
        // HTTP has no in-band ping. Keep the pending receive alive for a fresh event-loop
        // window so buffered headers/chunks can settle before a throttled timer cancels it.
        console.debug('[Abele network] delayed deadline: receive grace', { lateMs })
        due = Date.now() + 1500
        timer = window.setTimeout(expire, 1500)
        return
      }
      reject(new Error(`Request timed out after ${Math.round(ms / 1000)}s`))
      onTimeout?.()
    }
    timer = window.setTimeout(expire, ms)
  })
  return Promise.race([work, expiry]).finally(() => window.clearTimeout(timer))
}

function checkSize(answer: RequestUrlResponse, max: number): void {
  const declared = Number(headerValue(answer.headers, 'content-length'))
  const actual =
    answer.arrayBuffer?.byteLength ?? new TextEncoder().encode(answer.text ?? '').length
  if (declared > max || actual > max) throw new Error(`Response too large (limit ${max} bytes)`)
}

/** Read browser-fetch bodies incrementally rather than buffering an unbounded error page. */
export async function readTextLimited(
  response: Response,
  max: number,
  onBytes?: () => void
): Promise<string> {
  if (!response.body) {
    const text = await response.text()
    if (new TextEncoder().encode(text).length > max) throw new Error('Response too large')
    return text
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      onBytes?.()
      size += value.byteLength
      if (size > max) throw new Error('Response too large')
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

let requestGuard: ((request: RequestUrlParam, consent?: RequestKeyConsent) => string[]) | undefined
export function setRequestGuard(guard: typeof requestGuard): void {
  requestGuard = guard
}
export function checkRequest(request: RequestUrlParam, consent?: RequestKeyConsent): string[] {
  return requestGuard?.(request, consent) ?? []
}

let transportOverride: RequestTransport | undefined
export function setRequestTransport(transport: RequestTransport | undefined): void {
  transportOverride = transport
}
const redirects = new Set([301, 302, 303, 307, 308])
const credentialHeader =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token|x-subscription-token)$/i
export function headerValue(
  headers: Record<string, string> | undefined,
  name: string
): string | undefined {
  return Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1]
}

export interface TextResponse {
  status: number
  headers: Record<string, string>
  text: string
}

/** Domain adapters interpret status themselves; transport/guard failures still propagate. */
export async function requestText(
  options: NetworkRequest,
  lowercaseHeaders = false
): Promise<TextResponse> {
  const response = await request({ ...options, throw: false })
  const headers = response.headers ?? {}
  let text = ''
  try {
    text = response.text
  } catch {
    // A non-text body does not erase the HTTP status.
  }
  return {
    status: response.status,
    headers: lowercaseHeaders
      ? Object.fromEntries(
          Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])
        )
      : headers,
    text,
  }
}

/**
 * Desktop: follow redirects explicitly, dropping keys on a change of origin.
 * Mobile: downloads carrying saved keys use the single-hop native bridge.
 */
export async function request(options: NetworkRequest): Promise<RequestUrlResponse> {
  const { keyConsent, ...requestOptions } = options
  const carried = checkRequest(requestOptions, keyConsent)
  const controller = new AbortController()
  options.signal?.throwIfAborted()
  const abort = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', abort, { once: true })
  const ms =
    typeof options.timeoutMs === 'number' &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs >= 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS
  const values = [...(options.secretValues ?? []), ...carried]
  for (const [name, value] of Object.entries(options.headers ?? {}))
    if (credentialHeader.test(name)) values.push(value, value.replace(/^(Bearer|Basic)\s+/i, ''))
  try {
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Request aborted')), {
        once: true,
      })
    })
    const work = sendRequest(
      { ...requestOptions, timeoutMs: ms, secretValues: values },
      controller.signal
    )
    const pending = Promise.race([work, cancelled])
    return await (ms === 0 ? pending : withDeadline(pending, ms, () => controller.abort()))
  } catch (error) {
    if (!values.some(Boolean)) throw error
    const redact = (text: string) => {
      for (const value of [...values].sort((a, b) => b.length - a.length))
        if (value) text = text.split(value).join('[saved key]')
      return text
    }
    const safe = new Error(
      redact(error instanceof Error ? error.message : 'Network request failed')
    )
    if (error instanceof Error) safe.name = redact(error.name)
    throw safe
  } finally {
    options.signal?.removeEventListener('abort', abort)
  }
}

async function sendRequest(
  options: NetworkRequest,
  signal: AbortSignal
): Promise<RequestUrlResponse> {
  const {
    secretValues = [],
    maxRedirects = 5,
    signal: _signal,
    maxBytes = DEFAULT_MAX_BYTES,
    requireManualRedirects,
    sameOriginRedirects,
    nativeMultipart,
    timeoutMs,
    ...params
  } = options
  const net = getDesktopNet()
  const send =
    transportOverride ??
    (net
      ? desktopTransport(net, maxBytes, signal)
      : requireManualRedirects || sameOriginRedirects
        ? (request) =>
            singleHopRequest(request, {
              maxBytes,
              signal,
              timeoutMs,
              exactBytes: !!requireManualRedirects,
              nativeMultipart,
            })
        : null)
  if (!send) {
    const answer = await requestUrl(params)
    checkSize(answer, maxBytes)
    return answer
  }
  const values = [...secretValues]
  for (const [name, value] of Object.entries(params.headers ?? {})) {
    if (credentialHeader.test(name)) values.push(value, value.replace(/^(Bearer|Basic)\s+/i, ''))
  }
  const containsKey = (text: string) => {
    let decoded = text
    try {
      decoded = decodeURIComponent(text)
    } catch {
      /* Malformed escapes are not decoded. */
    }
    return values.some((value) => value && (text.includes(value) || decoded.includes(value)))
  }
  let current = { ...params, headers: { ...params.headers }, throw: false }
  for (let hop = 0; ; hop++) {
    signal.throwIfAborted()
    let answer: RequestUrlResponse
    try {
      answer = await send(current)
    } catch (error) {
      if (!(error instanceof NativeJsonBytesUnavailable)) throw error
      if (hop !== 0 || (current.method ?? 'GET').toUpperCase() !== 'GET' || current.body)
        throw error
      return exactJsonGet(current, maxBytes, signal)
    }
    signal.throwIfAborted()
    checkSize(answer, maxBytes)
    const location = headerValue(answer.headers, 'location')
    if (!redirects.has(answer.status) || !location) {
      if (params.throw !== false && answer.status >= 400)
        throw new Error(`Request failed: HTTP ${answer.status}`)
      return answer
    }
    if (hop >= maxRedirects) throw new Error('Too many network redirects')
    const next = new URL(location, current.url)
    if (!['https:', 'http:'].includes(next.protocol) || next.username || next.password)
      throw new Error('Invalid network redirect')
    const changed = next.origin !== new URL(current.url).origin
    if (changed && sameOriginRedirects) return answer
    const method = (current.method ?? 'GET').toUpperCase()
    const toGet =
      (answer.status === 303 && method !== 'HEAD') ||
      ([301, 302].includes(answer.status) && method === 'POST')
    const body = toGet ? undefined : current.body
    const headers = { ...current.headers }
    if (toGet)
      for (const name of Object.keys(headers))
        if (/^content-(type|length)$/i.test(name)) delete headers[name]
    if (changed) {
      for (const [name, value] of Object.entries(headers))
        if (credentialHeader.test(name) || containsKey(value)) delete headers[name]
      if (containsKey(next.href)) throw new Error('A redirect cannot carry a key in its address')
      const bodyText = typeof body === 'string' ? body : body ? new TextDecoder().decode(body) : ''
      if (containsKey(bodyText)) throw new Error('A redirect cannot carry a key in its body')
    }
    current = {
      ...current,
      url: next.href,
      method: toGet ? 'GET' : current.method,
      headers,
      body,
      contentType: toGet ? undefined : current.contentType,
    }
  }
}

async function exactJsonGet(
  request: RequestUrlParam,
  maxBytes: number,
  signal: AbortSignal
): Promise<RequestUrlResponse> {
  // Fetch silently drops forbidden request headers. A retry without them can return
  // a different document, even when both requests succeed.
  const forbidden =
    /^(?:accept-charset|accept-encoding|access-control-request-(?:headers|method)|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via|proxy-.*|sec-.*)$/i
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const overridesMethod = /^x-(?:http-method-override|http-method|method-override)$/i.test(name)
    if (
      forbidden.test(name) ||
      (overridesMethod &&
        value.split(',').some((method) => /^(?:CONNECT|TRACE|TRACK)$/i.test(method.trim())))
    )
      throw new NativeJsonBytesUnavailable(
        `Could not read the original JSON bytes: the browser retry cannot preserve the ${name} header.`
      )
  }
  let response: Response
  try {
    // The browser can reject a redirect before forwarding credentials.
    response = await window.fetch(request.url, {
      headers: request.headers,
      redirect: 'error',
      credentials: 'omit',
      signal,
    })
  } catch {
    signal.throwIfAborted()
    throw new NativeJsonBytesUnavailable(
      'Could not read the original JSON bytes without following redirects.'
    )
  }
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > maxBytes)
      throw new Error(`Response too large (limit ${maxBytes} bytes)`)
    while (reader) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw new Error(`Response too large (limit ${maxBytes} bytes)`)
      chunks.push(value)
    }
    signal.throwIfAborted()
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    const arrayBuffer = bytes.buffer
    const headers: Record<string, string> = {}
    response.headers.forEach((value, name) => {
      headers[name] = value
    })
    return {
      status: response.status,
      headers,
      arrayBuffer,
      get text() {
        return new TextDecoder().decode(arrayBuffer)
      },
      get json() {
        return JSON.parse(this.text) as unknown
      },
    }
  } finally {
    void reader?.cancel().catch(() => {})
  }
}
