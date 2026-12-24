/**
 * A select property: one with a name listed in the settings, whose value is picked from that
 * list. What lands in the note is the option's name as plain text — a list of names when several
 * may be picked — so the note reads the same without the plugin and Obsidian's search and bases
 * keep working. An option may carry an icon, a colour and a line saying what it means; none of
 * that is written into notes.
 *
 * A value the list does not have (typed by hand, or an option since removed or renamed) is kept as
 * it is and shown as unknown, never dropped.
 */
import { isKitColor, type KitColor } from '@/constants/colors'

export interface SelectOption {
  /** What is written into the note and shown. */
  value: string
  /** A Lucide icon name, as the icon picker stores it. */
  icon?: string
  color?: KitColor
  description?: string
}

export interface SelectProperty {
  /** The property name, matched as Obsidian matches keys: whatever the case. */
  key: string
  /** Several options at once, written as a list. */
  multiple: boolean
  options: SelectOption[]
}

/**
 * The list as a settings file may hold it, made whole. A property or an option still without a
 * name stays, since the settings screen saves a row while it is being filled in; what is not one
 * at all is dropped, and so is a colour the kit does not have.
 */
export function selectPropertiesFrom(stored: unknown): SelectProperty[] {
  if (!Array.isArray(stored)) return []
  const objects = (list: unknown): Record<string, unknown>[] =>
    Array.isArray(list)
      ? list.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
      : []
  return objects(stored)
    .filter((p) => typeof p.key === 'string')
    .map((p) => ({
      key: p.key as string,
      multiple: p.multiple === true,
      options: objects(p.options)
        .filter((o) => typeof o.value === 'string')
        .map((o) => ({
          value: o.value as string,
          ...(typeof o.icon === 'string' ? { icon: o.icon } : {}),
          ...(isKitColor(o.color) ? { color: o.color } : {}),
          ...(typeof o.description === 'string' ? { description: o.description } : {}),
        })),
    }))
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The select property a key names, if any. */
export function selectFor(
  list: readonly SelectProperty[] | undefined,
  key: string
): SelectProperty | null {
  return list?.find((p) => p.key.trim() && same(p.key, key)) ?? null
}

/** The option a value names, whatever its case; null when the list has none. */
export function optionOf(property: SelectProperty, value: string): SelectOption | null {
  return property.options.find((o) => same(o.value, value)) ?? null
}

/** The names a value holds: none for an empty one, each item of a list, the text otherwise. */
export function selectValues(value: unknown): string[] {
  const items = Array.isArray(value) ? value : value == null ? [] : [value]
  return items
    .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : ''))
    .filter((v) => v.trim().length > 0)
}

/** Whether a value can be drawn as a select: text, a number, a list of those, or nothing. */
export function isSelectValue(value: unknown): boolean {
  if (value == null || typeof value === 'string' || typeof value === 'number') return true
  return Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')
}

/** The value written after a pick: the name alone, or the list with it added. */
export function pick(property: SelectProperty, current: unknown, name: string): string | string[] {
  if (!property.multiple) return name
  const held = selectValues(current)
  return held.some((v) => same(v, name)) ? held : [...held, name]
}

/** The value written after one name is taken off: null when nothing is left. */
export function unpick(
  property: SelectProperty,
  current: unknown,
  name: string
): string | string[] | null {
  const rest = selectValues(current).filter((v) => !same(v, name))
  if (!rest.length) return null
  return property.multiple ? rest : rest[0]
}

/** The options to offer for what was typed, those already picked left out of a multiple one. */
export function offer(property: SelectProperty, current: unknown, query: string): SelectOption[] {
  const held = property.multiple ? selectValues(current) : []
  const q = query.trim().toLowerCase()
  return property.options.filter(
    (o) =>
      !held.some((v) => same(v, o.value)) &&
      (!q || o.value.toLowerCase().includes(q) || (o.description ?? '').toLowerCase().includes(q))
  )
}

