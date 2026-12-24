import type { AbeleSettings } from '@/services/AbeleConfig'
import type { RequestUrlParam } from 'obsidian'
import { UiError, uiMessage, type UiMessage } from '@/i18n/streamBErrors'
import { basicCredentials } from './basicAuth'
import { canAllowHttp, checkKeyTransport } from './keyTransport'
import { secrets } from './SecretStore'
import { httpOrigin, type Destination } from './DestinationPolicy'
import { destinationPolicy as policy, refusedDestinations } from './destinationStorage'
import {
  clearUnconfirmed,
  noteEditByAgent,
  noteEditByPerson,
  noteImport,
  serviceDestinations,
  snapshotServiceAddresses,
  unconfirmedDestinations,
} from './serviceAddresses'
export type { Destination } from './DestinationPolicy'
export interface RequestKeyConsent {
  origin: string
  keyIds: readonly string[]
}

/**
 * Says that a request is the plugin's own service sending its own key. Compared by identity, so
 * nothing an agent or a script puts into a request can pass for it.
 */
export const SERVICE_REQUEST: RequestKeyConsent = Object.freeze({ origin: '', keyIds: [] })

export const samePair = (a: Destination, b: { keyId: string; origin: string }): boolean =>
  a.keyId === b.keyId && a.origin === b.origin

/** The configured recipient of every service key, excluding GitHub's separate transport. */
export function keyDestinations(settings: AbeleSettings): Destination[] {
  const named = (settings.ai?.secrets ?? []).flatMap((secret) =>
    (secret.allowedOrigins ?? []).flatMap((address) => {
      const origin = httpOrigin(address)
      return secret.keyId && origin
        ? [{ keyId: secret.keyId, name: secret.name || 'Saved key', origin }]
        : []
    })
  )
  return [...serviceDestinations(settings), ...named]
}
export function initializeDestinations(settings: AbeleSettings): void {
  policy().initialize(keyDestinations(settings))
}
/** A person took this pair away on this device, and it has not been allowed since. */
export function destinationRefused(destination: Destination): boolean {
  return refusedDestinations().has(destination)
}
export function acceptDestinations(destinations: Destination[]): void {
  policy().accept(destinations)
  refusedDestinations().remove(destinations)
}
export function destinationAccepted(destination: Destination): boolean {
  return policy().pending([destination]).length === 0
}
export function forgetDestination(destination: Destination): void {
  policy().forget(destination)
}
/** A person took this permission away: unlike an address never asked about, it stays closed. */
export function refuseDestination(destination: Destination): void {
  policy().forget(destination)
  refusedDestinations().add(destination)
}

/** Why a service key does not go to its address; null when the settings are enough. */
function serviceWait(
  destination: Destination,
  settings: AbeleSettings
): 'unconfirmed' | 'refused' | null {
  if (unconfirmedDestinations(settings).some((one) => samePair(one, destination)))
    return 'unconfirmed'
  return refusedDestinations().has(destination) ? 'refused' : null
}

/** What is said about a waiting key, with the key itself beside the words, never in them. */
type WaitMessage = UiMessage & { readonly destination: Destination }

const waitMessage = (destination: Destination, wait: 'unconfirmed' | 'refused'): WaitMessage => {
  const { name, origin } = destination
  const message =
    wait === 'refused'
      ? uiMessage('streamBError.keyAddressRefused', { name, origin })
      : uiMessage('streamBError.keyAddressWaits', { name, origin })
  return { ...message, destination }
}

/** The key a shown error is about, when the error was a waiting key. */
export const waitingKeyOf = (message: UiMessage | null | undefined): Destination | undefined =>
  message && 'destination' in message ? (message as WaitMessage).destination : undefined

/** A service's key was not sent, and one button allows exactly this address. */
export class KeyAddressWaits extends UiError {
  constructor(
    readonly destination: Destination,
    wait: 'unconfirmed' | 'refused'
  ) {
    super(waitMessage(destination, wait))
  }
}

export interface WaitingService {
  destination: Destination
  message: WaitMessage
}

/** Every service whose key waits for a person on this device. */
export function waitingServices(settings: AbeleSettings): WaitingService[] {
  const seen = new Set<string>()
  return serviceDestinations(settings).flatMap((destination) => {
    const wait = serviceWait(destination, settings)
    const pair = JSON.stringify([destination.keyId, destination.origin])
    if (!wait || seen.has(pair)) return []
    seen.add(pair)
    return [{ destination, message: waitMessage(destination, wait) }]
  })
}

/**
 * The wait an error is about: the key that failed when the error names it. A reopened chat has
 * only the English text, which counts when it can mean one key and no other.
 */
export function waitingServiceFor(
  error: string,
  settings: AbeleSettings,
  failed?: Destination
): WaitingService | undefined {
  const waiting = waitingServices(settings)
  if (failed) return waiting.find(({ destination }) => samePair(destination, failed))
  const same = waiting.filter(({ message }) => new UiError(message).message === error)
  return same.length === 1 ? same[0] : undefined
}

/** Services whose key goes to the address in the settings, for the review to show. */
export function allowedServices(settings: AbeleSettings): Destination[] {
  return serviceDestinations(settings).filter((destination) => {
    if (serviceWait(destination, settings)) return false
    try {
      checkKeyTransport(destination.origin)
      return true
    } catch {
      return false
    }
  })
}

