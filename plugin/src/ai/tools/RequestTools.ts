// Tools over the saved requests of the project the Requests view shows: list them, read one,
// save one, send one and ask what came of a send. They belong with the debugger's tools: a send
// may go into the recording of a running program, and its run is then read with the trace tools.
// Keys are only ever named, `${abele_key:name}`: no tool takes or shows a key's value, and a send
// the agent makes never asks to allow an address for a key or to confirm a script.
import { nodeProjectGuard } from './node/projectAccess'
import type { AgentTool, AgentToolResult } from '../client'
import type { RequestsModel } from '@/requests/RequestsModel'
import type { RequestDoc } from '@/requests/wire'
import type { ChatSession } from '../ChatSession'
import { requestLifetime, untilAborted } from '@/requests/lifetime'
import { TRACE_AGENT_BYTES, TRACE_AGENT_LINES } from './TraceTools'
import { pieces } from '../resultStore'

/** The saved requests the tools work on: the project the Requests view shows. */
export interface RequestToolContext {
  registrationId?: string
  worktreeId?: string
  workspaceId?: string
  model: RequestsModel
  /** The project's name, to say which one. */
  project: string
}

const text = (t: string): AgentToolResult => ({ content: [{ type: 'text', text: t }] })
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const req = (v: unknown) => (typeof v === 'string' ? v : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/**
 * Lines under the agent's ceiling, saying where to go on when it stops. A line too long for one
 * page goes in pieces, each counted by `from`; pieces shown together stand on one line again.
 */
function bounded(
  lines: string[],
  from = 0,
  more = (next: number) => `call again with from: ${next}`
): string {
  const all = pieces(lines.join('\n'))
  const start = Math.min(Math.max(0, Math.floor(from)), all.length)
  let out = ''
  let bytes = 0
  let i = start
  for (; i < all.length && i - start < TRACE_AGENT_LINES; i++) {
    const size = Buffer.byteLength(all[i].text) + 1
    if (bytes + size > TRACE_AGENT_BYTES && i > start) break
    if (i > start && !all[i].continued) out += '\n'
    out += all[i].text
    bytes += size
  }
  if (all[start]?.continued) out = `(goes on inside a line)\n${out}`
  if (i < all.length)
    out += `\n… cut at the limit${all[i].continued ? ' inside a line' : ''}; ${more(i)}`
  return out
}

const PAIRS = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      key: { type: 'string' },
      value: { type: 'string' },
      off: { type: 'boolean', description: 'Kept in the request but not sent.' },
    },
    required: ['key', 'value'],
    additionalProperties: false,
  },
}
const ID = {
  type: 'string',
  description: 'The request id from http_requests: its path, e.g. Orders/Create order.http.',
}

function pairs(v: unknown) {
  return Array.isArray(v)
    ? v
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
        .map((p) => ({
          key: req(p.key),
          value: req(p.value),
          ...(p.off === true ? { off: true } : {}),
        }))
        .filter((p) => p.key)
    : []
}

function sendTimeout(p: Record<string, unknown>): number | undefined {
  if (p.timeout_ms === undefined) return undefined
  const ms = num(p.timeout_ms)
  if (ms === undefined || !Number.isInteger(ms) || ms < 1000 || ms > 300000)
    throw new Error('timeout_ms must be an integer between 1000 and 300000')
  return ms
}
const sentence = (value: string) => value.replace(/[.\s]+$/, '')

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const

/** A request id as the node gives it: a path inside the requests folder ending in `.http`. */
function requestId(v: unknown): string {
  const id = req(v)
  if (
    !/\.http$/.test(id) ||
    id.split(/[\\/]/).some((part) => !part || part === '..' || part.startsWith('.')) ||
    /^[A-Za-z]:/.test(id)
  )
    throw new Error(`Not a request id: ${id}. Take one from http_requests.`)
  return id
}

