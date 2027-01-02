import { isHttpUrl } from '@/helpers/resourceUrl'
import { attributedApp } from '@/automations/attributedApp'
import { hashScriptFile } from './uploadFiles'
import { multipartFetch, type Multipart } from './multipart'
import { workspaceTab } from '../helpers/workspaceTab'
import { assertExternalDestinationAvailable } from '@/sync/external/destination'
import { MarkdownView, Notice, TFile } from 'obsidian'
import { checkRequest, request as requestUrl } from '@/helpers/http'
import dayjs from 'dayjs'
import { nanoid } from 'nanoid'
import type { AgentTool } from '@/ai/client'
import { GlobalStore } from '@/stores/GlobalStore'
import { appOf, type ToolContext } from '@/ai/toolContext'
import { createReadFileTool } from '@/ai/tools/ReadFileTool'
import { createEditFileTool } from '@/ai/tools/EditFileTool'
import { createCreateFileTool } from '@/ai/tools/CreateFileTool'
import { createDeleteFileTool } from '@/ai/tools/DeleteFileTool'
import { createMoveFileTool } from '@/ai/tools/MoveFileTool'
import { createCopyFileTool } from '@/ai/tools/CopyFileTool'
import { createLsTool, LS_EMPTY } from '@/ai/tools/LsTool'
import { createFindTool } from '@/ai/tools/FindTool'
import { createApplyTemplateTool, createListTemplatesTool } from '@/ai/tools/TemplateTool'
import { createReplaceTool } from '@/ai/tools/ReplaceTool'
import { createWriteFileTool } from '@/ai/tools/WriteFileTool'
import { createGenerateImageTool } from '@/ai/tools/GenerateImageTool'
import { createDownloadImageTool, createDownloadFileTool } from '@/ai/tools/DownloadImageTool'
import { runSubAgent, runScopeFor } from '@/ai/SubAgentRunner'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { createAgentTools } from '@/ai/tools'
import {
  prepareSecretRequest,
  redactSecrets,
  snapshotSecretRequest,
  scriptKeyPattern,
  secretRequestInfo,
  validateSecretBindings,
  type SecretRequest,
} from '@/ai/tools/secretUtils'
import { approveScriptKeyRequest } from '@/secrets/requestApproval'
import { ListenerHttpError, type ListenerCall } from '@/automations/runListener'
import { HttpFrames } from '@/automations/HttpFrames'
import { openHttpStream } from '@/helpers/streamingHttp'
import type { FormAnswers, FormField } from './types'
import { answerPickers } from './formPickers'
import { filterCriteria } from '@/helpers/noteFilter'
import { View, type RestoreInfo, type ViewHost, type ViewOptions } from './view/View'
import { VIEW_GLOBALS } from './view/components'
import { defaultViewHost } from './view/host'
import { showFormModal } from './formModal'
import { waitForScript } from './abort'
import { noteInfo as readNoteInfo, type NoteInfo } from './noteInfo'
import { scriptAnalytics } from './analyticsApi'
import { scriptVocabulary } from './vocabularyApi'
import type { AutomationEvent } from '@/automations/types'
import type { BookScriptContext } from './bookContext'
import { bookSelection, captureSelection, type SelectionScriptContext } from './selectionContext'
import { selectionBinding } from './selectionBinding'
import { createBooksApi, type BooksHost } from './booksApi'
import { booksDisposalFor } from './booksLifetime'
import { bookPlaces } from '@/reader/places'
import { BOOK_VIEW_TYPE } from '@/reader/viewType'
import { AbeleConfig } from '@/services/AbeleConfig'
import {
  extractFrames,
  videoFrameOptions,
  type VideoFrameOptions,
  type VideoFrame,
} from './videoFrames'

export interface ScriptNetworkOptions {
  /** Positive integer bytes; default 20 MiB, maximum 200 MiB. */
  maxBytes?: number
  /** Milliseconds; nonpositive or omitted uses five minutes, maximum thirty minutes. */
  timeout?: number
}

function fetchResult(
  response: { status: number; headers: Record<string, string>; text: string },
  secretValues: string[]
) {
  const contentType = (
    Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ??
    ''
  ).toLowerCase()
  const text = redactSecrets(response.text, secretValues)
  let data: any = text
  if (contentType.includes('application/json')) {
    try {
      data = JSON.parse(text)
    } catch {
      /* keep text */
    }
  }
  const headers = Object.fromEntries(
    Object.entries(response.headers).map(([k, v]) => [k, redactSecrets(v, secretValues)])
  )
  return { status: response.status, headers, data, text }
}

type ScriptFetchBody = string | ArrayBuffer | ArrayBufferView | Blob

