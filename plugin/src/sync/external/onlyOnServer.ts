import { t } from '@/i18n'
import type { ExternalDocument } from './records'
import { deletionSettled } from './settledDeletion'

export type OffloadedFile = { fileId: string; path: string }

/** The server holds the only copy of a file, so whatever would delete it there is not sent. */
export class OnlyOnServer extends Error {
  constructor(
    readonly path: string,
    cause?: unknown
  ) {
    super(t('sync.deleteOnlyOnServer', { v1: path }), { cause })
  }
}

/** Files without a proven original on this device, unfinished work included. */
export function offloadedFiles(document: ExternalDocument): OffloadedFile[] {
  return document.files
    .filter(
      (file) =>
        (file.representation !== 'hydrated' || !!file.pendingOperationId) && !deletionSettled(file)
    )
    .map((file) => ({ fileId: file.fileId, path: file.lastProvenLocalBase?.path ?? file.fileId }))
}
