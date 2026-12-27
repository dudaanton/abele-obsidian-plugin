import { Platform } from 'obsidian'
/** Single-hop adapters. Obsidian requestUrl follows redirects with Authorization unchanged. */
import { toBase64 } from '@/secrets/crypto'
import type {
  HttpRequest as RequestUrlParam,
  HttpResponse as RequestUrlResponse,
} from '@/forge/transport'

interface NativeHttp {
  request(
    options: Record<string, unknown>
  ): Promise<{ status: number; headers: Record<string, string>; data: unknown }>
}

export type NativeMultipartPart =
  | { type: 'string'; key: string; value: string }
  | { type: 'base64File'; key: string; value: string; fileName: string; contentType: string }

interface HopLimits {
  signal?: AbortSignal
  maxBytes?: number
  timeoutMs?: number
  exactBytes?: boolean
  nativeMultipart?: () => NativeMultipartPart[]
  ios?: boolean
}

export class NativeJsonBytesUnavailable extends Error {}

function checkSize(size: number, max = Infinity): void {
  if (size > max) throw new Error(`Response too large (limit ${max} bytes)`)
}

function response(
  status: number,
  headers: Record<string, string>,
  bytes: Uint8Array
): RequestUrlResponse {
  return {
    status,
    headers,
    get text() {
      return new TextDecoder().decode(bytes)
    },
    arrayBuffer: bytes.slice().buffer,
    get json() {
      return JSON.parse(this.text) as unknown
    },
  }
}