async function binaryFetchBody(body: unknown): Promise<ArrayBuffer> {
  if (body instanceof ArrayBuffer) return body.slice(0)
  if (ArrayBuffer.isView(body))
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice().buffer
  if (body instanceof Blob) return body.arrayBuffer()
  throw new Error(
    'Unsupported script fetch body. Use a string, ArrayBuffer, typed array, DataView or Blob.'
  )
}

function networkOptions(opts?: ScriptNetworkOptions) {
  const maxBytes = opts?.maxBytes === undefined ? 20 * 1024 * 1024 : opts.maxBytes
  const timeoutMs = opts?.timeout && opts.timeout > 0 ? opts.timeout : 300_000
  if (!Number.isInteger(maxBytes) || maxBytes <= 0 || maxBytes > 209_715_200)
    throw new Error('maxBytes must be a positive integer up to 209715200 bytes (200 MiB)')
  if (timeoutMs > 1_800_000) throw new Error('timeout must not exceed 1800000 ms (30 minutes)')
  return { maxBytes, timeoutMs }
}

async function networkResult<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof Error && /Response too large/.test(error.message))
      throw new Error(
        error.message + '; increase maxBytes in the script options, up to 209715200 bytes (200 MiB)'
      )
    if (error instanceof Error && /timed out/.test(error.message))
      throw new Error(
        error.message + '; increase timeout in the script options, up to 1800000 ms (30 minutes)'
      )
    throw error
  }
}

/** Extract first text content from tool result */
function text(result: { content: Array<{ type: string; text?: string }> }): string {
  const item = result.content.find((c) => c.type === 'text')
  return item?.text ?? ''
}

/** Shorthand: call a tool and return its text result */
async function call(
  tool: AgentTool,
  params: Record<string, unknown>,
  signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted()
  return text(await tool.execute(nanoid(), params, signal))
}

/**
 * Calls a tool that writes a file and returns where it ended up.
 *
 * Not always where it was asked to: a name carrying a `#` is cleaned on the way in, and a
 * script that went on to link to the name it passed would be linking to nothing.
 */
async function callForPath(
  tool: AgentTool,
  params: Record<string, unknown>,
  fallback: string,
  signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted()
  const result = await tool.execute(nanoid(), params, signal)
  const details = result.details as { path?: string } | undefined
  return details?.path ?? fallback
}

/** Strip "Saved: " or "Created: " prefix from tool results to return clean paths */
function stripPrefix(result: string): string {
  return result.replace(/^(?:Saved|Created):\s*/, '')
}

/**
 * Enforce the selected operation deadline and preserve cancellation from the script run.
 * Mobile cannot cancel an already-sent request; revoking the signal prevents a late
 * download from starting a vault write. An already-issued write must still settle.
 */
function withTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number | undefined,
  url: string,
  parent: AbortSignal,
  track?: (work: Promise<unknown>) => void
): Promise<T> {
  parent.throwIfAborted()
  if (!ms || ms <= 0) return work(parent)

  const controller = new AbortController()
  const signal = AbortSignal.any([parent, controller.signal])
  let timer = 0
  const expiry = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      const error = new Error(`Request to ${url} timed out after ${Math.round(ms / 1000)}s`)
      controller.abort(error)
      reject(error)
    }, ms)
  })
  const pending = work(signal)
  track?.(pending)
  return Promise.race([pending, expiry]).finally(() => window.clearTimeout(timer))
}

/**
 * What a script is told when nothing can answer its form.
 *
 * Three callers can: the command palette shows a dialog, an agent parks the question against
 * the run and answers it with `answer_form`, and once a view is open its handlers run because
 * a person pressed something, so the ordinary dialog serves. The one left that cannot is a
 * script run from a script with no view open — which is what the message tells its author.
 */
export const NO_FORM_HANDLER =
  'Form input is not available when one script runs another unless a view is open.'

