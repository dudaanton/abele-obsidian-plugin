import { secrets } from '@/secrets/SecretStore'
import { mcpToolBindings } from '@/ai/mcp/permissions'
import { AbeleConfig } from '@/services/AbeleConfig'
import {
  checkKeyDestination,
  checkRequestDestinations,
  initializeDestinations,
  type RequestKeyConsent,
} from '@/secrets/destinations'
import { httpOrigin } from '@/secrets/DestinationPolicy'
import { encodeBasicCredentials } from '@/secrets/basicAuth'
import { allowNamedKeyRecipients, type NamedKeyBinding } from '@/secrets/manualConsent'
import { checkKeyTransport } from '@/secrets/keyTransport'
import { fillFormKeys } from '@/requests/resolve'

const PLACEHOLDER = /\$\{abele_key:([^}]+)\}/g
const KEY_TOOLS = new Set(['fetch', 'download_image', 'download_file'])
export const isDownloadTool = (name: string): boolean =>
  name === 'download_image' || name === 'download_file'

export function canSendSavedKeyOnce(name: string, args: Record<string, unknown>): boolean {
  if (isDownloadTool(name)) return true
  const background = args.background
  return (
    name === 'fetch' &&
    !!background &&
    typeof background === 'object' &&
    !('resume' in background) &&
    (!('format' in background) || background.format !== 'poll')
  )
}

export interface DownloadKeyRecipient {
  origin: string
  bindings: NamedKeyBinding[]
}

export interface DownloadKeyApproval extends DownloadKeyRecipient {
  /** Require existing destination permission while still enforcing the approved identity. */
  requireRemembered?: true
}

export class DownloadKeyBindingChanged extends Error {}

export function downloadKeyRecipient(
  name: string,
  args: unknown
): DownloadKeyRecipient | undefined {
  if (!isDownloadTool(name)) return
  const request = secretRequestForTool(name, args)
  if (!request || !secretNames(request).length) return
  const { origin, bindings } = secretRequestInfo(request)
  return { origin, bindings }
}
export function secretNames(value: unknown, pattern = PLACEHOLDER): string[] {
  if (typeof value === 'string') return [...value.matchAll(pattern)].map((m) => m[1])
  if (value && typeof value === 'object') {
    const fields = (value as SecretRequest)[literalFetchBody]
      ? Object.values({ ...value, body: undefined })
      : Object.values(value)
    return [...new Set(fields.flatMap((field) => secretNames(field, pattern)))]
  }
  return []
}
export function secretRequestForTool(tool: string, args: unknown): SecretRequest | null {
  if (KEY_TOOLS.has(tool)) {
    if (!args || typeof args !== 'object') return null
    const request = snapshotSecretRequest(args as SecretRequest)
    if (tool === 'download_image') delete request.body
    return request
  }
  if (tool.startsWith('mcp_')) {
    const server = mcpToolBindings(AbeleConfig.getInstance().ai?.mcpServers).find(
      (binding) => binding.name === tool
    )?.server
    if (server) return snapshotSecretRequest({ url: server.url, headers: server.headers })
  }
  return null
}
export function needsSecretApproval(tool: string, args: unknown): boolean {
  return savedKeyApproval(tool, args) === true
}

