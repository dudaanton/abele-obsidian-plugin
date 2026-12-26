import { caseKey } from '@abele/sync-sdk/protocol'
import {
  engineRemovalFileSystem,
  PRIVATE_REMOVAL_FILES,
  privateRemovalFileSystem,
} from './privateRemovalFileSystem'
import { FINGERPRINT_UPLOAD, UPLOAD_READ } from './mobileWholeRead'
import { pathAdmission, EngineError, type FileSystem, type AtomicStage } from '@abele/sync-sdk/core'
import { PLACEMENT } from './pathCoordinator'
import { privatePlacementStages, PRIVATE_PLACEMENT_STAGES } from './privatePlacementStages'
import { IGNORE_FILE } from './scope'
import { INSTALL_BATCH, type InstallItem } from './nativeInstallBatch'
import { SyncTaskBudget } from './syncTaskBudget'
import { RECONCILE_ORIGIN, type ReconciliationNotify } from './vaultMutationEvents'

async function includedChildren<T extends { path: string }>(
  children: T[],
  includes: (path: string) => boolean
): Promise<T[]> {
  const result: T[] = [],
    budget = new SyncTaskBudget()
  for (const child of children) {
    await budget.account(0)
    if (includes(child.path)) result.push(child)
  }
  return result
}

export class FolderScopeError extends EngineError {
  constructor(message: string) {
    super('protocol', message)
  }
}

