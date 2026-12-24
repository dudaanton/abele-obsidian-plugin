import type { FileInfo } from '@abele/sync-sdk/core'
import type { ExternalDocument } from './records'
import { deletedWhileAway } from './settledDeletion'

const pick = ({ path, size, mtime, sha }: Head): Head => ({ path, size, mtime, sha })

export type AbsentOriginal = FileInfo & { fileId: string; sha?: string }
type Head = { path: string; size: number; mtime: number; sha: string }

/** Offloaded files that their own server deleted. Nothing can bring them back, but a server of
 * another connection may still hold the file, and must not take the missing copy for a deletion. */
export function deletedOriginals(document: ExternalDocument): AbsentOriginal[] {
  return document.files.flatMap(({ lastProvenLocalBase: base, ...file }) =>
    base && deletedWhileAway(file)
      ? [{ path: base.path, size: base.size, mtime: base.mtime, fileId: file.fileId }]
      : []
  )
}
/** Files whose original offloading removed, or may have removed when its run was cut short.
 * Other connections treat them as present, so a missing copy never becomes their deletion.
 * A file the server renamed is known under both names: its own connection already follows the
 * new one, while an unrelated server still holds it under the old one. */
export function absentOriginals(
  document: ExternalDocument,
  head: (fileId: string) => Head | null | undefined = () => null
): AbsentOriginal[] {
  const files: AbsentOriginal[] = []
  const byFile = new Map<string, ExternalDocument['operations']>()
  for (const op of document.operations) {
    const id = op.expected?.fileId
    if (!id) continue
    const known = byFile.get(id)
    if (known) known.push(op)
    else byFile.set(id, [op])
  }
  for (const file of document.files) {
    const base = file.lastProvenLocalBase
    if (!base || deletedWhileAway(file)) continue
    const { fileId } = file
    const operations = byFile.get(file.fileId) ?? []
    if (
      file.representation === 'hydrated' &&
      !operations.some((op) => op.kind === 'eviction' && op.phase === 'delete-ready')
    )
      continue
    files.push({ path: base.path, size: base.size, mtime: base.mtime, fileId, sha: base.sha })
    const latest = operations.at(-1)?.expected
    const current =
      head(file.fileId) ??
      (latest && { path: latest.path, size: latest.size, mtime: base.mtime, sha: latest.sha })
    if (current && current.path !== base.path) files.push({ ...pick(current), fileId })
  }
  return files
}
