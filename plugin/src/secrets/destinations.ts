import type { AbeleSettings } from '@/services/AbeleConfig'
import type { RequestUrlParam } from 'obsidian'
import { basicCredentials } from './basicAuth'
import { canAllowHttp, checkKeyTransport } from './keyTransport'
import { IMAGE_API_DEFAULTS } from '@/ai/types'
import { DEFAULT_TRANSCRIPTION } from '@/ai/transcription'
import { secrets } from './SecretStore'
import { FIREFLY_TOKEN_KEY_ID } from './legacy'
import { httpOrigin, type Destination } from './DestinationPolicy'
import { destinationPolicy as policy } from './destinationStorage'
import { mcpSecretIds } from '@/ai/mcp/headerSecrets'
export type { Destination } from './DestinationPolicy'
export interface RequestKeyConsent {
  origin: string
  keyIds: readonly string[]
}

/** The configured recipient of every service key, excluding GitHub's separate transport. */
export function keyDestinations(settings: AbeleSettings): Destination[] {
  const result: Destination[] = []
  const add = (keyId: string | undefined, name: string, address: string | undefined) => {
    const origin = address ? httpOrigin(address) : null
    if (keyId && origin) result.push({ keyId, name, origin })
  }
  const ai = settings.ai
  for (const p of ai?.providers ?? []) add(p.apiKeyId, p.name || 'AI provider', p.baseUrl)
  for (const p of ai?.imageProviders ?? [])
    add(p.apiKeyId, p.name || 'Image provider', p.endpoint || IMAGE_API_DEFAULTS[p.apiType])
  add(
    ai?.voice?.apiKeyId || DEFAULT_TRANSCRIPTION.apiKeyId,
    'Voice input',
    ai?.voice?.endpoint || DEFAULT_TRANSCRIPTION.endpoint
  )
  add(ai?.voice?.speechApiKeyId, 'Speech-to-text server', ai?.voice?.speechEndpoint)
  add(ai?.braveSearchApiKey, 'Brave Search', 'https://api.search.brave.com')
  add(FIREFLY_TOKEN_KEY_ID, 'Firefly III', settings.fireflyBaseUrl)
  for (const secret of ai?.secrets ?? []) {
    for (const origin of secret.allowedOrigins ?? [])
      add(secret.keyId, secret.name || 'Saved key', origin)
  }
  for (const server of ai?.mcpServers ?? [])
    for (const id of mcpSecretIds(server)) add(id, server.name || 'MCP server', server.url)
  for (const feed of settings.calendars?.feeds ?? []) {
    if (feed.source === 'caldav') add(feed.keyId, feed.name || 'Calendar', feed.server)
  }
  return result
}
export function initializeDestinations(settings: AbeleSettings): void {
  policy().initialize(keyDestinations(settings))
}
export function acceptDestinations(destinations: Destination[]): void {
  policy().accept(destinations)
}
export function destinationAccepted(destination: Destination): boolean {
  return policy().pending([destination]).length === 0
}
export function forgetDestination(destination: Destination): void {
  policy().forget(destination)
}
export function pendingDestinations(settings: AbeleSettings): Destination[] {
  const destinations = keyDestinations(settings)
  const pending = policy().pending(destinations)
  return destinations.filter((d) => {
    if (pending.includes(d)) return true
    try {
      checkKeyTransport(d.origin)
      return false
    } catch {
      return true
    }
  })
}
export function acceptIntroducedDestinations(before: Destination[], after: Destination[]): void {
  const previous = new Set(before.map((d) => JSON.stringify([d.keyId, d.origin])))
  acceptDestinations(after.filter((d) => !previous.has(JSON.stringify([d.keyId, d.origin]))))
}
export function checkKeyDestination(
  keyId: string,
  url: string,
  settings: AbeleSettings,
  consent?: RequestKeyConsent
): void {
  checkKeyTransport(url)
  const approvedOnce = consent?.origin === httpOrigin(url) && consent.keyIds.includes(keyId)
  policy().check(keyId, url, keyDestinations(settings), approvedOnce)
}
/** Also protects service clients passed a cached or manually assembled credential header. */
function requestKeyIds(settings: AbeleSettings): Set<string> {
  return new Set([
    ...keyDestinations(settings).map((destination) => destination.keyId),
    ...(settings.ai?.secrets ?? []).map((secret) => secret.keyId),
  ])
}

export function savedKeysInUrl(url: string, settings: AbeleSettings): string[] {
  const decoded = url.replace(/(?:%[0-9a-f]{2})+/gi, (escaped) => {
    try {
      return decodeURIComponent(escaped)
    } catch {
      return escaped.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16))
      )
    }
  })
  const values: string[] = []
  for (const id of requestKeyIds(settings)) {
    const value = secrets().get(id)
    if (value && (url.includes(value) || decoded.includes(value))) values.push(value)
  }
  return values
}

export function checkRequestDestinations(
  request: RequestUrlParam,
  settings: AbeleSettings,
  consent?: RequestKeyConsent
): string[] {
  const carried: string[] = []
  const entries = Object.entries(request.headers ?? {})
  const basics = entries
    .filter(
      ([name, header]) =>
        /^(authorization|proxy-authorization)$/i.test(name) && /^Basic(?:\s|$)/i.test(header)
    )
    .map(([, header]) => ({ header, credentials: basicCredentials(header) }))
  const basicHeaders = new Set(basics.map(({ header }) => header))
  const headers = Object.values(request.headers ?? {}).filter((header) => !basicHeaders.has(header))
  const credentialHeaders = Object.entries(request.headers ?? {})
    .filter(
      ([name, value]) =>
        value.replace(/^Bearer\s*/i, '').trim() &&
        /^(authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token|x-subscription-token)$/i.test(
          name
        )
    )
    .map(([, value]) => value)
  if (credentialHeaders.length) checkKeyTransport(request.url)
  const recognised = new Set<string>()
  for (const keyId of requestKeyIds(settings)) {
    const value = secrets().get(keyId)
    if (!value) continue
    const matchedBasic = basics.filter(({ credentials }) => credentials?.password === value)
    if (
      headers.some((h) => h.includes(value)) ||
      basics.some(({ header }) => header === value) ||
      matchedBasic.length
    ) {
      checkKeyDestination(keyId, request.url, settings, consent)
      carried.push(value)
      for (const { header, credentials } of matchedBasic) {
        recognised.add(header)
        carried.push(
          header,
          header.replace(/^Basic[ \t]+/i, ''),
          `${credentials.username}:${value}`
        )
      }
      // Home-network transport consent is not consent for arbitrary other credentials.
      for (const header of credentialHeaders) {
        if (header === value || header.replace(/^Bearer\s+/i, '') === value) recognised.add(header)
      }
    }
  }
  if (canAllowHttp(request.url) && credentialHeaders.some((header) => !recognised.has(header)))
    throw new Error(
      'Choose or explicitly save this key and address in Review key destinations, then retry'
    )
  return carried
}

export function providerKey(
  keyId: string,
  url: string,
  settings: AbeleSettings
): { apiKey: string; keyError?: string } {
  try {
    return { apiKey: keyFor(keyId, url, settings) }
  } catch (error) {
    return { apiKey: '', keyError: (error as Error).message }
  }
}
export function keyFor(keyId: string, url: string, settings: AbeleSettings): string {
  const value = keyId ? secrets().get(keyId) : ''
  if (!value) return ''
  // Also serves callers initialized before the plugin's startup adapter in embedded clients.
  initializeDestinations(settings)
  checkKeyDestination(keyId, url, settings)
  return value
}
