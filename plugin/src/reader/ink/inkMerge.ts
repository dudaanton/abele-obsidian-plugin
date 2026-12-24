/**
 * One page's ink from two copies that both changed: the strokes in hand and the strokes in the
 * file, against the strokes the file had when it was last read or written here (`base`). What is
 * missing from a copy but in the base was erased there, so it does not come back; what is in a
 * copy but not in the base was drawn there, so it stays.
 */
import type { InkStroke } from './stroke'

/** Each stroke's key, made once: a stroke is never changed after it is drawn or read. */
const keys = new WeakMap<InkStroke, string>()

/** A stroke as the file tells it apart: two that would be written alike are the same stroke. */
function keyOf(s: InkStroke): string {
  let key = keys.get(s)
  if (key === undefined) {
    key = JSON.stringify([
      s.tool,
      s.color,
      s.size,
      !!s.linear,
      s.freedraw?.simulatePressure ?? null,
      s.freedraw?.streamline ?? null,
      s.points,
    ])
    keys.set(s, key)
  }
  return key
}

/** How many of each stroke there are: the same stroke drawn twice is two strokes. */
function countOf(strokes: readonly InkStroke[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of strokes) {
    const key = keyOf(s)
    out.set(key, (out.get(key) ?? 0) + 1)
  }
  return out
}

/** Takes one of `key` out of the count; false when there was none left. */
function takeOne(counts: Map<string, number>, key: string): boolean {
  const n = counts.get(key) ?? 0
  if (n) counts.set(key, n - 1)
  return n > 0
}

/** The strokes of `list` past those `than` has, in their order. */
function beyond(list: readonly InkStroke[], than: readonly InkStroke[]): InkStroke[] {
  const left = countOf(than)
  return list.filter((s) => !takeOne(left, keyOf(s)))
}

/** The strokes in hand with the file's changes since `base` made to them, in a list of its own. */
export function mergeInk(
  base: readonly InkStroke[],
  mine: readonly InkStroke[],
  disk: readonly InkStroke[]
): InkStroke[] {
  const erased = countOf(beyond(base, disk))
  const drawn = beyond(beyond(disk, base), beyond(mine, base))
  return [...mine.filter((s) => !takeOne(erased, keyOf(s))), ...drawn]
}

/** What only the start of a file holds, with the strokes of `base` it may not have come to yet. */
export const withUnread = (
  start: readonly InkStroke[],
  base: readonly InkStroke[]
): InkStroke[] => [...start, ...beyond(base, start)]

/** Whether the two hold the same strokes, whatever their order. */
export const sameInk = (a: readonly InkStroke[], b: readonly InkStroke[]): boolean =>
  a.length === b.length && !beyond(a, b).length
