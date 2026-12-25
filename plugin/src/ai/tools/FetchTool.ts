import { toolWebPages, webAddress } from '../toolWebPage'
import type { AgentTool } from '../client'
import { DEFAULT_TIMEOUT_MS, request as requestUrl } from '@/helpers/http'
import { savedKeysInUrl } from '@/secrets/destinations'
import { AbeleConfig } from '@/services/AbeleConfig'
import {
  fetchKeyParams,
  prepareSecretRequest,
  redactSecrets,
  secretRequestInfo,
  snapshotSecretRequest,
} from './secretUtils'
import { describedLazily } from './lazyDescription'
import { BASIC_AUTH_PARAMETER } from '@/secrets/basicAuth'
import type { SecretRequest } from './secretUtils'
import {
  attachBackgroundHttp,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { z } from 'zod'
import { backgroundPolicy } from './backgroundPolicy'

const MAX_RESPONSE_SIZE = 100 * 1024 // 100 KB
const MAX_TIMEOUT_MS = 120_000
const backgroundOptions = backgroundPolicy.extend({
  purpose: z.string().trim().min(1).max(200),
  format: z.enum(['lines', 'ndjson', 'sse', 'poll']),
  idle_ms: z.number().int().min(0).max(86_400_000).default(0),
  non_replayable: z.boolean().default(false),
  resume: z
    .object({ id_field: z.string().min(1).optional(), cursor_param: z.string().min(1).optional() })
    .optional(),
})

const FETCH_DESCRIPTION =
  'Send an HTTP request to any URL. Supports GET, POST, PUT, PATCH, DELETE. Returns status code, headers, and response body. You can pass custom headers (e.g. Authorization, Content-Type) as key-value pairs. Use this to interact with APIs, fetch web pages, or download data. For HTTP Basic authentication use basicAuth with a plain username and password: ${abele_key:name}; the saved password is resolved and encoded internally after consent.'

/** The description, with the secrets the person named listed for the agent. */
function describe(): string {
  const secrets = AbeleConfig.getInstance().ai?.secrets ?? []
  const names = secrets.map((s) => s.name).filter(Boolean)
  if (names.length === 0) return FETCH_DESCRIPTION
  return `${FETCH_DESCRIPTION}\n\nAvailable secrets for authentication (use as \${abele_key:name} in url, headers, or body. In chats with listener data use headers because request bodies stay literal): ${names.join(', ')}`
}

export function createFetchTool(): AgentTool {
  const tool: Omit<AgentTool, 'description'> = {
    name: 'fetch',
    label: 'Fetch URL',
    parameters: {
      type: 'object',
      properties: {
        basicAuth: BASIC_AUTH_PARAMETER,
        url: { type: 'string', description: 'Full URL to request' },
        method: {
          type: 'string',
          description: 'HTTP method (default GET)',
          enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
        },
        headers: {
          type: 'object',
          description: 'Request headers as key-value pairs',
          additionalProperties: { type: 'string' },
        },
        body: {
          type: 'string',
          description: 'Request body (for POST/PUT/PATCH). Send JSON as a string.',
        },
        timeout_ms: {
          type: 'integer',
          description: 'Foreground deadline in milliseconds (default 30000, maximum 120000).',
          minimum: 1,
          maximum: MAX_TIMEOUT_MS,
        },
        background: {
          type: 'object',
          description:
            'Collect HTTP output after the turn ends, with no total deadline. Read it with manage_background_tasks.',
          required: ['format', 'purpose'],
          properties: {
            format: { type: 'string', enum: ['lines', 'ndjson', 'sse', 'poll'] },
            purpose: {
              type: 'string',
              description: 'Short purpose shown in the task list and wake divider.',
            },
            wake: { type: 'string', enum: ['completion', 'output'] },
            contains: { type: 'string', maxLength: 256 },
            idle_ms: { type: 'integer', minimum: 0, maximum: 86_400_000 },
            non_replayable: { type: 'boolean' },
            resume: {
              type: 'object',
              properties: { id_field: { type: 'string' }, cursor_param: { type: 'string' } },
            },
          },
        },
      },
      required: ['url'],
    },
    execute: async (id, params, signal, context) => {
      const rawUrl = params.url as string
      if (!rawUrl) throw new Error('Missing required parameter: url')
      const method = ((params.method as string) || 'GET').toUpperCase()
      const request = snapshotSecretRequest(
        fetchKeyParams(
          'fetch',
          {
            url: rawUrl,
            headers: (params.headers as Record<string, string>) || {},
            body: params.body as string | undefined,
            basicAuth: params.basicAuth as SecretRequest['basicAuth'],
          },
          context?.session
        )
      )
      if (params.background !== undefined) {
        if (params.timeout_ms !== undefined)
          throw new Error('timeout_ms is for foreground fetch. Background fetch uses idle_ms.')
        const session = context?.session
        if (!session || session.isAutomaticTurn || session.getToolMode('fetch') === 'off')
          throw new Error(
            'Background HTTP requires an enabled fetch tool in a human-started chat turn'
          )
        const options = backgroundOptions.parse(params.background)
        const once = context?.downloadKeyConsent
        if (once && (options.resume || options.format === 'poll'))
          throw new Error('Polling and reconnecting require persistent key consent')
        const url = new URL(request.url)
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
          throw new Error('Background HTTP requires an HTTP(S) URL without embedded credentials')
        if ((options.resume || options.format === 'poll') && method !== 'GET')
          throw new Error('Only GET can poll or resume background HTTP')
        if (options.format === 'sse' && (options.resume?.id_field || options.resume?.cursor_param))
          throw new Error('Resumable SSE uses native event IDs')
        if (options.format === 'lines' && options.resume)
          throw new Error('Line streams do not provide replay IDs')
        if (
          options.resume &&
          options.format !== 'sse' &&
          (!options.resume.id_field || !options.resume.cursor_param)
        )
          throw new Error('JSON replay requires id_field and cursor_param')
        if (options.format === 'poll' && !options.resume && !options.non_replayable)
          throw new Error(
            'Polling requires replay IDs or an explicit non_replayable service contract'
          )
        const info = secretRequestInfo(request)
        const prepared = prepareSecretRequest(request, once)
        const literalUrlKeys = savedKeysInUrl(request.url, AbeleConfig.getInstance())
        const keyValues = [...prepared.secretValues.filter(Boolean), ...literalUrlKeys]
        if (options.contains && keyValues.some((value) => options.contains?.includes(value)))
          throw new Error('A wake filter cannot include a saved key')
        const launch = {
          request,
          bindings: info.bindings,
          format: options.format,
          idleMs: options.idle_ms,
          resume: options.resume
            ? { idField: options.resume.id_field, cursorParam: options.resume.cursor_param }
            : undefined,
        }
        // The saved URL is the unresolved tool argument. Only key references may be
        // retained in authorization fields.
        const resumable = options.resume ? launch : undefined
        if (
          resumable &&
          (literalUrlKeys.length > 0 ||
            redactSecrets(JSON.stringify(request), keyValues) !== JSON.stringify(request) ||
            request.body !== undefined ||
            Object.entries(request.headers ?? {}).some(
              ([name, value]) =>
                !/^(accept|content-type)$/i.test(name) &&
                !/^(?:Bearer )?\$\{abele_key:[^}]+\}$/.test(value)
            ) ||
            (request.basicAuth && !/^\$\{abele_key:[^}]+\}$/.test(request.basicAuth.password)))
        )
          throw new Error(
            'Replay requires a request template without raw credentials in the URL, headers or body'
          )
        const anchor = session.branchLeafId ?? undefined
        const owner = await session.ensureDelegationParentId()
        await session.saveForRelease()
        if (resumable && !session.hasBackgroundRequestUrl(id, request.url))
          throw new Error('Replay requires the original URL in the saved tool call')
        signal?.throwIfAborted()
        const path = session.currentChatFile.value?.path
        if (!path || session.delegationParentId !== owner || !session.ownsBackgroundBranch(anchor))
          throw new Error('The saved chat branch changed before the request could start')
        const taskId = `http-${owner}-${anchor ?? 'root'}-${id}`
        const started = await vaultBackgroundCommands().registerHttp(taskId, owner, options, {
          node: '',
          nodeIdentity: '',
          stream: '',
          path,
          branchAnchor: anchor,
          title: redactSecrets(options.purpose, keyValues),
          commandLine: redactSecrets(
            `${method} ${url.origin}${resumable ? url.pathname : ''}`,
            keyValues
          ),
          http: { resumable },
        })
        if (started) {
          if (signal?.aborted || !session.ownsBackgroundBranch(anchor)) {
            await vaultBackgroundCommands().stopCommand(owner, taskId)
            throw new Error('Background HTTP admission was cancelled')
          }
          attachBackgroundHttp(
            taskId,
            launch,
            method,
            once,
            literalUrlKeys.length
              ? method
              : redactSecrets(`${method} ${url.origin}${url.pathname}`, keyValues)
          )
        }
        return {
          content: [{ type: 'text', text: JSON.stringify({ task_id: taskId, next_after: 0 }) }],
        }
      }
      const timeout = params.timeout_ms ?? DEFAULT_TIMEOUT_MS
      if (
        typeof timeout !== 'number' ||
        !Number.isInteger(timeout) ||
        timeout < 1 ||
        timeout > MAX_TIMEOUT_MS
      ) {
        throw new Error(`timeout_ms must be an integer from 1 to ${MAX_TIMEOUT_MS}`)
      }

      const prepared = prepareSecretRequest(request)
      const response = await requestUrl({
        ...prepared,
        method,
        timeoutMs: timeout,
        throw: false,
      }).catch((error: unknown) => {
        if (error instanceof Error && /^Request timed out/.test(error.message))
          throw new Error(
            `${error.message}. Use background mode to receive output while the request is open.`
          )
        throw error
      })

      let responseBody = ''
      const contentType = response.headers['content-type'] || ''

      if (contentType.includes('application/json')) {
        try {
          responseBody = JSON.stringify(response.json, null, 2)
        } catch {
          responseBody = response.text
        }
      } else {
        responseBody = response.text
      }

      responseBody = redactSecrets(responseBody, prepared.secretValues)
      if (responseBody.length > MAX_RESPONSE_SIZE) {
        responseBody = responseBody.slice(0, MAX_RESPONSE_SIZE) + '\n\n[... truncated]'
      }

      const result = [`HTTP ${response.status}`, responseBody].join('\n\n')

      const output = { content: [{ type: 'text' as const, text: result }] }
      const address = webAddress(request.url)
      if (
        address &&
        !prepared.secretValues.length &&
        response.status >= 200 &&
        response.status < 300
      ) {
        const title = /<title[^>]*>([^<]{1,200})<\/title>/i
          .exec(responseBody.slice(0, 8192))?.[1]
          ?.trim()
        toolWebPages.set(output, { url: address.href, title })
      }
      return output
    },
  }
  return describedLazily(tool, describe)
}