/** Whether the saved keys need consent, or null when the tool call uses no named key. */
export function savedKeyApproval(tool: string, args: unknown): boolean | null {
  const request = secretRequestForTool(tool, args)
  if (!request || !secretNames(request).length) return null
  try {
    return secretRequestInfo(request).missing.length > 0
  } catch {
    // Invalid recipients or unknown keys must not bypass the human approval boundary.
    return true
  }
}
// Only code from the approved script gets the per-invocation placeholder prefix.
export const scriptKeyPattern = Symbol('scriptKeyPattern')
export const literalFetchBody = Symbol('literalFetchBody')
/** The body is a form: a key's value goes in as one part of its field. */
export const formBody = Symbol('formBody')
export function fetchKeyParams<T extends Record<string, unknown> | undefined>(
  name: string,
  args: T,
  session?: { readonly hasListenerData: boolean } | null
): T {
  return name === 'fetch' &&
    typeof args?.body === 'string' &&
    args.body.includes('${abele_key:') &&
    session?.hasListenerData
    ? { ...args, [literalFetchBody]: true }
    : args
}
export interface SecretRequest {
  [literalFetchBody]?: boolean
  [formBody]?: boolean
  [scriptKeyPattern]?: RegExp
  url: string
  headers?: Record<string, string>
  body?: string
  basicAuth?: { username: string; password: string }
}
/** Keep the recipient and unresolved credentials fixed while a human question is pending. */
export function snapshotSecretRequest(request: SecretRequest): SecretRequest {
  return {
    ...(request[literalFetchBody] ? { [literalFetchBody]: true } : {}),
    ...(request[formBody] ? { [formBody]: true } : {}),
    ...(request[scriptKeyPattern] ? { [scriptKeyPattern]: request[scriptKeyPattern] } : {}),
    url: request.url,
    headers: { ...request.headers },
    body: request.body,
    ...(request.basicAuth
      ? {
          basicAuth: { username: request.basicAuth.username, password: request.basicAuth.password },
        }
      : {}),
  }
}
function named(name: string) {
  const secret = AbeleConfig.getInstance().ai?.secrets?.find((s) => s.name === name)
  if (!secret?.keyId) throw new Error(`No saved key named ${name}`)
  return secret
}
/** No values are read when preparing an approval. Placeholders cannot choose the recipient. */
export function secretRequestInfo(request: SecretRequest) {
  if (request.basicAuth) {
    const { username, password } = request.basicAuth
    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      secretNames(username, request[scriptKeyPattern]).length
    )
      throw new Error(
        'Basic authentication requires a plain username and a password or saved-password placeholder'
      )
    if (Object.keys(request.headers ?? {}).some((name) => /^authorization$/i.test(name)))
      throw new Error('Choose Basic authentication or an Authorization header, not both')
    encodeBasicCredentials(username, password)
  }
  const names = [...new Set(secretNames(request, request[scriptKeyPattern]))]
  const origin = httpOrigin(request.url)
  if (!origin && names.length)
    throw new Error('A saved key cannot choose the address or URL credentials')
  return {
    origin: origin ?? '',
    names,
    bindings: names.map((name) => ({ name, keyId: named(name).keyId })),
    missing: names.filter((name) => {
      const secret = named(name)
      try {
        if (!(secret.allowedOrigins ?? []).includes(origin!)) return true
        checkKeyDestination(secret.keyId, origin!, AbeleConfig.getInstance())
        return false
      } catch {
        return true
      }
    }),
  }
}
/** Only a direct UI action calls this; remember both the configured origin and local trust. */
export function allowSecretOrigin(name: string, url: string, signal?: AbortSignal): Promise<void> {
  // Unencrypted transport still requires the warning and explicit action in destination review.
  checkKeyTransport(url)
  return allowNamedKeyRecipients([{ name, keyId: named(name).keyId }], url, signal)
}

export function validateSecretBindings(request: SecretRequest, expected: NamedKeyBinding[]): void {
  if (JSON.stringify(secretRequestInfo(request).bindings) !== JSON.stringify(expected))
    throw new Error('The saved key binding changed; review the request again')
}

/** Freeze all named identities before entering the persistence queue, and approve them atomically. */
export function allowSecretRequestOrigins(
  request: SecretRequest,
  bindings: NamedKeyBinding[],
  signal?: AbortSignal,
  validateRequest?: () => void,
  onCommitted?: () => void
): Promise<void> {
  const fixed = snapshotSecretRequest(request)
  const captured = bindings.map((binding) => ({ ...binding }))
  const origin = httpOrigin(fixed.url)
  if (!origin) throw new Error('A saved key requires an HTTP(S) recipient')
  checkKeyTransport(origin)
  validateSecretBindings(fixed, captured)
  return allowNamedKeyRecipients(
    captured,
    origin,
    signal,
    () => {
      validateSecretBindings(fixed, captured)
      validateRequest?.()
    },
    onCommitted
  )
}

