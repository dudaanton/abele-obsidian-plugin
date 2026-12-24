import type { ServerDeleteFacts } from '@/components/sync/serverDelete'
import type { LocalStorage } from './ledgerId'

/** A deletion of server files that this device has begun. While it is saved here, the
 * connection it belongs to does not sync. */
export const SERVER_DELETE = 'abele-sync-token-state:server-delete'

export type ServerDeletion = {
  /** Repeating the request with the same key only reads the server's receipt. */
  key: string
  identity?: string
  facts?: ServerDeleteFacts
  /** The receipt: the server is done, only this device still has to let the connection go. */
  result?: unknown
  /** Another connection of the space, stopped while its copies are being protected. */
  itemDeletion?: boolean
  /** `preparing`: nothing was sent, so the attempt can be dropped at any moment and the
   * connection goes on. `sent`: the server may have applied it, so only its answer or a
   * disconnect ends it. Earlier versions saved no phase. */
  phase?: 'preparing' | 'sent'
}

export const savedDeletion = (storage: LocalStorage): ServerDeletion | null =>
  (storage.loadLocalStorage(SERVER_DELETE) as ServerDeletion | null) ?? null

/** An attempt without a phase may have been sent, and nothing here can rule that out alone. */
export const mayHaveBeenSent = (attempt: ServerDeletion): boolean =>
  !attempt.itemDeletion && attempt.phase !== 'preparing'

/** What a server says to a key that opens nothing any more, for whatever reason. */
export const ACCESS_OVER: readonly string[] = ['scope_deleted', 'unauthorized', 'revoked']
