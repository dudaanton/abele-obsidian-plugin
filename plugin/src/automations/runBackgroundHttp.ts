import { prepareSecretRequest, redactSecrets, validateSecretBindings } from '@/ai/tools/secretUtils'
import type { DownloadKeyRecipient } from '@/ai/tools/secretUtils'
import { checkRequest, readTextLimited } from '@/helpers/http'
import { HttpTransportError, openHttpStream } from '@/helpers/streamingHttp'
import type { RequestUrlParam } from 'obsidian'
import { HttpFrameError, HttpFrames, HttpIncompleteFrame } from './HttpFrames'
import type { HttpFrame } from './HttpFrames'
import type { BackgroundTasks, TaskRecord } from './BackgroundTasks'
import type { ResumableHttpRequest } from './backgroundHttpTypes'
import { HttpCheckpointError } from './backgroundHttpTypes'

const MAX_POLL_BYTES = 1024 * 1024
const MAX_FRAME_BYTES = 64 * 1024
const MAX_RETRIES = 8
const credentials =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token|x-subscription-token)$/i

class RetryHttp extends Error {
  constructor(readonly delay = 0) {
    super('HTTP connection interrupted')
  }
}

function retryAfter(headers: Headers): number {
  const value = headers.get('retry-after')
  if (!value) return 0
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.max(0, ms) : 0
}

/** Split a validated JSON array without rounding numbers or normalizing its records. */
function pollRecords(text: string): string[] {
  const input = text.trim()
  if (!input.startsWith('[')) return [input]
  const output: string[] = []
  let depth = 0
  let start = 1
  for (const token of input.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{},]/gs)) {
    const value = token[0]
    if ((value === ',' && depth === 1) || (value === ']' && depth === 1)) {
      const record = input.slice(start, token.index).trim()
      if (record) output.push(record)
      start = token.index + 1
    }
    if (value === '[' || value === '{') depth++
    if (value === ']' || value === '}') depth--
  }
  return output
}