export function prepareSecretRequest(
  request: SecretRequest,
  approval?: DownloadKeyApproval
): SecretRequest & {
  headers: Record<string, string>
  secretValues: string[]
  keyConsent?: RequestKeyConsent
} {
  request = snapshotSecretRequest(request)
  const info = secretRequestInfo(request)
  if (approval) {
    if (approval.origin !== info.origin)
      throw new DownloadKeyBindingChanged(
        'The saved key recipient changed; review the request again'
      )
    if (JSON.stringify(info.bindings) !== JSON.stringify(approval.bindings))
      throw new DownloadKeyBindingChanged('The saved key binding changed; review the request again')
  }
  const keyConsent =
    approval && !approval.requireRemembered
      ? {
          origin: approval.origin,
          keyIds: approval.bindings.map(({ keyId }) => keyId),
        }
      : undefined
  if (keyConsent) checkKeyTransport(info.origin)
  const config = AbeleConfig.getInstance()
  if (info.names.length) initializeDestinations(config)
  const values = new Map<string, string>()
  for (const { name, keyId } of info.bindings) {
    const secret = named(name)
    if (secret.keyId !== keyId)
      throw new DownloadKeyBindingChanged('The saved key binding changed; review the request again')
    if (!keyConsent) {
      if (!(secret.allowedOrigins ?? []).includes(info.origin))
        throw new Error(`Saved key ${name} is not allowed at ${info.origin}`)
    }
    checkKeyDestination(keyId, info.origin, config, keyConsent)
    const value = secrets().get(keyId)
    if (!value) throw new Error(`Saved key ${name} has no value on this device`)
    values.set(name, value)
  }
  const pattern = request[scriptKeyPattern] ?? PLACEHOLDER
  const fill = (text: string) => text.replace(pattern, (_, name: string) => values.get(name) ?? '')
  const url = fill(request.url)
  if (info.names.length && httpOrigin(url) !== info.origin)
    throw new Error('A saved key cannot change the recipient')
  const headers = Object.fromEntries(
    Object.entries(request.headers ?? {}).map(([k, v]) => [k, fill(v)])
  )
  const derived: string[] = []
  if (request.basicAuth) {
    const password = fill(request.basicAuth.password)
    const credentials = `${request.basicAuth.username}:${password}`
    const header = encodeBasicCredentials(request.basicAuth.username, password)
    headers.Authorization = header
    // Transformation output must be tracked even when several placeholders compose a password.
    derived.push(password, credentials, header, header.slice(6))
  }
  const prepared = {
    url,
    headers,
    body:
      request.body === undefined || request[literalFetchBody]
        ? request.body
        : request[formBody]
          ? fillFormKeys(request.body, pattern, (name) => values.get(name) ?? '')
          : fill(request.body),
  }
  return {
    ...prepared,
    ...(keyConsent ? { keyConsent } : {}),
    secretValues: [
      ...new Set([
        ...values.values(),
        ...derived,
        ...checkRequestDestinations(prepared, config, keyConsent),
      ]),
    ],
  }
}

/** Configured service headers also need an explicit recipient; never expand a free string. */
export function substituteSecrets(text: string, destination?: string): string {
  if (!secretNames(text).length) return text
  if (!destination) throw new Error('Saved key substitution requires a destination')
  return prepareSecretRequest({ url: destination, headers: { value: text } }).headers.value
}
export function redactSecrets(text: string, values: string[]): string {
  for (const value of [...values].sort((a, b) => b.length - a.length))
    if (value) text = text.split(value).join('[saved key]')
  return text
}
