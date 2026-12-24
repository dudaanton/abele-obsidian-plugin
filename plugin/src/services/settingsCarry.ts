/**
 * What a settings file leaves unsaid.
 *
 * Every version writes the settings it knows, so a file saved by an older one lacks the settings
 * added since. That is not those settings put back to their defaults: the sender never knew them,
 * and the value this device has stays. The other way round, what a newer version wrote is carried
 * through by this one, so that saving here does not take it away from the device that uses it.
 */
import { isPrototypeName } from '@/helpers/prototypeNames'
import { isSettingsObject } from './settingsFile'
import { DEFAULT_SETTINGS } from './settingsShape'

type Fields = Record<string, unknown>

/**
 * The settings written only when they hold something, so a file without one says so:
 * - `fireflyToken`: it was moved to the keychain;
 * - `fireflyUnconfirmedAddresses`: nothing waits to be allowed any more;
 * - `mapStyle`: never chosen, and a style address, if there is one, is the choice;
 * - `secretStore`: kept by rules of its own (`SettingsKeeper.ontoArrived`).
 */
export const ABSENCE_MEANS: ReadonlySet<string> = new Set([
  'fireflyToken',
  'fireflyUnconfirmedAddresses',
  'mapStyle',
  'secretStore',
])

/** What every save of this version writes. */
const ALWAYS = Object.keys(DEFAULT_SETTINGS).filter((key) => !ABSENCE_MEANS.has(key))

/** Not settings, or ones withdrawn from the plugin that must not live on in the file. */
const NOT_CARRIED: ReadonlySet<string> = new Set(['_abeleSectionDevice', 'apiToken', 'baseUrl'])

/** The blocks made of named settings, each rebuilt field by field when it is read. */
const BLOCKS = ['accountsList', 'calendars', 'linter', 'quickButton', 'reader', 'zen'] as const

/**
 * The blocks read as they are, unknown fields included. An empty list in one is what a missing
 * list reads as anyway, and put in its place it would stop an older file's own fields — one
 * connection, one image model — from being turned into the list.
 */
const OPEN_BLOCKS = ['ai', 'github'] as const

const says = (fields: Fields, key: string): boolean =>
  Object.hasOwn(fields, key) && fields[key] !== undefined

const defaultsOf = (block: string): string[] =>
  Object.keys((DEFAULT_SETTINGS as unknown as Record<string, Fields>)[block])

/**
 * A settings file that arrived, with what it leaves unsaid as `mine` has it; the file itself when
 * it says everything.
 *
 * A setting this version does not know either is put back only into a file written by a version
 * older than this one. One that says all this version would is the word of a version at least as
 * new, and may have dropped the setting on purpose.
 */
export function withUnsaid(arrived: Fields, mine: Fields): Fields {
  const older = ALWAYS.some((key) => !says(arrived, key))
  const added: Fields = {}
  for (const key of Object.keys(mine)) {
    if (says(arrived, key) || ABSENCE_MEANS.has(key) || isPrototypeName(key)) continue
    if (mine[key] === undefined || (!older && !ALWAYS.includes(key))) continue
    added[key] = mine[key]
  }
  for (const block of [...BLOCKS, ...OPEN_BLOCKS]) {
    const theirs = arrived[block]
    const ours = mine[block]
    if (!isSettingsObject(theirs) || !isSettingsObject(ours)) continue
    const open = (OPEN_BLOCKS as readonly string[]).includes(block)
    const known = defaultsOf(block)
    const olderBlock = older || known.some((key) => !says(theirs, key))
    const fields = Object.keys(ours).filter((key) => {
      if (says(theirs, key) || ours[key] === undefined || isPrototypeName(key)) return false
      // The chat index has a file of its own; one in the settings is another version's.
      if (block === 'ai' && key === 'chatHistory') return false
      if (open) {
        const value = ours[key]
        return known.includes(key) && !(Array.isArray(value) && !value.length)
      }
      return known.includes(key) || olderBlock
    })
    if (fields.length)
      added[block] = { ...theirs, ...Object.fromEntries(fields.map((key) => [key, ours[key]])) }
  }
  const names = Object.keys(added)
  if (!names.length) return arrived
  console.debug(
    `[Abele] the settings that arrived do not say ${names.join(', ')}; keeping what this device has`
  )
  return { ...arrived, ...added }
}

/** What a newer version wrote, kept to be written back: whole settings, and fields of blocks. */
export interface CarriedSettings {
  settings: Fields
  blocks: Record<string, Fields>
}

const picked = (from: Fields, keep: (key: string) => boolean): Fields =>
  Object.fromEntries(
    Object.entries(from).filter(([key]) => says(from, key) && !isPrototypeName(key) && keep(key))
  )

export function carriedFrom(file: unknown): CarriedSettings {
  if (!isSettingsObject(file)) return { settings: {}, blocks: {} }
  const settings = picked(
    file,
    (key) => !(key in DEFAULT_SETTINGS) && !ABSENCE_MEANS.has(key) && !NOT_CARRIED.has(key)
  )
  const blocks: Record<string, Fields> = {}
  for (const block of BLOCKS) {
    const value = file[block]
    if (!isSettingsObject(value)) continue
    const known = defaultsOf(block)
    blocks[block] = picked(value, (key) => !known.includes(key))
  }
  return { settings, blocks }
}
