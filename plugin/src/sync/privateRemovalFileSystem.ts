import { EngineError, type FileSystem, type ConditionalFileOperation } from '@abele/sync-sdk/core'

export const PRIVATE_REMOVAL_FILES = Symbol.for('abele.sync.private-removal-files-v1')
const prefix = '.abele-sync/retained-removals'
const privatePath = (path: string) => path === prefix || path.startsWith(prefix + '/')
const retentionMetadataNames = new Set(['/summary.json', '/recent.json'])

export function isPrivateRemovalMetadata(path: string, root = '.abele-sync'): boolean {
  const directory = root + '/retained-removals'
  return path.startsWith(directory) && retentionMetadataNames.has(path.slice(directory.length))
}

/** A narrow local-only namespace, never part of server path admission. */
export function privateRemovalFileSystem(
  raw: FileSystem,
  root?: string,
  toLocal: (path: string) => string = (path) => path
): FileSystem {
  const mapped = (path: string) => {
    if (!privatePath(path)) return toLocal(path)
    const tail = path.slice(prefix.length)
    if (
      tail !== '' &&
      !retentionMetadataNames.has(tail) &&
      !/^\/[a-f0-9-]{36}(?:\/victim)?$/.test(tail)
    )
      throw new EngineError('protocol', 'Invalid retained removal path')
    return (root ?? '.abele-sync') + '/retained-removals' + tail
  }
  const pathMethods = new Set([
    'stat',
    'read',
    'readPrefix',
    'openRead',
    'fingerprint',
    'fingerprintAfterAcceptance',
    'fileIdentity',
    'writeAtomic',
    'remove',
    'mkdir',
    'removeDirectory',
  ])
  const view = new Proxy(raw, {
    get(target, key) {
      if (key === PRIVATE_REMOVAL_FILES) return () => view
      if (key === Symbol.for('abele.sync.private-removal-view-v1')) return true
      const value = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      if (pathMethods.has(String(key)))
        return (path: string, ...args: unknown[]) => value.call(target, mapped(path), ...args)
      if (key === 'conditionalFile')
        return (operation: ConditionalFileOperation) =>
          value.call(target, {
            ...operation,
            path: mapped(operation.path),
            effect:
              operation.effect.kind === 'move'
                ? { ...operation.effect, to: mapped(operation.effect.to) }
                : operation.effect.kind === 'remove' && operation.effect.retainAt !== undefined
                  ? { ...operation.effect, retainAt: mapped(operation.effect.retainAt) }
                  : operation.effect,
          })
      if (key === 'move')
        return (from: string, to: string, ...args: unknown[]) =>
          value.call(target, mapped(from), mapped(to), ...args)
      return value.bind(target)
    },
  })
  return view
}

/** Route only engine-owned retention paths through the host's private port. */
export function engineRemovalFileSystem(raw: FileSystem): FileSystem {
  const open = Reflect.get(raw, PRIVATE_REMOVAL_FILES)
  if (typeof open !== 'function') return raw
  const privateFiles = open.call(raw) as FileSystem
  const pathMethods = new Set([
    'stat',
    'read',
    'readPrefix',
    'openRead',
    'fingerprint',
    'fingerprintAfterAcceptance',
    'fileIdentity',
    'writeAtomic',
    'remove',
    'mkdir',
    'removeDirectory',
  ])
  return new Proxy(raw, {
    get(target, key) {
      const value = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      if (pathMethods.has(String(key)))
        return (path: string, ...args: unknown[]) =>
          privatePath(path)
            ? Reflect.get(privateFiles, key).call(privateFiles, path, ...args)
            : value.call(target, path, ...args)
      if (key === 'conditionalFile')
        return (operation: ConditionalFileOperation) => {
          const selected = privatePath(operation.path) ? privateFiles : target
          return Reflect.get(selected, key).call(selected, operation)
        }
      if (key === 'move')
        return (from: string, to: string, ...args: unknown[]) => {
          const selected = privatePath(from) || privatePath(to) ? privateFiles : target
          return Reflect.get(selected, key).call(selected, from, to, ...args)
        }
      return value.bind(target)
    },
  })
}

/** Raw teardown cannot throw away the only durable owner of retained resources. */
export function assertDiscardableSyncLedger(metadata: ReadonlyMap<string, unknown>): void {
  for (const [key, value] of metadata) {
    if (
      value != null &&
      (key === 'plugin:pull-cleanup-head' ||
        key.startsWith('plugin:pull-cleanup:') ||
        key.startsWith('plugin:removal-decision:') ||
        key.startsWith('plugin:removal-source:'))
    )
      throw new Error('SDK cleanup must settle before ledger deletion: ' + key)
  }
}
