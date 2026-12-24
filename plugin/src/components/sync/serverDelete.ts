import { t } from '@/i18n'
import { ExternalRecoveryRequired } from '@/sync/external/recovery'
import { OnlyOnServer } from '@/sync/external/onlyOnServer'
/**
 * What deleting one connection's files from the server would take: its whole scope (vault,
 * folder or group) goes to the server's trash, its key and every key inside it are revoked,
 * this device disconnects and keeps its files.
 */
import { shallowRef } from 'vue'

export const SERVER_DELETE_DEVICE_NOTE = 'streamC.ad151a07bc5a6fa5'

export interface ServerDeleteFacts {
  files: number
  bytes: number
  /** Keys this one and those scoped inside it; deleting revokes them all. */
  access: { label: string; scope: string }[]
  /** A key that can only read cannot delete; the action is shown, not offered. */
  canWrite: boolean
  unavailableReason?: string
}

export interface ServerDeleteSource {
  facts: (connectionId: string) => ServerDeleteFacts | null
  remove: (connectionId: string) => Promise<void>
}

/** Optional design stand override; production uses the current connection's runtime. */
export const serverDeleteSource = shallowRef<ServerDeleteSource | null>(null)

/** Why the action cannot be taken, or nothing when it can. */
export const READ_ONLY = 'screens.serverDelete.readOnly'

export type DeletionSafetyPhase = 'installation' | 'retained' | 'listing' | 'classification'
const safetyPhases = {
  installation: 'sync.deleteSafetyInstallation',
  retained: 'sync.deleteSafetyRetained',
  listing: 'sync.deleteSafetyListing',
  classification: 'sync.deleteSafetyClassification',
} as const
export class ServerDeleteWait extends Error {
  constructor(stage: 'stop' | 'safety' | 'disconnect', phase?: DeletionSafetyPhase) {
    super(
      (stage === 'stop'
        ? t('screens.serverDelete.waitStop')
        : stage === 'safety'
          ? t('screens.serverDelete.waitSafety')
          : t('screens.serverDelete.waitDisconnect')) +
        (stage === 'safety' && phase ? ' ' + t(safetyPhases[phase]) : '') +
        ' ' +
        t('screens.serverDelete.waitAgain')
    )
  }
}

/** Only an explicit pre-request failure can promise that nothing was deleted. */
export function serverDeleteFailure(host: string, error: unknown): string {
  const notDeleted =
    (error as { deletionOutcome?: unknown } | null)?.deletionOutcome === 'not-deleted'
  if (
    (error as { code?: string })?.code === 'forbidden' ||
    (error as { status?: number })?.status === 403
  )
    return t('screens.serverDelete.forbidden')
  // Raised only before the request, and it names the file that has to come back first.
  if (error instanceof OnlyOnServer) return error.message
  let reason: string | undefined
  if (error instanceof ServerDeleteWait) reason = error.message
  else if (error instanceof ExternalRecoveryRequired)
    // Render only locally defined reasons, never arbitrary exception or server response text.
    reason = error.message.includes('installation or retained-byte recovery is unfinished')
      ? t('screens.serverDelete.installRecovery')
      : t('screens.serverDelete.externalRecovery')
  else {
    const stage = (error as { deletionStage?: unknown } | null)?.deletionStage
    if (stage === 'stop') reason = t('screens.serverDelete.stopFailed')
    if (stage === 'safety' || stage === 'disconnect')
      reason = t('screens.serverDelete.safetyFailed')
  }
  if (reason)
    return notDeleted ? reason : t('streamC.6225fbec300d3010', { v1: String(host) }) + ' ' + reason
  return notDeleted
    ? t('streamC.a44e6513a64073e4', { v1: String(host) })
    : t('streamC.6225fbec300d3010', { v1: String(host) })
}

/** Bytes as a person reads a folder's size. */
export function folderSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}