/** Recovery includes physical names which are deliberately not valid publication paths. */
export function assertRecoveryPath(path: string): void {
  if (
    /^(?:\/|\\|[a-z]:)/i.test(path) ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new FolderScopeError('Invalid recovery path')
}

/** A missed incoming validation must never turn into access to another local folder. */
export function scopedFileSystem(
  fs: FileSystem,
  assertPath: (path: string) => void,
  includes: (path: string) => boolean,
  privateRoot?: string,
  scopeRootInput?: string | (() => string)
): FileSystem {
  const handles = new Set<string>()
  const recoveryFiles = new Set<string>()
  const stages =
    Reflect.get(fs, PRIVATE_PLACEMENT_STAGES) ?? privatePlacementStages(fs, privateRoot)
  const privateStage = (path: string) =>
    !!privateRoot &&
    path.startsWith(privateRoot + '/writes/') &&
    /^\.abele-sync-[a-z0-9]{8}\.tmp$/.test(path.slice((privateRoot + '/writes/').length))
  const assertStage = (path: string) => {
    if (!handles.has(path) && !privateStage(path)) assertPath(path)
  }
  const retained = (stage: AtomicStage): AtomicStage => {
    handles.add(stage.id)
    return new Proxy(stage, {
      get(target, key) {
        const value = Reflect.get(target, key)
        if (key === 'commit' || key === 'discard')
          return async (...args: unknown[]) => {
            const result = await value.apply(target, args)
            handles.delete(target.id)
            return result
          }
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
  const scoped = new Proxy(fs, {
    get(target, key) {
      if (key === PRIVATE_PLACEMENT_STAGES) return stages
      if (key === PRIVATE_REMOVAL_FILES) {
        const port = Reflect.get(target, key)
        return (toLocal: (path: string) => string = (path) => path) => {
          const local = (path: string) => {
            const mapped = toLocal(path)
            assertPath(mapped)
            return mapped
          }
          return typeof port === 'function'
            ? port.call(target, local)
            : privateRemovalFileSystem(target, privateRoot, local)
        }
      }
      const value = Reflect.get(target, key)
      if (key === 'trustedPathCandidates' && value) {
        const port: NonNullable<FileSystem['trustedPathCandidates']> = value
        const root = () =>
          typeof scopeRootInput === 'function' ? scopeRootInput() : scopeRootInput
        return {
          lookup: async (directory: string, name: string) => {
            const scope = root()
            const ancestor = scope && (directory === '' || scope.startsWith(directory + '/'))
            if (ancestor) {
              const next = scope
                .split('/')
                .slice(0, directory ? directory.split('/').length + 1 : 1)
                .join('/')
              if (caseKey(next.slice(next.lastIndexOf('/') + 1)) !== caseKey(name)) return []
              const rows = await port.lookup(directory, name)
              return rows
                ?.filter((row) => row.path === next)
                .map((row) => (next === scope ? row : { path: row.path, kind: row.kind }))
            }
            if (!includes(directory)) return undefined
            assertPath(directory)
            const rows = await port.lookup(directory, name)
            return rows?.filter((row) => includes(row.path))
          },
          lstat: async (path: string) => {
            const scope = root()
            if (scope && scope.startsWith(path + '/')) {
              const stat = await port.lstat(scope)
              return stat?.kind === 'directory' ? { kind: 'directory' as const } : stat
            }
            assertPath(path)
            return port.lstat(path)
          },
        } satisfies NonNullable<FileSystem['trustedPathCandidates']>
      }
      if (typeof value !== 'function') return value
      if (key === RECONCILE_ORIGIN)
        return (path: string, notify: ReconciliationNotify) => {
          assertPath(path)
          const scopedNotify: ReconciliationNotify = (kind, changed, deliver) => {
            if (!includes(changed)) return deliver()
            assertPath(changed)
            return notify(kind, changed, deliver)
          }
          return value.call(target, path, scopedNotify)
        }
      if (key === Symbol.for('abele.sync.scan-hash-ready-v1'))
        return async (info: { path: string }, pass: object) => {
          assertPath(info.path)
          return value.call(target, info, pass)
        }
      if (key === Symbol.for('abele.sync.local-scan-revision-v1'))
        return () => {
          const revision = value.call(target)
          const root = typeof scopeRootInput === 'function' ? scopeRootInput() : scopeRootInput
          return revision === undefined || root === undefined
            ? undefined
            : JSON.stringify([root, revision])
        }
      if (key === INSTALL_BATCH)
        return (
          items: InstallItem[],
          work: (fs: FileSystem, flush: () => Promise<void>) => Promise<unknown>
        ) => {
          for (const item of items) assertPath(item.path)
          return value.call(target, items, (view: FileSystem, flush: () => Promise<void>) =>
            work(scopedFileSystem(view, assertPath, includes, privateRoot, scopeRootInput), flush)
          )
        }
      // Comparing names is pure; it does not grant access to the named objects.
      if (key === 'pathKey') return value.bind(target)
      if (key === pathAdmission)
        return (path: string) => {
          assertPath(path)
          return value.call(target, path)
        }
      if (
        // Pathless proof retirement changes no namespace and grants no file access.
        key === Symbol.for('abele.sync.invalidate-local-scan-v1') ||
        key === Symbol.for('abele.sync.inspect-polled-v1') ||
        key === Symbol.for('abele.sync.inventory-pass-v1') ||
        key === Symbol.for('abele.sync.inventory-id-v1') ||
        key === Symbol.for('abele.sync.watch-epoch-v1') ||
        key === Symbol.for('abele.sync.verify-inventory-root-v1') ||
        key === Symbol.for('abele.sync.operation-pass-v1') ||
        key === Symbol.for('abele.sync.retention-idle-v1') ||
        key === Symbol.for('abele.sync.install-batch-proof-v1')
      )
        return value.bind(target)
      if (
        key === Symbol.for('abele.sync.local-change-revision-v1') ||
        key === Symbol.for('abele.sync.watch-revision-v1') ||
        key === Symbol.for('abele.sync.unchanged-index-path-v1') ||
        key === Symbol.for('abele.sync.unchanged-index-reason-v1')
      )
        return (path?: string) => {
          if (path !== undefined) assertPath(path)
          return value.call(target, path)
        }
      if (key === Symbol.for('abele.sync.inventory-directories-v1'))
        return async (...args: unknown[]) =>
          includedChildren(await value.call(target, ...args), includes)
      if (key === Symbol.for('abele.sync.inventory-directory-v1'))
        return (path: string) => {
          assertPath(path)
          return value.call(target, path)
        }
      if (key === 'listChildren' || key === Symbol.for('abele.sync.inventory-children-v1'))
        return async (parent: string, ...args: unknown[]) => {
          const scopeRoot = typeof scopeRootInput === 'function' ? scopeRootInput() : scopeRootInput
          if (scopeRoot && (parent === '' || scopeRoot.startsWith(parent + '/'))) {
            const path = scopeRoot
              .split('/')
              .slice(0, parent ? parent.split('/').length + 1 : 1)
              .join('/')
            if (path === scopeRoot) {
              const lookup = Reflect.get(target, Symbol.for('abele.sync.inventory-directory-v1'))
              const read = Reflect.get(target, Symbol.for('abele.sync.inventory-directories-v1'))
              const directory = lookup
                ? await lookup.call(target, path)
                : (read
                    ? await read.call(target)
                    : await Array.fromAsync(target.listDirectories?.() ?? [])
                  ).find((one: { path: string }) => one.path === path)
              return directory ? [{ ...directory, kind: 'directory' }] : []
            }
            return [{ path, kind: 'directory' }]
          }
          assertPath(parent)
          const children = await value.call(target, parent, ...args)
          return includedChildren(children, includes)
        }
      if (
        key === Symbol.for('abele.sync.diagnostic-v1') ||
        key === Symbol.for('abele.sync.replay-stage-v1')
      )
        return value.bind(target)
      if (
        key === Symbol.for('abele.sync.fingerprint-pull-v1') ||
        key === Symbol.for('abele.sync.cached-scan-hash-v1') ||
        key === Symbol.for('abele.sync.offloaded-content-v1') ||
        key === Symbol.for('abele.sync.confirm-missing-v1') ||
        key === Symbol.for('abele.sync.fingerprint-fresh-v1')
      )
        return (path: string, ...args: unknown[]) => {
          assertPath(path)
          return value.call(target, path, ...args)
        }
      if (key === Symbol.for('abele.sync.live-source-stage-v1'))
        return (id: string, work: () => Promise<unknown>) => {
          assertStage(id)
          return value.call(target, id, work)
        }
      if (key === Symbol.for('abele.sync.reopen-pull-stage-v1'))
        return async (id: string) => {
          assertStage(id)
          return retained(await value.call(target, id))
        }
      if (key === Symbol.for('abele.sync.unpublished-pull-stage-v1'))
        return (path: string, id: string, expected: { sha: string; size: number }) => {
          assertPath(path)
          assertStage(id)
          return value.call(target, path, id, expected)
        }
      if (key === Symbol.for('abele.sync.recover-published-pull-v1'))
        return async (
          id: string | null,
          path: string,
          mtime: number,
          from: string | null,
          beforeCreate?: (id: string) => Promise<void>,
          ...recovery: unknown[]
        ) => {
          if (id !== null) assertStage(id)
          assertPath(path)
          if (from !== null && from !== undefined) assertPath(from)
          return retained(
            await value.call(target, id, path, mtime, from, beforeCreate, ...recovery)
          )
        }
      if (key === 'listRecoveryFiles')
        return async function* () {
          for await (const info of value.call(target)) {
            assertRecoveryPath(info.path)
            if (!includes(info.path) && !(privateRoot && info.path.startsWith(privateRoot + '/')))
              throw new FolderScopeError('Recovery inventory is outside this connection')
            recoveryFiles.add(info.path)
            yield info
          }
        }
      if (key === 'list' || key === 'listDirectories')
        return async function* () {
          for await (const info of value.call(target)) {
            if (!includes(info.path)) continue
            assertPath(info.path)
            yield info
          }
        }
      if (key === 'watch')
        return (notify: (paths: string[]) => void) =>
          value.call(target, (paths: string[]) =>
            notify(paths.filter((path) => path === IGNORE_FILE || includes(path)))
          )
      if (key === PLACEMENT)
        return (paths: string[], work: () => Promise<unknown>, preserve?: boolean | string[]) => {
          paths.forEach(assertPath)
          if (Array.isArray(preserve)) preserve.forEach(assertPath)
          return value.call(target, paths, work, preserve)
        }
      if (key === 'listStages')
        return async function* () {
          for await (const stage of value.call(target)) {
            // Unknown names inside this connection's storage are evidence too;
            // inventory grants no permission to discard or reopen those names.
            if (!privateRoot || !stage.id.startsWith(privateRoot + '/writes/'))
              assertStage(stage.id)
            yield stage
          }
        }
      if (key === 'discardStage')
        return async (id: string) => {
          assertStage(id)
          return value.call(target, id)
        }
      if (key === 'conditionalFile' || key === Symbol.for('abele.sync.stream-move-source-v1'))
        return (operation: import('./conditionalFiles').ConditionalFileOperation) => {
          assertPath(operation.path)
          if (operation.effect.kind === 'move') assertPath(operation.effect.to)
          if (operation.effect.kind === 'remove' && operation.effect.retainAt !== undefined)
            assertPath(operation.effect.retainAt)
          if (operation.effect.kind === 'install') assertStage(operation.effect.stageId)
          return value.call(target, operation)
        }
      if (key === 'installedFile' || key === Symbol.for('abele.sync.finished-installation-v1'))
        return (receipt: string, path: string, sha: string) => {
          assertPath(path)
          return value.call(target, receipt, path, sha)
        }
      if (key === 'recoverConditionalFiles' || key === 'discardInstallation')
        return value.bind(target)
      if (key === 'reopenStage')
        return async (id: string) => {
          assertStage(id)
          return retained(await value.call(target, id))
        }
      if (key === 'move' || key === 'moveDirectory')
        return async (from: string, to: string) => {
          assertPath(from)
          assertPath(to)
          return value.call(target, from, to)
        }
      if (
        [
          'read',
          'stat',
          'fileIdentity',
          'fingerprint',
          'openRead',
          'verifiedInstallation',
          'fingerprintAfterAcceptance',
          'boundedReadAvailable',
          'writeAtomic',
          'beginAtomicWrite',
          'remove',
          'mkdir',
          'removeDirectory',
        ].includes(String(key)) ||
        key === Symbol.for('abele.sync.directory-identity-v1') ||
        key === FINGERPRINT_UPLOAD ||
        key === UPLOAD_READ ||
        key === Symbol.for('abele.sync.written-stat-v1') ||
        key === Symbol.for('abele.sync.index-absent-v1')
      )
        return async (path: string, ...args: unknown[]) => {
          const recoveryRead =
            ['read', 'stat', 'fileIdentity', 'fingerprint', 'openRead'].includes(String(key)) &&
            recoveryFiles.has(path)
          if (recoveryRead) {
            assertRecoveryPath(path)
            if (!includes(path) && !(privateRoot && path.startsWith(privateRoot + '/')))
              throw new FolderScopeError('Recovery file is outside this connection')
          } else if (key === 'stat') assertStage(path)
          else if (!(key === 'openRead' && handles.has(path))) assertPath(path)
          const result = await value.call(target, path, ...args)
          return key === 'beginAtomicWrite' ? retained(result) : result
        }
      throw new EngineError('protocol', 'Filesystem operation has no scope policy: ' + String(key))
    },
  })
  // SDK content reuse probes the retained index through this filesystem.
  return privateRoot ? engineRemovalFileSystem(scoped) : scoped
}
