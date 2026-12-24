/**
 * Where the plugin's own services send their keys.
 *
 * A service sends its key to the address set for it in the settings, on every device, without a
 * question. The exception is an address no person chose: one an agent, a script or an imported
 * file put there. It is noted as unconfirmed in the setting it belongs to, so the note travels
 * with the address and every device waits, until a person edits the address or allows it.
 *
 * This says nothing about a request an agent or a script makes with a key in it; that is
 * `DestinationPolicy`, which stays on the device.
 */
import type { AbeleSettings } from '@/services/AbeleConfig'
import { IMAGE_API_DEFAULTS } from '@/ai/types'
import { DEFAULT_TRANSCRIPTION } from '@/ai/transcription'
import { mcpSecretIds } from '@/ai/mcp/headerSecrets'
import { FIREFLY_TOKEN_KEY_ID } from './legacy'
import { httpOrigin, type Destination } from './DestinationPolicy'
import type { UnconfirmedAddress } from './unconfirmedAddress'

interface ServiceSlot extends Destination {
  /** The setting's own note, or null where the address is the plugin's and cannot be changed. */
  note: { read(): UnconfirmedAddress[]; write(next: UnconfirmedAddress[]): void } | null
}

type Noted = { unconfirmedAddresses?: UnconfirmedAddress[] }

function noteOn(owner: Noted): ServiceSlot['note'] {
  return {
    read: () => owner.unconfirmedAddresses ?? [],
    write: (next) => {
      if (next.length) owner.unconfirmedAddresses = next
      else delete owner.unconfirmedAddresses
    },
  }
}

const pairOf = ({ keyId, origin }: { keyId: string; origin: string }): string =>
  JSON.stringify([keyId, origin])

/** Every service key with its configured address, and the note kept beside that address. */
function serviceSlots(settings: AbeleSettings): ServiceSlot[] {
  const slots: ServiceSlot[] = []
  const add = (
    keyId: string | undefined,
    name: string,
    address: string | undefined,
    note: ServiceSlot['note']
  ) => {
    const origin = address ? httpOrigin(address) : null
    if (keyId && origin) slots.push({ keyId, name, origin, note })
  }
  const ai = settings.ai
  for (const p of ai?.providers ?? [])
    add(p.apiKeyId, p.name || 'AI provider', p.baseUrl, noteOn(p))
  for (const p of ai?.imageProviders ?? [])
    add(
      p.apiKeyId,
      p.name || 'Image provider',
      p.endpoint || IMAGE_API_DEFAULTS[p.apiType],
      noteOn(p)
    )
  const voice = ai?.voice
  add(
    voice?.apiKeyId || DEFAULT_TRANSCRIPTION.apiKeyId,
    'Voice input',
    voice?.endpoint || DEFAULT_TRANSCRIPTION.endpoint,
    voice ? noteOn(voice) : null
  )
  if (voice) add(voice.speechApiKeyId, 'Speech-to-text server', voice.speechEndpoint, noteOn(voice))
  add(ai?.braveSearchApiKey, 'Brave Search', 'https://api.search.brave.com', null)
  add(FIREFLY_TOKEN_KEY_ID, 'Firefly III', settings.fireflyBaseUrl, {
    read: () => settings.fireflyUnconfirmedAddresses ?? [],
    write: (next) => {
      if (next.length) settings.fireflyUnconfirmedAddresses = next
      else delete settings.fireflyUnconfirmedAddresses
    },
  })
  for (const server of ai?.mcpServers ?? [])
    for (const id of mcpSecretIds(server))
      add(id, server.name || 'MCP server', server.url, noteOn(server))
  for (const feed of settings.calendars?.feeds ?? [])
    if (feed.source === 'caldav')
      add(feed.keyId, feed.name || 'Calendar', feed.server, noteOn(feed))
  return slots
}

const isNoted = (slot: ServiceSlot): boolean =>
  slot.note?.read().some((one) => pairOf(one) === pairOf(slot)) ?? false