/** CapacitorHttp (not App.requestUrl) exposes the native redirect switch on iOS/Android. */
export async function nativeRequest(
  request: RequestUrlParam,
  bridge: NativeHttp,
  limits: HopLimits = {}
): Promise<RequestUrlResponse> {
  limits.signal?.throwIfAborted()
  const timeout = limits.timeoutMs || Infinity
  const readTimeout = limits.nativeMultipart ? timeout : Math.min(timeout, 60_000)
  const r = await bridge.request({
    url: request.url,
    method: request.method ?? 'GET',
    headers: {
      ...request.headers,
      ...(request.contentType ? { 'Content-Type': request.contentType } : {}),
    },
    // The native bridge serializes its arguments as JSON. Its file mode decodes
    // the encoded bytes before sending, preserving the caller's content type.
    ...(limits.nativeMultipart
      ? { data: limits.nativeMultipart(), dataType: 'formData' }
      : request.body instanceof ArrayBuffer
        ? { data: toBase64(new Uint8Array(request.body)), dataType: 'file' }
        : { data: request.body }),
    responseType: 'arraybuffer',
    disableRedirects: true,
    // Capacitor on iOS uses connectTimeout as the single URLRequest timeout.
    connectTimeout: limits.nativeMultipart && limits.ios ? readTimeout : Math.min(timeout, 30_000),
    readTimeout,
  })
  limits.signal?.throwIfAborted()
  const declared = Object.entries(r.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'content-length'
  )?.[1]
  // Android returns error text directly even when arraybuffer was requested.
  // Multipart callers interpret errors from the status and do not consume the body.
  if (limits.nativeMultipart && r.status >= 300)
    return response(r.status, r.headers ?? {}, new Uint8Array())
  checkSize(Number(declared), limits.maxBytes)
  // CapacitorHttp decodes application/json itself on iOS even when arraybuffer was requested.
  const type =
    Object.entries(r.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ??
    ''
  if (type.toLowerCase().includes('json')) {
    if (limits.exactBytes && r.status >= 200 && r.status < 300)
      throw new NativeJsonBytesUnavailable(
        'The native HTTP bridge did not return the original JSON bytes.'
      )
    return response(r.status, r.headers ?? {}, new TextEncoder().encode(JSON.stringify(r.data)))
  }
  if (r.data !== undefined && r.data !== null && typeof r.data !== 'string') {
    throw new Error('Native HTTP returned an unsupported binary response.')
  }
  const encoded = (r.data as string | undefined) ?? ''
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0
  checkSize(Math.floor((encoded.length * 3) / 4) - padding, limits.maxBytes)
  const binary = atob(encoded)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return response(r.status, r.headers ?? {}, bytes)
}

function nodeBuiltin(name: string): unknown {
  const hostRequire = (window as typeof window & { require?: (name: string) => unknown }).require
  // Prefer the actual desktop host. Obsidian's emulated-mobile plugin loader displays an
  // error Notice before returning null; invoking it first floods the code view with overlays.
  if (hostRequire) return hostRequire(name)
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Runtime-only Node adapter; static imports break mobile.
  return require(name)
}

/**
 * What the desktop adapter calls itself. Node HTTP, unlike a browser or the phone's native HTTP,
 * sends no User-Agent at all, and GitHub refuses every such request with a 403.
 */
const USER_AGENT = 'Abele-Obsidian-Plugin (+https://github.com/dudaanton/abele-obsidian-plugin)'

/** Node HTTP does not follow redirects; keep this request bound to its exact URL. */
function desktopRequest(request: RequestUrlParam, limits: HopLimits): Promise<RequestUrlResponse> {
  return new Promise((resolve, reject) => {
    limits.signal?.throwIfAborted()
    const url = new URL(request.url)
    const headers = { ...request.headers }
    if (!Object.keys(headers).some((name) => name.toLowerCase() === 'user-agent'))
      headers['User-Agent'] = USER_AGENT
    // Runtime-only Node adapter: importing it statically breaks mobile plugin loading.
    const protocol = url.protocol === 'https:' ? 'https' : 'http'
    const http = nodeBuiltin(protocol) as typeof import('node:http')
    // Obsidian's module loader returns null for Node built-ins during desktop phone emulation;
    // the host window still has Node. A real phone never takes this desktop adapter.
    if (!http?.request) {
      reject(new Error('Node HTTP is unavailable.'))
      return
    }
    const call = http.request(url, { method: request.method ?? 'GET', headers }, (r) => {
      if (Number(r.headers['content-length']) > (limits.maxBytes ?? Infinity)) {
        call.destroy(new Error(`Response too large (limit ${limits.maxBytes} bytes)`))
        return
      }
      const chunks: Uint8Array[] = []
      let length = 0
      r.on('data', (chunk: Uint8Array) => {
        chunks.push(chunk)
        length += chunk.length
        if (length > (limits.maxBytes ?? Infinity)) {
          call.destroy(new Error(`Response too large (limit ${limits.maxBytes} bytes)`))
          return
        }
      })
      r.on('error', reject)
      r.on('end', () => {
        const bytes = new Uint8Array(length)
        let at = 0
        for (const chunk of chunks) {
          bytes.set(chunk, at)
          at += chunk.length
        }
        const headers = Object.fromEntries(
          Object.entries(r.headers)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)])
        )
        try {
          const encoding = headers['content-encoding']?.toLowerCase().trim()
          let decoded = bytes
          if (encoding && encoding !== 'identity') {
            const zlib = nodeBuiltin('zlib') as typeof import('node:zlib')
            for (const method of encoding
              .split(',')
              .map((s) => s.trim())
              .reverse()) {
              if (method === 'gzip' || method === 'x-gzip')
                decoded = new Uint8Array(
                  zlib.gunzipSync(
                    decoded,
                    limits.maxBytes ? { maxOutputLength: limits.maxBytes } : undefined
                  )
                )
              else if (method === 'deflate')
                decoded = new Uint8Array(
                  zlib.inflateSync(
                    decoded,
                    limits.maxBytes ? { maxOutputLength: limits.maxBytes } : undefined
                  )
                )
              else if (method === 'br')
                decoded = new Uint8Array(
                  zlib.brotliDecompressSync(
                    decoded,
                    limits.maxBytes ? { maxOutputLength: limits.maxBytes } : undefined
                  )
                )
              else if (method !== 'identity') throw new Error('Unsupported HTTP content encoding.')
            }
          }
          resolve(response(r.statusCode ?? 0, headers, decoded))
        } catch (error) {
          reject(error instanceof Error ? error : new Error('Could not decode the HTTP response.'))
        }
      })
    })
    const abort = () => call.destroy(new Error('Request aborted'))
    limits.signal?.addEventListener('abort', abort, { once: true })
    call.once('close', () => limits.signal?.removeEventListener('abort', abort))
    call.setTimeout(
      limits.nativeMultipart
        ? limits.timeoutMs || 0
        : Math.min(limits.timeoutMs || Infinity, 60_000),
      () => call.destroy(new Error('Request timed out'))
    )
    call.on('error', reject)
    if (request.body !== undefined)
      call.write(typeof request.body === 'string' ? request.body : new Uint8Array(request.body))
    call.end()
  })
}

export function singleHopRequest(
  request: RequestUrlParam,
  limits: HopLimits = {}
): Promise<RequestUrlResponse> {
  const bridge = (
    window as typeof window & {
      Capacitor?: {
        isNativePlatform?(): boolean
        getPlatform?(): string
        Plugins?: { CapacitorHttp?: NativeHttp }
      }
    }
  ).Capacitor
  if (bridge?.isNativePlatform?.()) {
    if (bridge.Plugins?.CapacitorHttp)
      return nativeRequest(request, bridge.Plugins.CapacitorHttp, {
        ...limits,
        ios: bridge.getPlatform?.() === 'ios',
      })
    return Promise.reject(new Error('A redirect-controlled native HTTP transport is unavailable.'))
  }
  if (!Platform.isMobile && typeof require === 'function') return desktopRequest(request, limits)
  // Never fall back to the unsafe auto-redirecting transport if a native bridge is absent.
  return Promise.reject(new Error('A redirect-controlled HTTP transport is unavailable.'))
}