/** A script's name as its header declares it: one plain line. */
function scriptName(v: unknown): string {
  const name = req(v).trim()
  if (!name || name.length > 200 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
    throw new Error(`Not a script name: ${JSON.stringify(name)}`)
  return name
}

/** A collection: a folder inside the requests folder, its parts plain names. */
function collectionName(v: unknown): string {
  const name = (str(v) ?? '').trim() || 'Requests'
  const parts = name.split(/[\\/]/).map((p) => p.trim())
  if (parts.some((p) => !p || p === '..' || p.startsWith('.')) || /^[A-Za-z]:/.test(name))
    throw new Error(`Not a collection name: ${name}`)
  return parts.join('/')
}

/** The body on the node now, not the one a view may still hold from earlier. */
async function savedBody(m: RequestsModel, id: string) {
  const known = m.state.collections.some((c) => c.requests.some((r) => r.id === id))
  try {
    return (await m.rpc.get(m.projectId, id))?.body
  } catch (error) {
    // A new request saved under an id of its own has no body to keep.
    if (known) throw error
    return undefined
  }
}

export function createRequestTools(
  resolve: (
    params: Record<string, unknown>,
    session?: ChatSession
  ) => RequestToolContext | undefined | Promise<RequestToolContext | undefined>
): AgentTool[] {
  const context = async (params: Record<string, unknown>, session?: ChatSession) => {
    const c = await resolve(params, session)
    if (!c)
      throw new Error(
        'No node project selected. Call node_folders, then pass node, project and workspace to http_requests; no need to open Requests.'
      )
    return c
  }
  const loaded = async (c: RequestToolContext) => {
    if (!c.model.state.collections.length && !c.model.state.environments.length)
      await c.model.load()
    return c.model
  }
  const tool = (
    name: string,
    label: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    run: (
      c: RequestToolContext,
      p: Record<string, unknown>,
      signal?: AbortSignal,
      startedSend?: () => string | undefined
    ) => Promise<string>
  ): AgentTool => ({
    name,
    label,
    category: 'Nodes',
    description,
    parameters: {
      type: 'object',
      properties: {
        node: {
          type: 'string',
          description: 'Node ID or unique name; omit for the sole granted node.',
        },
        project: {
          type: 'string',
          description: 'Project ID from node_folders; omit for the sole granted project.',
        },
        workspace: {
          type: 'string',
          description:
            'Worktree ID from node_folders; omit for the selected or sole granted worktree.',
        },
        ...properties,
      },
      required,
      additionalProperties: false,
    },
    execute: async (_id, params, signal, ctx) => {
      const lifetime = requestLifetime(signal, name === 'http_send')
      let sendId: string | undefined
      try {
        lifetime.signal.throwIfAborted()
        const c = await untilAborted(context(params, ctx?.session), lifetime.signal)
        const guard = await untilAborted(
          nodeProjectGuard(
            ctx?.session,
            name,
            {
              ...c,
              ...(c.workspaceId ? { worktreeId: undefined } : {}),
              projectId: c.model.projectId,
            },
            undefined,
            ctx?.interactive === true && ctx?.approved === true
          ),
          lifetime.signal
        )
        lifetime.signal.throwIfAborted()
        if (name === 'http_send')
          lifetime.deadline((sendTimeout(params) ?? c.model.timeout(req(params.id))) + 1000)
        const model = c.model.forAgent(lifetime.signal, guard, (id) => {
          sendId = id
        })
        const result = await untilAborted(
          run({ ...c, model }, params, lifetime.signal, () => sendId),
          lifetime.signal
        )
        guard()
        return text(result)
      } catch (error) {
        if (sendId && error instanceof Error)
          throw new Error(
            `${error.message} Send ID: ${sendId}; use http_send_result with this ID.`,
            { cause: error }
          )
        throw error
      } finally {
        lifetime.dispose()
      }
    },
  })

  return [
    tool(
      'http_requests',
      'Saved requests',
      'List saved HTTP requests in a granted node project/worktree, without opening Requests. Pass node, project and workspace to select one; omit for the sole granted place. Lists collections, request ids, methods, addresses, last sends and environments. Read-only.',
      { from: { type: 'number', description: 'The line to go on from.' } },
      [],
      async (c, p) => {
        const m = await loaded(c)
        const lines = [
          `Project ${c.project}. Environment: ${m.state.environment ?? 'none'}${
            m.state.environments.length > 1
              ? ` (also ${m.state.environments.filter((e) => e !== m.state.environment).join(', ')})`
              : ''
          }`,
          ...m.state.collections.flatMap((col) => [
            `${col.name || '(top level)'}:`,
            ...col.requests.map(
              (r) =>
                `  ${r.id} · ${r.method} ${r.url}${
                  r.last
                    ? ` · last ${r.last.failed ? 'did not get through' : r.last.unknown ? 'outcome unknown' : r.last.status}`
                    : ''
                }`
            ),
          ]),
        ]
        return m.state.collections.length
          ? bounded(lines, num(p.from))
          : `${lines[0]}\nNo saved requests yet. http_request_save makes one.`
      }
    ),
    tool(
      'http_request_read',
      'Read a saved request',
      'Read one saved request as it is written: method, address, params, headers (keys by name), body, scripts and checks, and its last sends with their ids. A long one is read a page at a time: go on with from. Read-only.',
      { id: ID, from: { type: 'number', description: 'The line to go on from.' } },
      ['id'],
      async (c, p) => {
        const m = await loaded(c)
        const id = requestId(p.id)
        await m.open(id)
        const e = m.entry(id)
        const d = e.doc
        if (!d) throw new Error(`No saved request ${id}`)
        const pair = (x: { key: string; value: string; off?: boolean }) =>
          `  ${x.off ? '(off) ' : ''}${x.key}: ${x.value}`
        return bounded(
          [
            ...(e.unsaved
              ? [
                  `${e.error}`,
                  'Below is the edit in the person’s tab, not what the node has. They choose there which one stays; until then it is neither sent nor replaced.',
                ]
              : []),
            `${d.name} · ${d.method} ${d.url}`,
            ...(d.params.length ? ['Params:', ...d.params.map(pair)] : []),
            ...(d.headers.length ? ['Headers:', ...d.headers.map(pair)] : []),
            ...(d.body ? [`Body (${d.body.format}):`, ...d.body.text.split('\n')] : []),
            ...(d.scripts.before ? [`Script before: ${d.scripts.before}`] : []),
            ...(d.scripts.after ? [`Script after: ${d.scripts.after}`] : []),
            ...(d.checks.length ? ['Checks:', ...d.checks.map((x) => `  ${x}`)] : []),
            ...(e.history.length
              ? [
                  'Last sends:',
                  ...e.history
                    .slice(0, 5)
                    .map(
                      (h) =>
                        `  ${h.id} · ${h.at} · ${h.environment || 'no environment'} · ${h.failed ? 'did not get through' : h.status}${h.ms !== undefined ? ` · ${h.ms} ms` : ''}${h.intoRun ? ' · into a recording' : ''}`
                    ),
                ]
              : []),
          ],
          num(p.from) ?? 0
        )
      }
    ),
    tool(
      'http_request_save',
      'Save a request',
      'Make a saved request or replace one: method, address with {{variables}} of the environment, params, headers, body, checks (status == 201, body.items[0].id == "x", header content-type contains json, ms < 500). Name keys only as ${abele_key:name}; never write a key’s value. Scripts are named, and only scripts marked @request run. Without id it is made in the collection under its name. Replacing with id takes everything given here; only a body left out is kept as it was, and an empty body clears it.',
      {
        id: { ...ID, description: 'An existing request to replace; omit to make a new one.' },
        collection: { type: 'string', description: 'Folder for a new request, e.g. Orders.' },
        name: { type: 'string' },
        method: { type: 'string', enum: [...METHODS] },
        url: { type: 'string', description: 'Without the query: put that in params.' },
        params: PAIRS,
        headers: PAIRS,
        body: {
          type: 'string',
          description: 'Left out with id, the saved body stays; an empty string clears it.',
        },
        body_format: { type: 'string', enum: ['json', 'text', 'form'] },
        checks: { type: 'array', items: { type: 'string' } },
        script_before: { type: 'string' },
        script_after: { type: 'string' },
      },
      ['name', 'method', 'url'],
      async (c, p) => {
        const m = await loaded(c)
        const method = req(p.method).toUpperCase()
        if (!(METHODS as readonly string[]).includes(method))
          throw new Error(`Not a method: ${method}`)
        const doc: RequestDoc = {
          name: req(p.name).trim() || 'Request',
          method: method as RequestDoc['method'],
          url: req(p.url),
          params: pairs(p.params),
          headers: pairs(p.headers),
          ...(str(p.body)
            ? {
                body: {
                  format: (str(p.body_format) as 'json' | 'text' | 'form') ?? 'json',
                  text: req(p.body),
                },
              }
            : {}),
          scripts: {
            ...(str(p.script_before) ? { before: scriptName(p.script_before) } : {}),
            ...(str(p.script_after) ? { after: scriptName(p.script_after) } : {}),
          },
          checks: Array.isArray(p.checks)
            ? p.checks.filter((x): x is string => typeof x === 'string')
            : [],
        }
        const existing = p.id === undefined ? undefined : requestId(p.id)
        if (existing) {
          await m.flush(existing)
          // Left out is not cleared: whoever saves may have read only a part of the request.
          const kept = str(p.body) === undefined ? await savedBody(m, existing) : undefined
          if (kept) {
            const format = str(p.body_format) as typeof kept.format | undefined
            doc.body = { ...kept, ...(format ? { format } : {}) }
          }
          await m.replace(existing, doc)
          await m.load()
          return kept
            ? `Saved ${existing}. Its body was kept; pass an empty body to clear it.`
            : `Saved ${existing}.`
        }
        const id = await m.create(collectionName(p.collection), doc.name, doc)
        return `Made ${id}.`
      }
    ),
    tool(
      'http_send',
      'Send a saved request',
      'Send a saved request from the node in the environment in use, or the one named. Asks the person first by default, showing exactly what goes. into_recording sends it into the recording of the program being recorded in this project, so the steps the code took meanwhile stand under it; read them with the trace tools. A send whose outcome is unknown may have reached the service: never send it again to find out, ask http_send_result. Keys go in only where the person already allowed their address.',
      {
        id: ID,
        environment: { type: 'string', description: 'Switches the Requests view to it first.' },
        into_recording: { type: 'boolean' },
        timeout_ms: {
          type: 'integer',
          minimum: 1000,
          maximum: 300000,
          description:
            'Wait for this send, in milliseconds. Defaults to the request wait (up to 300 seconds). Does not change the saved wait.',
        },
      },
      ['id'],
      async (c, p, signal, startedSend) => {
        const m = await loaded(c)
        const env = str(p.environment)
        if (env && !m.state.environments.includes(env))
          throw new Error(`No environment named ${env}`)
        // Shown once, as the parameter says. The send reads its own values: another send or the
        // person may show a different environment meanwhile.
        if (env && env !== m.state.environment) await m.selectEnvironment(env)
        const id = requestId(p.id)
        const outcome = await m.send(id, {
          interactive: false,
          ...(env ? { environment: env } : {}),
          timeoutMs: sendTimeout(p),
          signal,
          intoRecording: p.into_recording === true,
        })
        const e = m.entry(id)
        const sendId = startedSend?.()
        const run = sendId ? e.runs.get(sendId) : undefined
        const head = `Send ${sendId ?? '(id unknown)'} in ${env || (m.state.environment ?? 'no environment')}.`
        switch (outcome.kind) {
          case 'answered': {
            const r = outcome.response
            const intro = [
              head,
              `${r.status} ${r.reason} · ${r.ms} ms · ${r.bytes} B${r.cut ? ' (cut)' : ''}`,
              ...(run
                ? [
                    `Into run ${run.runId}${run.step ? `, step ${run.step}` : ''}; ${r.steps ?? 0} ${r.steps === 1 ? 'step' : 'steps'} in code.`,
                  ]
                : []),
              ...(r.checks?.length
                ? [`Checks: ${r.checks.map((x) => `${x.passed ? '✓' : '✕'} ${x.text}`).join('; ')}`]
                : []),
              'Body:',
            ]
            // Read on from the kept answer, which has one line before the body: never by sending
            // again.
            return bounded(
              [...intro, ...r.body.split('\n')],
              0,
              (next) =>
                `read on with http_send_result, send: ${sendId ?? '(id from http_request_read)'}, from: ${Math.max(0, next - pieces(intro.join('\n')).length + 1)}`
            )
          }
          case 'failed':
            return `${head}\nDid not reach the service: ${outcome.reason}`
          case 'unknown':
            return `${head}\nOutcome unknown: ${sentence(outcome.reason ?? `no answer in ${outcome.after}`)}. It may have reached the service; do not send it again to find out.`
          default:
            return `${head}\nStill sending; ask http_send_result.`
        }
      }
    ),
    tool(
      'http_import',
      'Import requests',
      'Bring requests in from another client: the text of a .http file, a curl line, a HAR file, an OpenAPI description (JSON or YAML) or a Bruno request; the format is read off the text. Each becomes a saved request in collection (or the folder the source names); values the source names are added to the environment in use when it lacks them. Credentials in it are left out and named, never saved.',
      {
        text: { type: 'string' },
        format: { type: 'string', enum: ['http', 'curl', 'har', 'openapi', 'bruno'] },
        collection: { type: 'string' },
      },
      ['text'],
      async (c, p) => {
        const { importRequests } = await import('@/requests/importers')
        const { importInto, importWords } = await import('@/requests/importInto')
        const m = await loaded(c)
        const imported = importRequests(
          req(p.text),
          str(p.format) as Parameters<typeof importRequests>[1]
        )
        const outcome = await importInto(
          m,
          imported,
          p.collection === undefined ? undefined : collectionName(p.collection)
        )
        return bounded(
          [
            importWords(outcome, m.state.environment),
            ...outcome.made,
            ...(outcome.skipped.length
              ? ['Skipped:', ...outcome.skipped.map((x) => `  ${x}`)]
              : []),
          ],
          0,
          () => 'the import is finished, do not repeat it: http_requests lists what it made'
        )
      }
    ),
    tool(
      'http_send_result',
      'Result of a send',
      'What came of an earlier send, by its id from http_send or http_request_read: the status and the body a page at a time, or that it never got through, or that its outcome is unknown. Read-only.',
      {
        id: ID,
        send: { type: 'string', description: 'The send id.' },
        from: { type: 'number', description: 'The line to go on from.' },
      },
      ['id', 'send'],
      async (c, p) => {
        const m = await loaded(c)
        const id = requestId(p.id)
        const o = await m.showSend(id, req(p.send))
        if (o.kind === 'failed') return `Did not reach the service: ${o.reason}`
        if (o.kind === 'unknown')
          return `Outcome unknown: ${sentence(o.reason ?? `no answer in ${o.after}`)}. It may have reached the service.`
        if (o.kind !== 'answered') return 'Still sending.'
        const r = o.response
        return bounded(
          [`${r.status} ${r.reason} · ${r.ms} ms · ${r.bytes} B`, ...r.body.split('\n')],
          num(p.from)
        )
      }
    ),
  ]
}
