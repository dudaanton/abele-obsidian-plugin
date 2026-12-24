import type { ExternalDocument, ExternalOperation, ExternalRecord } from './records'

/** What a take-over leaves in the ledger of the new owner, together with the record itself. */
const TAKEN = 'taken-over:'

/** A server file as the connection's own list names it. */
export type ListedFile = {
  path: string
  versionId: string
  sha: string
  size: number
  mtime: number
}
/** What earlier connections left on the server, whose records nobody follows any more. */
export interface LeftBehind {
  /** Cheap enough to ask on every exchange. */
  any(): boolean
  documents(): Promise<ExternalDocument[]>
  /** Whether this ledger's connection is one of them. */
  has(ledgerId: string): boolean
}

/** Completed the moment it is saved: the same commit makes the new owner and ends the old one. */
export function takeOverOperation(
  from: string,
  file: ExternalRecord,
  expected: ExternalOperation['expected']
): ExternalOperation {
  return {
    schema: 1,
    operationId: TAKEN + from + ':' + crypto.randomUUID(),
    kind: 'detach',
    phase: 'complete',
    revision: 0,
    connectionGeneration: file.binding.generation,
    expected,
    sourcePath: null,
    // The stub it took over, so that it is recognized wherever the file goes next.
    targetPath: file.projectionPath ?? null,
    previousRepresentation: 'remote-only',
    localBase: file.lastProvenLocalBase,
    desiredRepresentation: 'hydrated',
    desiredAvailability: 'active',
    projectionDigest: file.projectionSha ?? null,
    ownedArtifacts: [],
    unresolvedOutcome: null,
    cleanupReason: null,
  }
}

/** The documents without the files another ledger has taken over from them. Two databases cannot
 * change in one step, so the new owner's ledger alone says whose the file is. */
export function withoutTakenOver(documents: ExternalDocument[]): ExternalDocument[] {
  const taken = new Set<string>()
  const key = (ledgerId: string, fileId: string) => JSON.stringify([ledgerId, fileId])
  for (const { operations } of documents)
    for (const { operationId, expected } of operations)
      if (operationId.startsWith(TAKEN) && expected)
        taken.add(
          key(operationId.slice(TAKEN.length, operationId.lastIndexOf(':')), expected.fileId)
        )
  if (!taken.size) return documents
  return documents.map((document) => ({
    ...document,
    files: document.files.filter((file) => !taken.has(key(document.ledgerId, file.fileId))),
  }))
}