export function buildScriptContext(opts: {
  toolContext?: ToolContext
  params: Record<string, unknown>
  signal: AbortSignal
  logs: string[]
  background?: boolean
  listener?: ListenerCall
  listenerPrefix?: string
  /** Track admitted operations until they settle, including calls a script did not await. */
  onOperation?: (work: Promise<unknown>) => void
  formHandler?: (fields: FormField[]) => Promise<Record<string, string> | null>
  /** Told each line as it is printed, so a run can be watched rather than only read after. */
  onLog?: (text: string) => void
  /** Told what the script says it is doing, when there is a run to attribute it to. */
  onStatus?: (text: string) => void
  /** Which script this is, by the name it declares. A view saves it to run the script again. */
  scriptName?: string
  /** Set when a saved tab is being rebuilt: the leaf that waits and the state it kept. */
  restore?: RestoreInfo
  /** Test seam; production resolves the service through `defaultViewHost()`. */
  viewHost?: ViewHost
  /** What set the run off, when an automation did. The script reads it as `event`. */
  event?: AutomationEvent
  /** The words in a book the run was asked for from. The script reads it as `book`. */
  book?: BookScriptContext
  /** Captured selection with a durable source backlink; unrelated to interceptor `chat`. */
  selection?: SelectionScriptContext
  /**
   * Told the path of every note the script is about to write, before it is written. An
   * automation marks those paths with its own id, which is how the change the script makes
   * is recognised as its echo rather than a new event.
   */
  onWrite?: (path: string) => void
  /** The message an interceptor script decides about, and the chat around it; see `src/ai/interceptor/`. */
  intercept?: { message: unknown; chat: unknown }
}) {
  const background = opts.background
  const s = opts.signal
  const track = opts.onOperation
  const wrote = (...paths: Array<string | undefined>) => {
    s.throwIfAborted()
    if (!opts.onWrite) return
    for (const path of paths) if (path) opts.onWrite(path)
  }
  /** For work whose paths are known only as it writes: an agent's, a template's, an archive's. */
  const writingApp = () => {
    const app = appOf(opts.toolContext)
    return opts.onWrite ? attributedApp(app, opts.onWrite) : app
  }

  const skipScope = { skipScope: true, scriptAuthor: true }
  const readTool = createReadFileTool(skipScope)
  const editTool = createEditFileTool({ ...skipScope, onWrite: wrote })
  const writeTool = createWriteFileTool({ ...skipScope, onWrite: wrote })
  const createTool = createCreateFileTool(skipScope)
  const deleteTool = createDeleteFileTool(skipScope)
  const moveTool = createMoveFileTool(skipScope)
  const copyTool = createCopyFileTool(skipScope)
  const lsTool = createLsTool(skipScope)
  const findTool = createFindTool(skipScope)
  const replaceTool = createReplaceTool({ ...skipScope, onWrite: wrote })
  const applyTemplateTool = createApplyTemplateTool()
  const listTemplatesTool = createListTemplatesTool()
  const generateImageTool = createGenerateImageTool()
  const downloadImageTool = createDownloadImageTool()
  const downloadFileTool = createDownloadFileTool()
  if (opts.toolContext) {
    for (const tool of [
      readTool,
      editTool,
      writeTool,
      createTool,
      deleteTool,
      moveTool,
      copyTool,
      lsTool,
      findTool,
      replaceTool,
      applyTemplateTool,
      listTemplatesTool,
      generateImageTool,
      downloadImageTool,
      downloadFileTool,
    ]) {
      const execute = tool.execute
      tool.execute = (id, params, signal) => execute(id, params, signal, opts.toolContext)
    }
  }

  const views: View[] = []

  /**
   * A form needs someone to answer it. A script started by an agent has nobody — that is what
   * the error below is for — but a view's handlers run because a person pressed something,
   * so from the moment a view is open the ordinary modal is the right answer.
   */
  const formHandlerNow = ():
    | ((fields: FormField[]) => Promise<Record<string, string> | null>)
    | null => {
    if (opts.formHandler && opts.formHandler !== showFormModal) return opts.formHandler
    if (opts.formHandler || views.some((v) => v.isOpen)) {
      return (fields) => showFormModal(fields, undefined, s)
    }
    return null
  }

  const capturedSelection = opts.selection
    ? captureSelection(opts.selection)
    : opts.book
      ? bookSelection(opts.book)
      : null
  const selectionApi = capturedSelection
    ? Object.freeze({
        ...capturedSelection,
        ...selectionBinding(capturedSelection, {
          book: opts.book,
          signal: s,
          wrote: (path) => wrote(path),
          track,
        }),
      })
    : null
  const context = {
    params: opts.params,
    signal: s,
    dayjs,
    /** What set this run off, when an automation did; `null` for every other run. */
    event: opts.event ?? null,
    /** The words in a book the run was asked for from; `null` for every other run. */
    book: opts.book ? { ...opts.book } : null,
    /** Read-only selection source; book runs keep their legacy `book` API too. */
    selection: selectionApi,
    /** Vault reader files and their already-stored reader data; unrelated to the selection `book`. */
    books: createBooksApi(
      (() => {
        const { app } = GlobalStore.getInstance()
        return {
          files: () => app.vault.getFiles(),
          places: bookPlaces(),
          highlightCount: (path) => {
            const leaf = app.workspace
              .getLeavesOfType(BOOK_VIEW_TYPE)
              .find((l) => (l.view as { file?: TFile }).file?.path === path)
            const view = leaf?.view as
              | {
                  model?: { status: string; highlights: unknown[] }
                  reading?: { highlightsLoaded: boolean }
                }
              | undefined
            return view?.model?.status === 'ready' && view.reading?.highlightsLoaded
              ? view.model.highlights.length
              : null
          },
          getFile: (path) => {
            const file = app.vault.getAbstractFileByPath(path)
            return file instanceof TFile ? file : null
          },
          leaves: () => app.workspace.getLeavesOfType(BOOK_VIEW_TYPE),
          newLeaf: () => workspaceTab(app.workspace),
          reveal: (leaf) =>
            app.workspace.revealLeaf(leaf as ReturnType<typeof app.workspace.getLeaf>),
          onFilesChanged: (listener) => {
            const refs = [
              app.vault.on('create', listener),
              app.vault.on('delete', listener),
              app.vault.on('rename', listener),
              app.vault.on('modify', listener),
            ]
            return () => refs.forEach((ref) => app.vault.offref(ref))
          },
          onReadersChanged: (listener) => {
            const ref = app.workspace.on('layout-change', listener)
            return () => app.workspace.offref(ref)
          },
          onDispose: (stop) => booksDisposalFor(AbeleConfig.getInstance().plugin)(stop),
        } satisfies BooksHost
      })(),
      background ? s : undefined
    ),
    /** The message an interceptor script is deciding about; `null` for every other run. */
    message: opts.intercept?.message ?? null,
    /** The chat that message is sent in, read-only; `null` for every other run. */
    chat: opts.intercept?.chat ?? null,

    // ── Logging ──

    log(...args: unknown[]) {
      if (background) s.throwIfAborted()
      const line = args
        .map((a) => {
          if (typeof a !== 'object') return String(a)
          try {
            return JSON.stringify(a)
          } catch {
            // Keep ordinary JSON output unchanged; only a failed serialization needs a
            // diagnostic fallback that replaces cycles instead of aborting the script.
            const seen = new WeakSet<object>()
            try {
              return JSON.stringify(a, (_key, value: unknown) => {
                if (typeof value === 'bigint') return String(value)
                if (value && typeof value === 'object') {
                  if (seen.has(value)) return '[Circular]'
                  seen.add(value)
                }
                return value
              })
            } catch {
              return '[Unserializable object]'
            }
          }
        })
        .join(' ')
      if (background) {
        opts.onLog?.(line)
      } else {
        opts.logs.push(line)
        opts.onLog?.(line)
      }
    },

    // ── Workspace ──

    activeNotePath(): string | null {
      const { app } = GlobalStore.getInstance()
      const view = app.workspace.getActiveViewOfType(MarkdownView)
      return view?.file?.path ?? null
    },

    // ── File operations ──

    read: (path: string) => call(readTool, { path }, s),

    async edit(path: string, oldString: string, newString: string) {
      await call(editTool, { path, old_string: oldString, new_string: newString }, s)
    },

    async write(path: string, content: string) {
      await call(writeTool, { path, content }, s)
    },

    /** Returns the path the file was actually created at — see `callForPath`. */
    async create(path: string, content: string): Promise<string> {
      wrote(path, path.endsWith('.md') ? undefined : `${path}.md`)
      return callForPath(createTool, { path, content }, path, s)
    },

    async remove(path: string) {
      wrote(path)
      await call(deleteTool, { path }, s)
    },

    /** Returns where the file ended up, which may not be `to`. */
    async move(from: string, to: string): Promise<string> {
      wrote(from, to)
      const landed = await callForPath(moveTool, { from, to }, to, s)
      wrote(landed)
      return landed
    },

    /** Returns where the copy ended up, which may not be `to`. */
    async copy(from: string, to: string): Promise<string> {
      wrote(to)
      return callForPath(copyTool, { from, to }, to, s)
    },

    async ls(path?: string): Promise<string[]> {
      const result = await call(lsTool, { path: path ?? '' }, s)
      // Only the tool's own words for nothing: a file's name may start with a bracket too.
      if (!result || LS_EMPTY.includes(result)) return []
      return result.split('\n').filter(Boolean)
    },

    async find(findOpts: {
      name?: string
      folder?: string
      property?: string
      value?: string
      content?: string
      criteria?: Array<{
        type: 'path' | 'name' | 'property' | 'content'
        operator: string
        property?: string
        value?: string
      }>
      include_frontmatter?: boolean
      limit?: number
    }): Promise<string[]> {
      // Convert shorthand params to criteria format
      const criteria = findOpts.criteria ? [...findOpts.criteria] : []
      if (findOpts.name) {
        criteria.push({ type: 'name', operator: 'contains', value: findOpts.name })
      }
      if (findOpts.folder) {
        const folder = findOpts.folder.replace(/^\/+|\/+$/g, '')
        if (folder) criteria.push({ type: 'path', operator: 'startsWith', value: folder + '/' })
      }
      if (findOpts.property) {
        criteria.push(
          findOpts.value
            ? {
                type: 'property',
                operator: 'equals',
                property: findOpts.property,
                value: findOpts.value,
              }
            : { type: 'property', operator: 'exists', property: findOpts.property }
        )
      }
      if (findOpts.content) {
        criteria.push({ type: 'content', operator: 'contains', value: findOpts.content })
      }
      if (!criteria.length) return []
      const result = await call(
        findTool,
        { criteria, include_frontmatter: findOpts.include_frontmatter, limit: findOpts.limit },
        s
      )
      if (!result || result === 'No files found.' || result === 'No criteria provided.') return []
      // Strip the "N files:" / "N of M files:" header line
      const lines = result.split('\n').filter(Boolean)
      if (lines[0]?.match(/^\d+.*files?:/)) lines.shift()
      return lines
    },

    async replace(
      path: string,
      actions: Array<{
        type:
          | 'set-property'
          | 'remove-property'
          | 'add-to-list'
          | 'remove-from-list'
          | 'replace-in-list'
          | 'replace-in-content'
          | 'replace-in-property'
          | 'move'
        property?: string
        value?: string
        old_value?: string
        directory?: string
      }>
    ): Promise<string> {
      return call(replaceTool, { path, actions }, s)
    },

    async open(path: string) {
      const { app } = GlobalStore.getInstance()
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`)
      await app.workspace.getLeaf(false).openFile(file)
    },

    // ── Templates ──

    async applyTemplate(
      path: string,
      variables?: Record<string, string | string[]>
    ): Promise<string> {
      wrote(path, path.endsWith('.md') ? undefined : `${path}.md`)
      return stripPrefix(await call(applyTemplateTool, { path, variables: variables || {} }, s))
    },

    async listTemplates(type?: string): Promise<string> {
      return call(listTemplatesTool, { type }, s)
    },

    async createFromTemplate(templatePath: string): Promise<void> {
      const { getTemplateComposable } = await import('@/composables/useTemplates')
      s.throwIfAborted()
      await getTemplateComposable().startCreateFlowWithTemplate(templatePath, s, writingApp())
    },

    // ── Network ──

    async hashFile(path: string, algorithm: 'SHA-256') {
      return hashScriptFile(appOf(opts.toolContext), path, algorithm, s)
    },

    async fetch(
      url: string,
      fetchOpts?: ScriptNetworkOptions & {
        method?: string
        headers?: Record<string, string>
        body?: ScriptFetchBody
        multipart?: Multipart
        maxUploadBytes?: number
        signal?: AbortSignal
        basicAuth?: SecretRequest['basicAuth']
        onChunk?: (text: string) => void | Promise<void>
      }
    ): Promise<{ status: number; headers: Record<string, string>; data: any; text: string }> {
      const limits = networkOptions(fetchOpts)
      if (fetchOpts?.multipart !== undefined || fetchOpts?.maxUploadBytes !== undefined) {
        if (opts.listener) throw new Error('Listener scripts cannot upload files')
        const { response, secretValues } = await multipartFetch(
          appOf(opts.toolContext),
          url,
          fetchOpts,
          limits,
          s,
          !!background
        )
        return fetchResult(response, secretValues)
      }
      const body = fetchOpts?.body
      // Only text participates in saved-key approval and substitution.
      const raw = snapshotSecretRequest({
        url,
        headers: fetchOpts?.headers,
        body: typeof body === 'string' ? body : undefined,
        basicAuth: fetchOpts?.basicAuth,
      })
      if (opts.listener) {
        const prefix = opts.listenerPrefix ?? crypto.randomUUID()
        raw[scriptKeyPattern] = new RegExp('[$][{]' + prefix + ':([^}]+)[}]', 'g')
      }
      const method = fetchOpts?.method || 'GET'
      const binary =
        body !== undefined && typeof body !== 'string' ? await binaryFetchBody(body) : undefined
      s.throwIfAborted()
      const bindings = secretRequestInfo(raw).bindings
      if (!background || opts.listener?.interactive) await approveScriptKeyRequest(raw, s)
      validateSecretBindings(raw, bindings)
      const resolved = prepareSecretRequest(raw)
      const prepared = { ...resolved, body: binary ?? resolved.body }
      const onChunk = fetchOpts?.onChunk
      if (onChunk) {
        if (!background) throw new Error('Streaming fetch requires a background script')
        const work = (async () => {
          const controller = new AbortController()
          const combined = AbortSignal.any([s, controller.signal])
          const timer =
            (fetchOpts?.timeout ?? 0) > 0
              ? window.setTimeout(() => controller.abort(), limits.timeoutMs)
              : undefined
          try {
            const hop = {
              url: prepared.url,
              headers: prepared.headers,
              body: prepared.body,
              method,
            }
            const values = [...prepared.secretValues, ...checkRequest(hop, prepared.keyConsent)]
            const response = await openHttpStream(hop, combined)
            const secretValues = values.flatMap((value) => [
              value,
              ...value.split(/\r\n|\r|\n/).filter(Boolean),
            ])
            const headers: Record<string, string> = {}
            response.headers.forEach((value, key) => {
              headers[key] = redactSecrets(value, secretValues)
            })
            if (response.body) {
              const reader = response.body.getReader()
              const frames = new HttpFrames('lines')
              let bytes = 0
              const deliver = async (rows: ReturnType<HttpFrames['push']>) => {
                for (const row of rows) {
                  combined.throwIfAborted()
                  await waitForScript(
                    async () => onChunk(redactSecrets(row.text, secretValues)),
                    combined
                  )
                }
              }
              try {
                while (true) {
                  const part = await reader.read()
                  if (part.done) break
                  bytes += part.value.byteLength
                  if (fetchOpts?.maxBytes !== undefined && bytes > limits.maxBytes)
                    throw new Error('Script streaming response exceeds maxBytes')
                  await deliver(frames.push(part.value))
                }
                await deliver(frames.finish())
              } finally {
                reader.releaseLock()
              }
            }
            return { status: response.status, headers, data: '', text: '' }
          } finally {
            window.clearTimeout(timer)
            controller.abort()
          }
        })()
        track?.(work)
        return work
      }
      const response = await networkResult(
        withTimeout(
          (signal) =>
            waitForScript(
              () =>
                requestUrl({
                  ...prepared,
                  sameOriginRedirects:
                    !!binary ||
                    prepared.secretValues.length > 0 ||
                    Object.entries(prepared.headers).some(
                      ([name, value]) =>
                        name.toLowerCase() === 'content-type' && /^\s*multipart\//i.test(value)
                    ),
                  method,
                  throw: false,
                  ...limits,
                  signal,
                }),
              signal
            ),
          limits.timeoutMs,
          url,
          s,
          track
        )
      ).catch((error: unknown) => {
        if (
          opts.listener &&
          !s.aborted &&
          !(error instanceof Error && /Response too large/.test(error.message))
        )
          throw new ListenerHttpError(0)
        throw error
      })
      if (opts.listener && (response.status < 200 || response.status >= 300))
        throw new ListenerHttpError(
          response.status,
          new Headers(response.headers).get('retry-after') ?? undefined
        )
      return fetchResult(response, prepared.secretValues)
    },

    async downloadImage(
      url: string,
      filenameOrOpts?:
        | string
        | (ScriptNetworkOptions & {
            filename?: string
            headers?: Record<string, string>
            basicAuth?: SecretRequest['basicAuth']
          })
    ): Promise<string> {
      const opts =
        typeof filenameOrOpts === 'string' ? { filename: filenameOrOpts } : filenameOrOpts
      const limits = networkOptions(opts)
      const { timeout: _timeout, maxBytes: _maxBytes, ...rest } = opts ?? {}
      const raw = snapshotSecretRequest({ url, headers: rest.headers, basicAuth: rest.basicAuth })
      const bindings = secretRequestInfo(raw).bindings
      if (!background) await approveScriptKeyRequest(raw, s)
      validateSecretBindings(raw, bindings)
      return stripPrefix(
        await networkResult(
          withTimeout(
            (signal) => call(downloadImageTool, { ...rest, ...raw, ...limits }, signal),
            limits.timeoutMs,
            url,
            s,
            track
          )
        )
      )
    },

    async downloadFile(
      url: string,
      opts?: ScriptNetworkOptions & {
        filename?: string
        extension?: string
        method?: string
        headers?: Record<string, string>
        body?: string
        basicAuth?: SecretRequest['basicAuth']
      }
    ): Promise<string> {
      const limits = networkOptions(opts)
      const { timeout: _timeout, maxBytes: _maxBytes, ...rest } = opts ?? {}
      const raw = snapshotSecretRequest({
        url,
        headers: rest.headers,
        body: rest.body,
        basicAuth: rest.basicAuth,
      })
      const bindings = secretRequestInfo(raw).bindings
      if (!background) await approveScriptKeyRequest(raw, s)
      validateSecretBindings(raw, bindings)
      return stripPrefix(
        await networkResult(
          withTimeout(
            (signal) => call(downloadFileTool, { ...rest, ...raw, ...limits }, signal),
            limits.timeoutMs,
            url,
            s,
            track
          )
        )
      )
    },

    // ── AI ──

    async extractVideoFrames(path: string, options?: VideoFrameOptions): Promise<VideoFrame[]> {
      videoFrameOptions(options)
      s.throwIfAborted()
      const app = appOf(opts.toolContext)
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(`Video file not found: ${path}`)
      return extractFrames(app.vault.getResourcePath(file), options, s)
    },

    /**
     * Hands a task to an agent and returns what it came back with.
     *
     * Pass `items` to fan out — one sub-agent per item, results in the same order. Which agent
     * runs is a deliberate choice now: the old `{ model: 'primary' | 'delegate' | 'wise' }`
     * presets are gone along with those slots.
     */
    async agent(
      task: string,
      agentOpts?: {
        agent?: string
        items?: string[]
        batchSize?: number
        images?: Array<{ dataUrl: string }>
      }
    ): Promise<string | string[]> {
      const registry = AgentRegistry.getInstance()
      const requested = agentOpts?.agent
      const target = requested ? registry.resolve(requested) : registry.defaultAgent()

      if (!target) {
        const available = registry
          .list({ includeUtility: true })
          .map((a) => a.name)
          .join(', ')
        throw new Error(
          requested
            ? `Agent "${requested}" not found. Available: ${available || 'none'}`
            : 'No agent is configured'
        )
      }

      const model = registry.resolveModel(target)
      if (!model) throw new Error(`Agent "${target.name}" has no usable model configured`)

      const systemPrompt = await registry.buildSystemPrompt(target)
      const items = agentOpts?.items ?? []

      const runOne = (message: string) => {
        s.throwIfAborted()
        // Each fan-out branch owns its tools, cache and created-file grants.
        const scope = runScopeFor(target)
        try {
          const tools = registry.filterTools(
            target,
            createAgentTools({ agentId: target.id, scope })
          )
          return runSubAgent(
            {
              systemPrompt,
              userMessage: message,
              images: agentOpts?.images,
              tools,
              model,
              signal: s,
              app: writingApp(),
            },
            target,
            scope
          )
        } catch (error) {
          scope.destroy()
          throw error
        }
      }

      if (!items.length) return runOne(task)

      const batchSize = Math.min(Math.max(agentOpts?.batchSize ?? 5, 1), 10)
      const results: string[] = []
      for (let i = 0; i < items.length; i += batchSize) {
        const slice = items.slice(i, i + batchSize)
        results.push(...(await Promise.all(slice.map((item) => runOne(`${task}\n\n${item}`)))))
      }
      return results
    },

    /** The agents a script can choose between. */
    agents(): Array<{ id: string; name: string; description: string; utility: boolean }> {
      return AgentRegistry.getInstance()
        .list({ includeUtility: true })
        .map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description,
          utility: a.utility,
        }))
    },

    async generateImage(prompt: string, model?: string): Promise<string> {
      const result = await generateImageTool.execute(nanoid(), { prompt, model }, s)
      const imagePath = (result.details as any)?.imagePath
      if (imagePath) return imagePath
      return stripPrefix(text(result).replace(/^.*Image saved:\s*/s, ''))
    },

    // ── Zip ──

    async unzip(zipPath: string, targetFolder?: string): Promise<string[]> {
      const { extractArchive, MAX_ZIP_BYTES } = await import('./unzip')
      const app = writingApp()
      const file = app.vault.getAbstractFileByPath(zipPath)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${zipPath}`)

      const folder = targetFolder ?? zipPath.replace(/\.zip$/i, '')
      if (file.stat.size > MAX_ZIP_BYTES) throw new Error('Archive size exceeds 64 MB')
      const buf = await app.vault.readBinary(file)
      return extractArchive(
        new Uint8Array(buf),
        folder,
        {
          write: async (path, data) => {
            assertExternalDestinationAvailable(app, path)
            const dir = path.split('/').slice(0, -1).join('/')
            s.throwIfAborted()
            // The index has no hidden folders, so one missing from it may still be on disk.
            if (
              dir &&
              !app.vault.getAbstractFileByPath(dir) &&
              !(await app.vault.adapter.exists(dir))
            )
              await app.vault.createFolder(dir)
            s.throwIfAborted()
            assertExternalDestinationAvailable(app, path)
            const created = await app.vault.createBinary(
              path,
              data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
            )
            opts.toolContext?.scope.grantCreatedFile(created)
          },
        },
        s
      )
    },

    // ── Vault helpers ──

    /**
     * A note as a card wants it: title, dates, tags, cover, the body without frontmatter and
     * an excerpt of its prose. What every feed script derived by hand, and got wrong.
     */
    async noteInfo(path: string): Promise<NoteInfo> {
      return readNoteInfo(path)
    },

    async setCover(notePath: string, mediaPath?: string) {
      wrote(notePath)
      const { setCoverFromMedia, findFirstMedia } = await import('@/commands/setCover')
      const app = appOf(opts.toolContext)
      const noteFile = app.vault.getAbstractFileByPath(notePath)
      if (!(noteFile instanceof TFile)) throw new Error(`Note not found: ${notePath}`)

      if (mediaPath) {
        const mediaFile = isHttpUrl(mediaPath)
          ? mediaPath
          : app.vault.getAbstractFileByPath(mediaPath)
        if (typeof mediaFile !== 'string' && !(mediaFile instanceof TFile))
          throw new Error(`Media not found: ${mediaPath}`)
        await setCoverFromMedia(mediaFile, noteFile, s, app)
      } else {
        const content = await app.vault.cachedRead(noteFile)
        const media = findFirstMedia(content, notePath, app)
        if (!media) throw new Error('No image or video found in note')
        await setCoverFromMedia(media, noteFile, s, app)
      }
    },

    // ── Scripts ──

    async runScript(name: string, scriptParams?: Record<string, unknown>): Promise<string> {
      if (background) throw new Error('Background scripts cannot start another script')
      const { ScriptService } = await import('./ScriptService')
      const service = ScriptService.getInstance()
      const script = service.getAll().find((sc) => sc.meta.name === name)
      if (!script) throw new Error(`Script not found: ${name}`)
      // Whatever the called script writes is still this run's doing.
      return service.execute(script.path, scriptParams || {}, {
        signal: s,
        source: 'script',
        onWrite: opts.onWrite,
        toolContext: opts.toolContext,
      })
    },

    // ── Views ──

    /**
     * A tab of the script's own. The first view made in a run is the one a restored tab
     * rebuilds, so it alone receives the saved state.
     */
    view(viewOpts: ViewOptions): View {
      if (background) throw new Error('Background scripts cannot open views')
      const restore = views.length === 0 ? opts.restore : undefined
      const host = opts.viewHost ?? defaultViewHost()
      const v = new View(
        viewOpts,
        host,
        { script: opts.scriptName ?? '', params: opts.params },
        restore
      )
      views.push(v)
      host.created?.(v)
      return v
    },

    ...VIEW_GLOBALS,

    // ── Analytics ──

    /** Statistics over finance, notes and bases — see `analyticsApi.ts`. Read-only. */
    analytics: scriptAnalytics(),

    /** Vocabulary rules in notes, underlined in books — see `vocabularyApi.ts`. */
    vocabulary: scriptVocabulary({ book: opts.book, signal: s, wrote: (path) => wrote(path) }),

    // ── UI ──

    notice(message: string, timeout?: number) {
      new Notice(message, timeout)
    },

    async setStatus(statusText: string) {
      if (background) s.throwIfAborted()
      if (opts.onStatus) {
        opts.onStatus(statusText)
        return
      }
      const { ScriptService } = await import('./ScriptService')
      ScriptService.getInstance().setStatus(statusText)
    },

    async form(fields: FormField[]): Promise<FormAnswers | null> {
      const handler = formHandlerNow()
      if (!handler) throw new Error(NO_FORM_HANDLER)
      // A filter the picker cannot honour is the script's mistake, said before anyone is asked.
      for (const field of fields) if (field.type === 'note-picker') filterCriteria(field.filter)
      const answers = await waitForScript(() => handler(fields), s)
      if (!answers) return null
      return answerPickers(GlobalStore.getInstance().app, fields, answers)
    },

    /**
     * Puts a piece of markdown in front of the user to read.
     *
     * A notice is the wrong place for anything long: it is truncated, it goes away by itself,
     * and its text cannot be selected. This is a form that asks nothing — the same modal,
     * rendering the text and offering only a way to close it — so a script can hand back
     * something worth reading rather than a fragment of it.
     */
    async show(text: string, title?: string): Promise<void> {
      const handler = formHandlerNow()
      if (!handler) {
        throw new Error(
          'Showing text is not available when one script runs another unless a view is open.'
        )
      }
      await waitForScript(
        () => handler([{ name: 'text', label: title ?? '', type: 'markdown', text }]),
        s
      )
    },
  }

  // Cancellation revokes capabilities, not JavaScript itself. A script can catch an error
  // or wake from its own promise later, but none of these operations may start again.
  const guard = <T extends object>(api: T, keys: Array<keyof T>) => {
    for (const key of keys) {
      const operation = api[key]
      if (typeof operation !== 'function') continue
      api[key] = ((...args: unknown[]) => {
        s.throwIfAborted()
        const result: unknown = operation.apply(api, args)
        if (result instanceof Promise) opts.onOperation?.(result)
        return result
      }) as T[typeof key]
    }
    return api
  }
  guard(context.vocabulary, ['mark', 'off', 'on'])
  guard(context, [
    'edit',
    'write',
    'create',
    'remove',
    'move',
    'copy',
    'replace',
    'open',
    'applyTemplate',
    'createFromTemplate',
    'fetch',
    'hashFile',
    'downloadImage',
    'downloadFile',
    'agent',
    'generateImage',
    'unzip',
    'setCover',
    'runScript',
    'view',
    'notice',
    'setStatus',
    'form',
    'show',
  ])
  return Object.assign(context, {
    listener: opts.listener ? { ...opts.listener, fetch: context.fetch.bind(context) } : null,
  })
}

export type ScriptContext = ReturnType<typeof buildScriptContext>