/**
 * A property as it is now, with only what the person changed in its window put into it: another
 * device may have changed the rest since the window opened.
 *
 * `base` is the property as it opened and `draft` as the person left it; `was` holds, for each
 * option of the draft, the one of `base` it came from, or nothing for a new one. An option changed
 * here stays though it was removed there, and one removed here goes; of two options that end up
 * with one name, one is left. The order is the one dragged here, else the current one.
 */
export function mergeSelectEdit(
  base: SelectProperty,
  draft: SelectProperty,
  was: readonly (SelectOption | undefined)[],
  current: SelectProperty
): SelectProperty {
  const renamed = (now: string, before: string) => now.trim() !== before.trim()
  const removed = base.options.filter((o) => !was.includes(o))
  const theirs = current.options.filter((o) => !removed.some((r) => same(r.value, o.value)))

  /** Each option of the draft that stays, with the current one it is. */
  const mine: { now: SelectOption; before?: SelectOption; at?: SelectOption }[] = []
  draft.options.forEach((now, i) => {
    const before = was[i]
    const at = before && theirs.find((o) => same(o.value, before.value))
    const touched =
      !before || renamed(now.value, before.value) || DETAILS.some((k) => now[k] !== before[k])
    if (at || touched) mine.push({ now, before, at })
  })
  // The same name given on both sides is one option.
  const free = (name: string) =>
    theirs.find((o) => same(o.value, name) && !mine.some((m) => m.at === o))
  for (const m of mine) m.at ??= free(m.now.value)
  const twice = mine.map((m) => free(m.now.value))

  const result = new Map(mine.map((m) => [m, mergeOption(m.now, m.before, m.at)]))
  const ours = [...result.values()]
  const arrived = theirs
    .filter((o) => !twice.includes(o))
    .map((o) => {
      const m = mine.find((one) => one.at === o)
      return (m && result.get(m)) ?? { ...o }
    })

  const places = was.filter((o) => !!o).map((o) => base.options.indexOf(o))
  const dragged = places.some((place, i) => i > 0 && place < places[i - 1])
  const [order, others] = dragged ? [ours, arrived] : [arrived, ours]
  const options = [...order]
  // What the other side has besides goes after the option it follows there.
  others.forEach((o, i) => {
    if (!options.includes(o)) options.splice(i ? options.indexOf(others[i - 1]) + 1 : 0, 0, o)
  })

  return {
    key: renamed(draft.key, base.key) ? draft.key.trim() : current.key,
    multiple: draft.multiple === base.multiple ? current.multiple : draft.multiple,
    options,
  }
}

const DETAILS = ['icon', 'color', 'description'] as const

/** The current option `at` with what was changed from `before` to `now`; `now` where it is new. */
function mergeOption(now: SelectOption, before?: SelectOption, at?: SelectOption): SelectOption {
  const kept = at && before && now.value.trim() === before.value.trim()
  const of = <K extends (typeof DETAILS)[number]>(k: K): SelectOption[K] => {
    if (!at) return now[k]
    if (!before) return now[k] ?? at[k]
    return now[k] === before[k] ? at[k] : now[k]
  }
  const icon = of('icon')
  const color = of('color')
  const description = of('description')
  return {
    value: kept ? at.value : now.value.trim(),
    ...(icon ? { icon } : {}),
    ...(color ? { color } : {}),
    ...(description ? { description } : {}),
  }
}

/** Frontmatter as a vault holds it: the notes' properties, one object per note. */
export type FrontmatterSource = () => Iterable<Record<string, unknown> | undefined>

/** How many notes hold `value` under `key`. */
export function countUses(notes: FrontmatterSource, key: string, value: string): number {
  let count = 0
  for (const fm of notes()) {
    if (!fm) continue
    for (const k in fm)
      if (same(k, key) && selectValues(fm[k]).some((v) => same(v, value))) {
        count++
        break
      }
  }
  return count
}