/** Service keys and their addresses, each pair once per service that uses it. */
export const serviceDestinations = (settings: AbeleSettings): Destination[] =>
  serviceSlots(settings).map(({ keyId, name, origin }) => ({ keyId, name, origin }))

/** The addresses waiting for a person, whichever device they were changed on. */
export function unconfirmedDestinations(settings: AbeleSettings): Destination[] {
  const found = new Map<string, Destination>()
  for (const slot of serviceSlots(settings))
    if (isNoted(slot) && !found.has(pairOf(slot)))
      found.set(pairOf(slot), { keyId: slot.keyId, name: slot.name, origin: slot.origin })
  return [...found.values()]
}

/** What the settings allowed before an edit, taken while they still say it. */
export interface ServiceAddressSnapshot {
  all: Set<string>
  allowed: Set<string>
}

export function snapshotServiceAddresses(settings: AbeleSettings): ServiceAddressSnapshot {
  const slots = serviceSlots(settings)
  const held = new Set(slots.filter(isNoted).map(pairOf))
  return {
    all: new Set(slots.map(pairOf)),
    // Where a named key may go is a separate permission, which the device may not have confirmed.
    allowed: new Set(slots.map(pairOf).filter((pair) => !held.has(pair))),
  }
}

/** Makes the notes say exactly which pairs wait. Notes for addresses no longer set are dropped. */
function rewriteNotes(settings: AbeleSettings, waits: (slot: ServiceSlot) => boolean): void {
  const slots = serviceSlots(settings)
  const held = new Set(slots.filter(waits).map(pairOf))
  // Slots of one setting (both voice connections, an MCP server's headers) share one note, so
  // every note is emptied before any is written.
  for (const slot of slots) slot.note?.write([])
  for (const slot of slots) {
    if (!slot.note || !held.has(pairOf(slot)) || isNoted(slot)) continue
    slot.note.write([...slot.note.read(), { keyId: slot.keyId, origin: slot.origin }])
  }
}

/**
 * After a person's edit: an address they put in is theirs and needs nothing more, while one that
 * was waiting before and is still there keeps waiting. Saving another setting approves nothing.
 */
export function noteEditByPerson(settings: AbeleSettings, before: ServiceAddressSnapshot): void {
  rewriteNotes(settings, (slot) => {
    const pair = pairOf(slot)
    return before.all.has(pair) && !before.allowed.has(pair)
  })
}

/** After an agent's or a script's edit: every pair the settings did not allow before waits. */
export function noteEditByAgent(settings: AbeleSettings, before: ServiceAddressSnapshot): void {
  rewriteNotes(settings, (slot) => !before.allowed.has(pairOf(slot)))
}

/**
 * After an import: a new address waits unless the file brought its key too. That holds even when
 * the key is not on this device: the settings may travel to one that has it. What the file notes
 * as waiting waits here too.
 */
export function noteImport(
  settings: AbeleSettings,
  before: ServiceAddressSnapshot,
  brought: (keyId: string) => boolean
): void {
  const arrivedWaiting = new Set(unconfirmedDestinations(settings).map(pairOf))
  rewriteNotes(
    settings,
    (slot) =>
      !before.allowed.has(pairOf(slot)) &&
      (arrivedWaiting.has(pairOf(slot)) || !brought(slot.keyId))
  )
}

/** Clears the wait for this one key and address, wherever the settings use the pair. */
export function clearUnconfirmed(
  settings: AbeleSettings,
  pair: { keyId: string; origin: string }
): void {
  const waiting = new Set(unconfirmedDestinations(settings).map(pairOf))
  waiting.delete(pairOf(pair))
  rewriteNotes(settings, (slot) => waiting.has(pairOf(slot)))
}

/** Puts the wait back after an approval that could not be saved, in the settings as they are now. */
export function restoreUnconfirmed(
  settings: AbeleSettings,
  pair: { keyId: string; origin: string }
): void {
  const waiting = new Set([...unconfirmedDestinations(settings), pair].map(pairOf))
  rewriteNotes(settings, (slot) => waiting.has(pairOf(slot)))
}
