import type { ExternalRecord } from './records'

type Deleted = Pick<
  ExternalRecord,
  'availability' | 'representation' | 'pendingOperationId' | 'projectionPath'
>

/** The server deleted a file whose original is not on this device, so nothing is kept for it. */
export const deletedWhileAway = (file: Deleted): boolean =>
  file.representation === 'remote-only' && file.availability === 'deleted'

/** Nothing of the file is left here, neither a claim to its path nor a stub. Its record stays,
 * so a file restored on the server under the same identity is offloaded again, unless another
 * connection has brought it here by then. */
export const deletionSettled = (file: Deleted): boolean =>
  deletedWhileAway(file) && !file.pendingOperationId && !file.projectionPath
