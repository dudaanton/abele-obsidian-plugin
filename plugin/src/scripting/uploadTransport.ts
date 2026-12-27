import { Platform } from 'obsidian'
import { readTextLimited } from '@/helpers/http'
import { browserUploadFetch, UploadError } from './uploadFiles'

export interface UploadRequest {
  url: string
  method: string
  length: number
  maxBytes: number
  signal: AbortSignal
  produce: (write: (bytes: Uint8Array) => Promise<void>) => Promise<void>
  beforeSend: () => { url: string; headers: Record<string, string> }
}
export interface UploadResponse {
  status: number
  headers: Record<string, string>
  text: string
}

export async function phoneUpload(request: UploadRequest): Promise<UploadResponse> {
  const fetcher = browserUploadFetch()
  const body = new Uint8Array(request.length)
  let at = 0
  await request.produce(async (bytes) => {
    body.set(bytes, at)
    at += bytes.length
  })
  const { url, headers } = request.beforeSend()
  const response = await fetcher(url, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (Number(response.headers.get('content-length')) > request.maxBytes) {
    await response.body?.cancel()
    throw new UploadError('RESPONSE_TOO_LARGE')
  }
  try {
    const text = await readTextLimited(response, request.maxBytes)
    return { status: response.status, headers: Object.fromEntries(response.headers), text }
  } catch (error) {
    if (error instanceof Error && error.message === 'Response too large')
      throw new UploadError('RESPONSE_TOO_LARGE')
    throw error
  }
}

// A single Node request has no redirect or retry policy. Wait for each write callback
// before reusing the file buffer, including when a slow peer fills the socket.
export async function desktopUpload(request: UploadRequest): Promise<UploadResponse> {
  if (Platform.isMobile) throw new UploadError('UPLOAD_UNSUPPORTED')
  const load = (window as Window & { require?: (name: string) => unknown }).require
  if (!load) throw new UploadError('UPLOAD_UNSUPPORTED')
  const url = new URL(request.url)
  let http: typeof import('node:http')
  let scheduleImmediate: typeof import('node:timers').setImmediate
  try {
    http = load(url.protocol === 'https:' ? 'https' : 'http') as typeof import('node:http')
    scheduleImmediate = (load('timers') as typeof import('node:timers')).setImmediate
  } catch {
    throw new UploadError('UPLOAD_UNSUPPORTED')
  }
  if (!http?.request) throw new UploadError('UPLOAD_UNSUPPORTED')
  const destination = request.beforeSend()
  const headers = { ...destination.headers, 'Content-Length': String(request.length) }
  const req = http.request(destination.url, {
    method: request.method,
    headers,
    signal: request.signal,
    agent: false,
  })
  let receivedHeaders = false
  let responseComplete = false
  let written = 0
  let rejectWrite: ((error: Error) => void) | undefined
  let failureTimer: number | undefined
  let stopSending: (error: Error) => void
  let abort: (() => void) | undefined
  const stopped = new Error('Upload stopped')
  const response = new Promise<UploadResponse>((resolve, reject) => {
    stopSending = (error) => {
      rejectWrite?.(stopped)
      // The write can fail before Node dispatches an already pending response.
      if (!receivedHeaders && failureTimer === undefined && !request.signal.aborted)
        failureTimer = window.setTimeout(() => reject(error), 50)
    }
    abort = () => {
      const reason: unknown = request.signal.reason
      reject(reason instanceof Error ? reason : new Error('Upload aborted', { cause: reason }))
      rejectWrite?.(stopped)
    }
    request.signal.addEventListener('abort', abort, { once: true })
    if (request.signal.aborted) abort()
    req.on('error', stopSending)
    req.once('close', () => stopSending(new UploadError('UPLOAD_FAILED')))
    req.once('response', (incoming) => {
      receivedHeaders = true
      window.clearTimeout(failureTimer)
      const headers: Record<string, string> = {}
      for (const [name, value] of Object.entries(incoming.headers))
        if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : value
      const decoder = new TextDecoder()
      let text = '',
        size = 0
      incoming.on('error', reject)
      incoming.on('aborted', () => reject(new UploadError('UPLOAD_FAILED')))
      incoming.on('data', (chunk: Uint8Array) => {
        size += chunk.length
        if (size > request.maxBytes) {
          reject(new UploadError('RESPONSE_TOO_LARGE'))
          incoming.destroy()
        } else text += decoder.decode(chunk, { stream: true })
      })
      incoming.on('end', () => {
        responseComplete = true
        const status = incoming.statusCode
        if (written < request.length && status >= 200 && status < 300)
          reject(new UploadError('UPLOAD_INCOMPLETE'))
        else resolve({ status, headers, text: text + decoder.decode() })
        if (written < request.length) req.destroy()
      })
      if (Number(headers['content-length']) > request.maxBytes) {
        reject(new UploadError('RESPONSE_TOO_LARGE'))
        incoming.destroy()
      }
    })
  })
  // Some receivers flush their headers before consuming the request. Only an
  // ended response can interrupt the producer and still supply a final status.
  const sending = request
    .produce(async (bytes) => {
      // A write callback can run in the same poll phase as the socket's reads.
      // Two immediates guarantee another poll before the next write.
      await new Promise<void>((resolve) => {
        scheduleImmediate(() => scheduleImmediate(resolve))
      })
      if (responseComplete || req.destroyed || failureTimer !== undefined || request.signal.aborted)
        throw stopped
      try {
        await new Promise<void>((resolve, reject) => {
          rejectWrite = reject
          req.write(bytes, (error) => {
            if (error) return stopSending(error)
            written += bytes.length
            resolve()
          })
        })
      } finally {
        rejectWrite = undefined
      }
    })
    .then(() => {
      req.end()
    })
    .catch((error) => {
      if (error !== stopped && (!receivedHeaders || error instanceof UploadError)) throw error
    })
  try {
    const [result] = await Promise.all([response, sending])
    return result
  } finally {
    window.clearTimeout(failureTimer)
    if (abort) request.signal.removeEventListener('abort', abort)
    req.destroy()
    await sending.catch(() => {})
  }
}