/** A person allows this one key at this one address. The caller saves the settings. */
export function allowServiceAddress(settings: AbeleSettings, destination: Destination): void {
  clearUnconfirmed(settings, destination)
  acceptDestinations([destination])
}

/** A key typed beside an address allows that address, however it came. True when it had waited. */
export function allowTypedKey(
  settings: AbeleSettings,
  keyId: string | undefined,
  address: string | undefined
): boolean {
  const origin = address ? httpOrigin(address) : null
  const destination =
    origin && serviceDestinations(settings).find((one) => samePair(one, { keyId, origin }))
  if (!destination) return false
  const waited = !!serviceWait(destination, settings)
  allowServiceAddress(settings, destination)
  return waited
}

export function pendingDestinations(settings: AbeleSettings): Destination[] {
  const services = serviceDestinations(settings)
  const destinations = keyDestinations(settings)
  const named = destinations.slice(services.length)
  const waiting = [
    ...services.filter((one) => serviceWait(one, settings)),
    ...policy()
      .pending(named)
      .filter((one) => !services.some((service) => samePair(service, one))),
  ]
  return destinations.filter((d) => {
    if (waiting.some((one) => samePair(one, d))) return true
    try {
      checkKeyTransport(d.origin)
      return false
    } catch {
      return true
    }
  })
}
function acceptIntroduced(before: Destination[], after: Destination[]): void {
  const previous = new Set(before.map((d) => JSON.stringify([d.keyId, d.origin])))
  acceptDestinations(after.filter((d) => !previous.has(JSON.stringify([d.keyId, d.origin]))))
}

/**
 * An edit made on a settings screen. An address it introduces is the person's own choice; one
 * that already waits and is still there keeps waiting. The device's list is told too, for
 * requests an agent or a script makes with the same key.
 */
export function editAsPerson(
  settings: AbeleSettings,
  apply: () => void,
  options: { accept?: boolean } = {}
): void {
  const before = keyDestinations(settings)
  const snapshot = snapshotServiceAddresses(settings)
  apply()
  noteEditByPerson(settings, snapshot)
  if (options.accept !== false) acceptIntroduced(before, keyDestinations(settings))
}

/** An edit made by an agent's tool: a service address it introduces waits for the person. */
export function editAsAgent<T>(settings: AbeleSettings, apply: () => T): T {
  const snapshot = snapshotServiceAddresses(settings)
  try {
    return apply()
  } finally {
    noteEditByAgent(settings, snapshot)
  }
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
/**
 * Taking in a settings file. Begun before anything of it is written, finished once its settings
 * and keys are in and before they are saved.
 */
export function beginImport(settings: AbeleSettings) {
  const snapshot = snapshotServiceAddresses(settings)
  const store = secrets()
  return {
    /** Called with the file's settings applied and its keys stored. */
    finish(broughtIds: string[], brought: Record<string, string>): void {
      noteImport(
        settings,
        snapshot,
        (keyId) =>
          broughtIds.includes(keyId) && !!brought[keyId] && store.get(keyId) === brought[keyId]
      )
    },
  }
}

/** The plugin's own service sending its own key: the settings say where, and that is enough. */
function checkServiceKey(keyId: string, url: string, settings: AbeleSettings): void {
  const origin = httpOrigin(url)
  const destination = serviceDestinations(settings).find((one) => samePair(one, { keyId, origin }))
  if (!destination) {
    checkKeyDestination(keyId, url, settings)
    return
  }
  checkKeyTransport(url)
  if (keyId.startsWith('abele-store-key')) throw new Error('The secret store key cannot be sent')
  const wait = serviceWait(destination, settings)
  if (wait) throw new KeyAddressWaits(destination, wait)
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
  const service = consent === SERVICE_REQUEST
  /** One value kept under two names: a service may send it when either name allows the address. */
  const checked = new Map<string, unknown>()
  for (const keyId of requestKeyIds(settings)) {
    const value = secrets().get(keyId)
    if (!value) continue
    const matchedBasic = basics.filter(({ credentials }) => credentials?.password === value)
    if (
      headers.some((h) => h.includes(value)) ||
      basics.some(({ header }) => header === value) ||
      matchedBasic.length
    ) {
      if (service) {
        if (checked.get(value) !== null) {
          try {
            checkServiceKey(keyId, request.url, settings)
            checked.set(value, null)
          } catch (error) {
            if (!(checked.get(value) instanceof KeyAddressWaits)) checked.set(value, error)
          }
        }
      } else checkKeyDestination(keyId, request.url, settings, consent)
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
  for (const error of checked.values()) if (error) throw error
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
): { apiKey: string; keyError?: string; waitingKey?: Destination } {
  try {
    return { apiKey: keyFor(keyId, url, settings) }
  } catch (error) {
    return {
      apiKey: '',
      keyError: (error as Error).message,
      ...(error instanceof KeyAddressWaits ? { waitingKey: error.destination } : {}),
    }
  }
}
export function keyFor(keyId: string, url: string, settings: AbeleSettings): string {
  const value = keyId ? secrets().get(keyId) : ''
  if (!value) return ''
  checkServiceKey(keyId, url, settings)
  return value
}
