import { Platform, type App } from 'obsidian'
import {
  prepareSecretRequest,
  secretRequestInfo,
  snapshotSecretRequest,
  validateSecretBindings,
  type SecretRequest,
} from '@/ai/tools/secretUtils'
import { checkRequest } from '@/helpers/http'
import { httpOrigin } from '@/secrets/DestinationPolicy'
import { approveScriptKeyRequest } from '@/secrets/requestApproval'
import { projectionMime } from '@/sync/external/projection'
import { inspectUploadFile, UploadError, validateUploadPath } from './uploadFiles'
import { desktopUpload, phoneUpload } from './uploadTransport'

export interface Multipart {
  fields?: Record<string, string>
  files?: { field: string; path: string; filename?: string; mime?: string }[]
}
interface Options {
  multipart?: Multipart
  method?: string
  maxUploadBytes?: number
  headers?: Record<string, string>
  basicAuth?: SecretRequest['basicAuth']
  body?: unknown
  onChunk?: unknown
  signal?: AbortSignal
}

const fileLimit = 2 * 1024 ** 3
const framingLimit = 4 * 1024 ** 2
const phoneLimit = 16 * 1024 ** 2
const encoder = new TextEncoder()
function invalid(): never {
  throw new UploadError('INVALID_MULTIPART')
}
function quoted(name: string) {
  if (typeof name !== 'string' || !name || /[\p{Cc}]/u.test(name) || name.length > 4096) invalid()
  return '"' + name.replaceAll('\\', '\\\\').replaceAll('"', '%22') + '"'
}
function record(value: unknown) {
  return (
    value !== null &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function encodeParts(options: Options, headers: SecretRequest['headers']) {
  const method = options.method?.toUpperCase()
  const multipart = options.multipart
  const limit = options.maxUploadBytes === undefined ? fileLimit : options.maxUploadBytes
  if (
    !method ||
    !['POST', 'PATCH', 'PUT'].includes(method) ||
    options.body !== undefined ||
    options.onChunk !== undefined ||
    !multipart ||
    !record(multipart) ||
    !Number.isSafeInteger(limit) ||
    limit <= 0 ||
    limit > fileLimit
  )
    invalid()
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (
      !/^[!#$%&'*+.^_a-z|~\d-]+$/i.test(name) ||
      typeof value !== 'string' ||
      /[\r\n\0]/.test(value) ||
      /^(?:content-type|content-length|transfer-encoding|host|expect|trailer|connection|upgrade)$/i.test(
        name
      )
    )
      invalid()
  }
  const { fields = {}, files = [] } = multipart
  if (!record(fields) || !Array.isArray(files) || (!Object.keys(fields).length && !files.length))
    invalid()
  if (files.length > 100) throw new UploadError('UPLOAD_TOO_LARGE')
  const boundary = '----upload-' + crypto.randomUUID()
  let overhead = 0
  function encode(text: string) {
    if (text.length > framingLimit - overhead) throw new UploadError('UPLOAD_TOO_LARGE')
    const bytes = encoder.encode(text)
    overhead += bytes.length
    if (overhead > framingLimit) throw new UploadError('UPLOAD_TOO_LARGE')
    return bytes
  }
  const start = (field: string) =>
    '--' + boundary + '\r\nContent-Disposition: form-data; name=' + quoted(field)
  const text = Object.entries(fields).map(([field, value]) => {
    if (typeof value !== 'string') invalid()
    return encode(start(field) + '\r\n\r\n' + value + '\r\n')
  })
  const parts = Array.from(files, (file) => {
    if (!record(file)) invalid()
    const { path, field } = file
    validateUploadPath(path)
    const { filename = path.slice(path.lastIndexOf('/') + 1), mime = projectionMime(path) } = file
    if (
      typeof filename !== 'string' ||
      /[\\/]/.test(filename) ||
      filename === '.' ||
      filename === '..' ||
      typeof mime !== 'string' ||
      !/^[-\w!#$%&'*+.^|~]+\/[-\w!#$%&'*+.^|~]+$/.test(mime)
    )
      invalid()
    const head = encode(
      start(field) + '; filename=' + quoted(filename) + '\r\nContent-Type: ' + mime + '\r\n\r\n'
    )
    return { path, head, end: encode('\r\n') }
  })
  const end = encode('--' + boundary + '--\r\n')
  return { method, limit, boundary, text, parts, end, overhead }
}

export async function multipartFetch(
  app: App,
  url: string,
  options: Options,
  limits: { maxBytes: number; timeoutMs: number },
  parent: AbortSignal,
  background: boolean
) {
  const timeout = new AbortController()
  const signal = AbortSignal.any([
    parent,
    timeout.signal,
    ...(options.signal ? [options.signal] : []),
  ])
  const timer = window.setTimeout(() => timeout.abort(), limits.timeoutMs)
  const files: Awaited<ReturnType<typeof inspectUploadFile>>[] = []
  let sent = false
  let failure = 'INVALID_MULTIPART'
  try {
    signal.throwIfAborted()
    const raw = snapshotSecretRequest({
      url,
      headers: options.headers,
      basicAuth: options.basicAuth,
    })
    const plan = encodeParts(options, raw.headers)
    if (!httpOrigin(raw.url)) invalid()
    failure = 'UPLOAD_DENIED'
    const bindings = secretRequestInfo(raw).bindings
    let size = 0
    for (const [index, part] of plan.parts.entries()) {
      const file = await inspectUploadFile(app, part.path, index, signal)
      files.push(file)
      size += file.size
      if (size > plan.limit || (Platform.isMobile && size + plan.overhead > phoneLimit))
        throw new UploadError('UPLOAD_TOO_LARGE', false, index)
    }
    validateSecretBindings(raw, bindings)
    if (!background) await approveScriptKeyRequest(raw, signal)
    signal.throwIfAborted()
    for (const file of files) await file.open()
    for (const file of files) await file.unchanged()
    const secretValues: string[] = []
    const transport = Platform.isMobile ? phoneUpload : desktopUpload
    failure = 'UPLOAD_FAILED'
    const response = await transport({
      url: raw.url,
      method: plan.method,
      signal,
      maxBytes: limits.maxBytes,
      length: size + plan.overhead,
      beforeSend() {
        signal.throwIfAborted()
        failure = 'UPLOAD_DENIED'
        validateSecretBindings(raw, bindings)
        const prepared = prepareSecretRequest(raw)
        const headers = {
          ...prepared.headers,
          'Content-Type': 'multipart/form-data; boundary=' + plan.boundary,
        }
        const carried = checkRequest(
          { url: prepared.url, headers, method: plan.method },
          prepared.keyConsent
        )
        secretValues.push(...prepared.secretValues, ...carried)
        failure = 'UPLOAD_FAILED'
        sent = true
        return { url: prepared.url, headers }
      },
      async produce(write) {
        for (const bytes of plan.text) {
          signal.throwIfAborted()
          await write(bytes)
        }
        for (const [index, part] of plan.parts.entries()) {
          signal.throwIfAborted()
          await write(part.head)
          await files[index].consume(write)
          signal.throwIfAborted()
          await write(part.end)
        }
        signal.throwIfAborted()
        await write(plan.end)
        if (Platform.isMobile) for (const file of files) await file.unchanged()
      },
    })
    for (const file of files) await file.unchanged()
    signal.throwIfAborted()
    return { response, secretValues }
  } catch (error) {
    if (signal.aborted)
      throw new UploadError(timeout.signal.aborted ? 'UPLOAD_TIMEOUT' : 'UPLOAD_ABORTED', sent)
    if (error instanceof UploadError) throw new UploadError(error.code, sent, error.index)
    throw new UploadError(failure, sent)
  } finally {
    window.clearTimeout(timer)
    await Promise.allSettled(files.map((file) => file.close()))
  }
}
