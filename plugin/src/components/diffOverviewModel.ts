import { Chunk } from '@codemirror/merge'
import { Text } from '@codemirror/state'

export interface OverviewChange {
  from: number
  to: number
  kind: 'added' | 'removed' | 'changed'
  oldFrom?: number
}

export interface OverviewRow {
  kind: 'added' | 'removed'
  lineA?: number
  lineB?: number
  top: number
  bottom: number
}

/** Locate a change in the rendered diff, where a folded run occupies only one row. */
export function overviewMarkPosition(
  change: OverviewChange,
  rows: OverviewRow[],
  height: number
): { top: number; height: number } | undefined {
  if (height <= 0) return undefined
  const matching = rows.filter((row) =>
    change.kind === 'removed'
      ? row.kind === 'removed' && row.lineA === change.oldFrom
      : row.kind === 'added' &&
        row.lineB !== undefined &&
        row.lineB >= change.from &&
        row.lineB <= change.to
  )
  if (!matching.length) return undefined
  const top = Math.min(...matching.map((row) => row.top))
  const bottom = Math.max(...matching.map((row) => row.bottom))
  return {
    top: Math.max(0, Math.min(1, top / height)),
    height: Math.max(0, (bottom - top) / height),
  }
}

export function overviewChanges(original: string, working: string): OverviewChange[] {
  const before = Text.of(original.split('\n'))
  const after = Text.of(working.split('\n'))
  return Chunk.build(before, after).map((chunk) => ({
    from: after.lineAt(Math.min(chunk.fromB, after.length)).number,
    to: after.lineAt(Math.min(Math.max(chunk.fromB, chunk.toB - 1), after.length)).number,
    kind: chunk.fromA === chunk.toA ? 'added' : chunk.fromB === chunk.toB ? 'removed' : 'changed',
    ...(chunk.fromB === chunk.toB && chunk.fromA !== chunk.toA
      ? { oldFrom: before.lineAt(Math.min(chunk.fromA, before.length)).number }
      : {}),
  }))
}

export function overviewLine(fraction: number, lines: number): number {
  return Math.max(1, Math.min(lines, 1 + Math.floor(fraction * lines)))
}
