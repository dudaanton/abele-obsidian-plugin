import type { FileInfo } from '@abele/sync-sdk/core'
import type { ExternalDocument } from './records'

type Head = { path: string; size: number; mtime: number }

/** Files whose original offloading removed, or may have removed when its run was cut short.
 * Other connections treat them as present, so a missing copy never becomes their deletion.
 * A file the server renamed is known under both names: its own connection already follows the
 * new one, while an unrelated server still holds it under the old one. */
export function absentOriginals(
  document: ExternalDocument,
  head: (fileId: string) => Head | null | undefined = () => null
): FileInfo[] {
  const files: FileInfo[] = []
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
    if (!base) continue
    const operations = byFile.get(file.fileId) ?? []
    if (
      file.representation === 'hydrated' &&
      !operations.some((op) => op.kind === 'eviction' && op.phase === 'delete-ready')
    )
      continue
    files.push({ path: base.path, size: base.size, mtime: base.mtime })
    const latest = operations.at(-1)?.expected
    const current =
      head(file.fileId) ?? (latest && { path: latest.path, size: latest.size, mtime: base.mtime })
    if (current && file.availability !== 'deleted' && current.path !== base.path)
      files.push({ path: current.path, size: current.size, mtime: current.mtime })
  }
  return files
}
