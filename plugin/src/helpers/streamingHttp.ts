import { getDesktopNet } from './netTransport'
import type { DesktopNet } from './netTransport'
import type { RequestUrlParam } from 'obsidian'

interface StreamResponse {
  status: number
  headers: Headers
  body: ReadableStream<Uint8Array> | null
}

export class HttpTransportError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message)
  }
}

const connectionError = () =>
  new HttpTransportError(
    'HTTP streaming could not connect. Check network access, CORS and redirects.',
    true
  )

export async function openBrowserHttpStream(
  fetcher: typeof fetch,
  request: RequestUrlParam,
  signal: AbortSignal
): Promise<StreamResponse> {
  let response: Response
  try {
    response = await fetcher(request.url, {
      method: request.method ?? 'GET',
      headers: request.headers,
      body: request.body,
      redirect: 'error',
      credentials: 'omit',
      signal,
    })
  } catch {
    signal.throwIfAborted()
    throw connectionError()
  }
  if (!response.body && response.status !== 204 && request.method !== 'HEAD')
    throw new HttpTransportError(
      'HTTP streaming response has no readable body on this device.',
      false
    )
  return response
}

function openDesktopHttpStream(
  net: DesktopNet,
  request: RequestUrlParam,
  signal: AbortSignal
): Promise<StreamResponse> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const req = net.request({
      url: request.url,
      method: request.method ?? 'GET',
      headers: request.headers ?? {},
      redirect: 'manual',
    })
    let response: ReadableStreamDefaultController<Uint8Array> | undefined
    let ended = false
    const finish = (error?: Error) => {
      if (ended) return
      ended = true
      signal.removeEventListener('abort', abort)
      if (error) {
        response?.error(error)
        reject(error)
        req.abort()
      } else {
        response?.close()
      }
    }
    const abort = () => finish(new Error('HTTP streaming was cancelled'))
    signal.addEventListener('abort', abort, { once: true })
    req.on('login', (_info, callback) => callback())
    req.on('error', () => finish(connectionError()))
    req.on('redirect', () =>
      finish(new HttpTransportError('Background HTTP redirects are refused.', false))
    )
    req.on('response', (incoming) => {
      if (ended) return
      incoming.pause()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          response = controller
          incoming.on('error', () => finish(connectionError()))
          incoming.on('end', () => finish())
          incoming.on('data', (chunk) => {
            if (ended) return
            controller.enqueue(new Uint8Array(chunk))
            if ((controller.desiredSize ?? 0) <= 0) incoming.pause()
          })
        },
        pull() {
          incoming.resume()
        },
        cancel() {
          response = undefined
          abort()
        },
      })
      const headers = new Headers()
      for (const [name, values] of Object.entries(incoming.headers))
        headers.set(name, Array.isArray(values) ? values.join(', ') : values)
      resolve({ status: incoming.statusCode, headers, body })
    })
    if (typeof request.body === 'string') req.write(request.body)
    else if (request.body) req.write(new Uint8Array(request.body))
    req.end()
  })
}

/** Callers check request and key consent immediately before each single hop. */
export function openHttpStream(request: RequestUrlParam, signal: AbortSignal) {
  const net = getDesktopNet()
  return net
    ? openDesktopHttpStream(net, request, signal)
    : openBrowserHttpStream((input, options) => fetch(input, options), request, signal)
}
