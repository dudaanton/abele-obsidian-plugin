import type { App, DataAdapter } from 'obsidian'
import { sha256 } from '@/sync/external/hash'
import { pictureKind } from './shrinkBatch'

export const trash = '.trash'
const prefix = 'shrink-pictures-v2-'
export const datedFolder =
  /^\.trash\/shrink-pictures-v2-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const fingerprint = /^[\da-f]{64}$/
export const unsupportedFlush = new Set(['ENOTSUP', 'EINVAL', 'ENOSYS', 'EPERM', 'EOPNOTSUPP'])
export const warnedFlush = new WeakSet<App['vault']>()

export interface ShrinkOriginal {
  root: string
  path: string
  size: number
}

export type RestoreSkipReason = 'changed' | 'unavailable' | 'newer'
export type UnrestoredOriginal = ShrinkOriginal & { reason: RestoreSkipReason }

interface RecoveryRecord {
  path: string
  size: number
  original: string
  written: string
}

export function newOriginalsFolder() {
  return `${trash}/${prefix}${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID()}`
}

export const hashPicture = (bytes: ArrayBuffer) => sha256(new Uint8Array(bytes))

export function picturePath(path: unknown): path is string {
  if (typeof path !== 'string') return false
  const dot = path.lastIndexOf('.')
  return (
    dot > path.lastIndexOf('/') &&
    !!pictureKind(path.slice(dot + 1)) &&
    path.split('/').every((part) => part && !part.startsWith('.') && !part.includes('\\'))
  )
}

export function hasFingerprints(
  value: unknown
): value is Pick<RecoveryRecord, 'original' | 'written'> {
  if (!value || typeof value !== 'object') return false
  const { original, written } = value as Partial<RecoveryRecord>
  return (
    typeof original === 'string' &&
    fingerprint.test(original) &&
    typeof written === 'string' &&
    fingerprint.test(written)
  )
}

export function isRecord(value: unknown): value is RecoveryRecord {
  if (!hasFingerprints(value)) return false
  const { path, size } = value as Partial<RecoveryRecord>
  return picturePath(path) && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0
}

export async function copyPaths(root: string, path: string) {
  if (!datedFolder.test(root) || !picturePath(path))
    throw new Error('Invalid picture recovery path')
  const key = await sha256(new TextEncoder().encode(path.normalize('NFC')))
  const record = root + '/.records/' + key + '.json'
  return {
    copy: root + '/' + path,
    record,
    receipt: record + '.confirmed',
    restoring: record + '.restoring',
  }
}

export const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const summaryPath = (root: string) => root + '/.summary.json'
export const confirmation = (written: string) => JSON.stringify({ confirmed: true, written })

export async function pictureOriginalRoots(
  disk: Pick<DataAdapter, 'stat' | 'list'>,
  stopped: () => boolean
) {
  if (stopped() || !(await disk.stat(trash))) return []
  return (await disk.list(trash)).folders
    .filter((root) => datedFolder.test(root))
    .sort()
    .reverse()
}

export function displacedStem(name: string) {
  const encoder = new TextEncoder()
  let stem = ''
  let length = 0
  for (const character of name) {
    length += encoder.encode(character).byteLength
    if (length > 200) break
    stem += character
  }
  return stem
}

export async function displacedMarker(root: string, relative: string) {
  const key = await sha256(new TextEncoder().encode(relative))
  return root + '/.displaced/' + key + '.json'
}

export async function listDisplaced(
  roots: readonly string[],
  disk: Pick<DataAdapter, 'stat' | 'list'> & {
    sidecar(path: string, limit: number): Promise<string | undefined>
  },
  stopped: () => boolean
) {
  const result: string[] = []
  for (const root of roots) {
    if (stopped()) break
    const directory = root + '/.displaced'
    if ((await disk.stat(directory))?.type !== 'folder') continue
    for (const marker of (await disk.list(directory)).files) {
      if (stopped()) return result
      if (!marker.startsWith(directory + '/') || !marker.endsWith('.json')) continue
      const text = await disk.sidecar(marker, 64_000)
      let relative: unknown
      try {
        relative = text === undefined ? undefined : JSON.parse(text)
      } catch {
        continue
      }
      if (!picturePath(relative) || marker !== (await displacedMarker(root, relative))) continue
      const path = root + '/' + relative
      if ((await disk.stat(path))?.type === 'file') result.push(path)
    }
  }
  return result
}

export function canRestorePicture(current: string | null, written: string | undefined) {
  return current === null || (written !== undefined && current === written)
}