function failureReason(error: unknown, fallback: string): string {
  return error instanceof HttpFrameError ||
    error instanceof HttpTransportError ||
    error instanceof HttpCheckpointError
    ? `${error.message} Some output may be missing.`
    : fallback
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  const limit = 2_147_483_647
  while (ms > limit) {
    await pause(limit, signal)
    ms -= limit
  }
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    const abort = () => {
      window.clearTimeout(timer)
      reject(new Error('HTTP wait cancelled'))
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

function attachIdleWatchdog(controller: AbortController, ms: number) {
  let timer: number | undefined
  const stop = () => window.clearTimeout(timer)
  const touch = () => {
    stop()
    if (ms > 0) timer = window.setTimeout(() => controller.abort(new RetryHttp()), ms)
  }
  touch()
  return { stop, touch }
}

function idFromObject(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const id = (value as Record<string, unknown>)[key]
  return typeof id === 'string' ? id : Number.isSafeInteger(id) ? String(id) : undefined
}

async function hash(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function finishHttp(
  tasks: BackgroundTasks,
  id: string,
  code: number,
  reason?: string
): Promise<void> {
  const checkpoint = await tasks.checkpoint(id)
  if (!checkpoint) return
  const records: TaskRecord[] = reason ? [{ kind: 'gap', text: reason }] : []
  records.push({ kind: 'exit', code })
  await tasks.ingest(id, checkpoint.cursor, checkpoint.cursor + 1, records)
}

export async function runBackgroundHttp(
  tasks: BackgroundTasks,
  id: string,
  options: ResumableHttpRequest,
  method: string,
  signal: AbortSignal,
  active: () => boolean,
  once?: DownloadKeyRecipient
): Promise<void> {
  const { request, format, resume, idleMs } = options
  let failures = 0
  let reason = 'HTTP interrupted. Some output may be missing.'
  let failureState = 'http_lost'
  let canPause = !!resume
  const knownValues = new Set<string>()
  try {
    if (once && (resume || format === 'poll'))
      throw new HttpFrameError('Polling and reconnecting require persistent key consent.')
    while (!signal.aborted) {
      const checkpoint = await tasks.checkpoint(id)
      if (!checkpoint) return
      failureState = 'http_lost'
      reason = 'HTTP interrupted. Some output may be missing.'
      if (checkpoint.stopping) {
        await finishHttp(tasks, id, 0)
        return
      }
      if (checkpoint.outputGap) {
        canPause = false
        throw new HttpFrameError('HTTP output storage is full.')
      }
      let prepared: ReturnType<typeof prepareSecretRequest>
      try {
        validateSecretBindings(request, options.bindings)
        prepared = prepareSecretRequest(request, once)
      } catch {
        failureState = 'http_not_allowed'
        throw new HttpFrameError(
          'HTTP key consent or bindings changed. Review the saved recipient before resuming.'
        )
      }
      once = undefined
      const url = new URL(prepared.url)
      const headers = { ...prepared.headers }
      if (checkpoint.httpCursor !== undefined) {
        if (resume?.cursorParam) url.searchParams.set(resume.cursorParam, checkpoint.httpCursor)
        else headers['Last-Event-ID'] = checkpoint.httpCursor
      }
      const hop: RequestUrlParam = { url: url.href, method, headers, body: prepared.body }
      const values = [...prepared.secretValues, ...checkRequest(hop, prepared.keyConsent)]
      for (const [name, value] of Object.entries(headers)) {
        if (!credentials.test(name)) continue
        values.push(value)
        if (/^(basic|bearer) /i.test(value)) values.push(value.slice(value.indexOf(' ') + 1))
        if (/^cookie$/i.test(name))
          for (const pair of value.split(';')) {
            const equals = pair.indexOf('=')
            if (equals >= 0) values.push(pair.slice(equals + 1).trim())
          }
      }
      for (const value of values) if (value) knownValues.add(value)
      if (knownValues.size > 256)
        throw new HttpFrameError('Too many credential changes in one HTTP task.')
      const redactions = [...knownValues].flatMap((value) => [
        value,
        ...value.split(/\r\n|\r|\n/).filter(Boolean),
        JSON.stringify(value).slice(1, -1),
        encodeURIComponent(value),
      ])
      const abort = new AbortController()
      const combined = AbortSignal.any([signal, abort.signal])
      const watchdog = attachIdleWatchdog(abort, idleMs)
      let body: ReadableStream<Uint8Array> | null = null
      let count = 0
      let pauseBeforeNext = 0
      const commit = async (frame: HttpFrame) => {
        combined.throwIfAborted()
        const saved = await tasks.checkpoint(id)
        if (!saved || saved.stopping) return
        let eventId = frame.id
        if (resume?.idField && format !== 'poll') {
          try {
            eventId = idFromObject(JSON.parse(frame.text), resume.idField)
          } catch {
            throw new HttpFrameError('HTTP frame has no valid replay ID.')
          }
        }
        let text = redactSecrets(frame.text, redactions)
        if (format === 'ndjson' || format === 'poll') {
          const normalized = JSON.stringify(JSON.parse(frame.text))
          if (normalized !== redactSecrets(normalized, redactions)) text = '[saved key]'
        }
        if (new TextEncoder().encode(text).byteLength > MAX_FRAME_BYTES)
          throw new HttpFrameError('HTTP output frame exceeds 64 KiB.')
        if (
          resume &&
          (!eventId ||
            !/^[\x21-\x7e]{1,256}$/.test(eventId) ||
            redactions.some((value) => value && eventId?.includes(value)))
        )
          throw new HttpFrameError('HTTP frame has no safe replay ID.')
        const cursor =
          resume && eventId ? { id: eventId, fingerprint: await hash(frame.text) } : undefined
        combined.throwIfAborted()
        await tasks.ingest(
          id,
          saved.cursor,
          saved.cursor + 1,
          [{ kind: 'stdout', text }],
          undefined,
          cursor
        )
        const committed = await tasks.checkpoint(id)
        if (committed?.outputGap) {
          canPause = false
          throw new HttpFrameError('HTTP output storage is full.')
        }
        if (committed && committed.cursor > saved.cursor) {
          count++
          failures = 0
        }
      }
      try {
        let response: Awaited<ReturnType<typeof openHttpStream>>
        try {
          response = await openHttpStream(hop, combined)
        } catch (error) {
          combined.throwIfAborted()
          throw error
        }
        body = response.body
        watchdog.touch()
        if (response.status < 200 || response.status >= 300) {
          failureState = `http_status_${response.status}`
          reason = `HTTP failed with status ${response.status}.`
          if (response.status === 429 || response.status >= 500)
            throw new RetryHttp(retryAfter(response.headers))
          break
        }
        await tasks.observeCommand(id, 'running')
        if (format === 'poll') {
          if (response.status !== 204) {
            let text: string
            try {
              text = await readTextLimited(new Response(body), MAX_POLL_BYTES, watchdog.touch)
            } catch (error) {
              combined.throwIfAborted()
              if (error instanceof TypeError || error instanceof HttpTransportError)
                throw new RetryHttp()
              throw error
            }
            try {
              JSON.parse(text)
            } catch {
              throw new HttpFrameError('Malformed HTTP poll response.')
            }
            for (const item of pollRecords(text))
              await commit({
                id: resume?.idField ? idFromObject(JSON.parse(item), resume.idField) : undefined,
                text: item,
              })
          }
          if (!count) pauseBeforeNext = 1000
        } else {
          if (body) {
            const frames = new HttpFrames(format)
            const reader = body.getReader()
            try {
              while (true) {
                let part
                try {
                  part = await reader.read()
                } catch {
                  combined.throwIfAborted()
                  throw new RetryHttp(frames.retryMs)
                }
                if (part.done) break
                watchdog.touch()
                for (const frame of frames.push(part.value)) await commit(frame)
              }
              for (const frame of frames.finish()) await commit(frame)
            } finally {
              reader.releaseLock()
            }
            if (resume && response.status !== 204) throw new RetryHttp(frames.retryMs)
          }
          await finishHttp(tasks, id, 0)
          return
        }
      } catch (error) {
        if (signal.aborted) break
        if (error instanceof HttpFrameError) failureState = 'http_failed'
        if (error instanceof HttpTransportError && !error.retryable) failureState = 'http_refused'
        reason = failureReason(error, reason)
        const retry =
          error instanceof RetryHttp
            ? error
            : error instanceof HttpIncompleteFrame
              ? new RetryHttp()
              : error instanceof HttpTransportError && error.retryable
                ? new RetryHttp()
                : abort.signal.reason
        if (
          !resume ||
          method !== 'GET' ||
          !(retry instanceof RetryHttp) ||
          ++failures > MAX_RETRIES
        )
          break
        await tasks.observeCommand(id, 'waiting_for_http')
        pauseBeforeNext = Math.max(
          retry.delay,
          Math.min(60_000, 1000 * 2 ** (failures - 1) * (1 + Math.random() / 4))
        )
      } finally {
        watchdog.stop()
        await body?.cancel().catch((): void => {})
        abort.abort()
      }
      if (pauseBeforeNext) await pause(pauseBeforeNext, signal)
    }
  } catch (error) {
    reason = failureReason(error, reason)
  }
  if (active()) {
    const stopped = signal.reason === 'stopped'
    if (canPause && !signal.aborted) {
      const checkpoint = await tasks.checkpoint(id)
      if (!checkpoint) return
      await tasks.observeCommand(id, 'http_paused', true)
      await tasks.ingest(id, checkpoint.cursor, checkpoint.cursor + 1, [
        {
          kind: 'gap',
          text: failureState.startsWith('http_status_')
            ? `${reason} Some output may be missing.`
            : reason,
        },
      ])
    } else {
      if (!stopped) await tasks.observeCommand(id, failureState)
      const gap = !stopped && !failureState.startsWith('http_status_') ? reason : undefined
      await finishHttp(tasks, id, stopped ? 0 : 1, gap)
    }
  }
}
