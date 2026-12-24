import type { DataAdapter, Vault } from 'obsidian'
import type { ExternalFileCoordination } from '../external/coordination'
import { fencedPort, type RuntimeFence } from '../external/recovery'
import type { ObsidianFileSystemOptions } from '../ObsidianFileSystem'
import { reconcileVaultFile } from '../vaultMutationEvents'
import { nativeOf, type NativeFs } from '../vaultWrites'
import type { InventoryPass } from './inventoryPass'

export interface GuardedPortsHost {
  readonly vault: Vault
  /** The adapter confined to this connection; every guard is laid over it. */
  readonly scopedAdapter: DataAdapter
  readonly externalCoordination: ExternalFileCoordination
  readonly privateRoot?: string
  readonly diagnostic?: ObsidianFileSystemOptions['diagnostic']
  runtimeFence(): RuntimeFence | null
  inventory(): InventoryPass | null
  trackMutation<T>(work: Promise<T>): Promise<T>
  withScanMutation<T>(
    paths: readonly string[],
    work: () => Promise<T>,
    exactFiles?: readonly string[]
  ): Promise<T>
}

/**
 * The two ways to the disk, adapter and desktop files, each wrapped so that no change passes
 * without the ownership fence, the check against external work on the same path, and the scan
 * caches learning of it before it starts and after it ends.
 */
export class GuardedPorts {
  private readonly nativePorts = new WeakMap<DataAdapter, NativeFs>()

  constructor(private readonly host: GuardedPortsHost) {}

  private get runtimeFence(): RuntimeFence | null {
    return this.host.runtimeFence()
  }

  private fenced(adapter: DataAdapter): DataAdapter {
    return this.runtimeFence
      ? fencedPort(
          adapter,
          this.runtimeFence,
          [
            'write',
            'writeBinary',
            'appendBinary',
            'append',
            'process',
            'mkdir',
            'rename',
            'remove',
            'rmdir',
            'copy',
          ],
          false
        )
      : adapter
  }

  guard(raw: DataAdapter): DataAdapter {
    const runtimeAdapter = this.fenced(raw)
    const guardedMethods = new Map<
      PropertyKey,
      { source: unknown; wrapped: (...args: unknown[]) => unknown }
    >()
    return new Proxy(runtimeAdapter, {
      get: (target, key) => {
        const source = Reflect.get(this.host.scopedAdapter, key)
        const cached = guardedMethods.get(key)
        if (cached && cached.source === source) return cached.wrapped
        const value = Reflect.get(target, key)
        if (typeof value !== 'function') return value
        // Borrowed only during the synchronous diagnostic callback; no per-call path arrays.
        const diagnosticPaths: string[] = []
        const diagnosticLabel = 'adapter ' + String(key)
        const bound =
          this.host.diagnostic &&
          [
            'exists',
            'stat',
            'list',
            'readBinary',
            'writeBinary',
            'write',
            'appendBinary',
            'rename',
            'mkdir',
            'remove',
            'rmdir',
            'copy',
          ].includes(String(key))
            ? async (...args: unknown[]) => {
                const startedAt = Date.now()
                let outcome = 'failed'
                try {
                  const result = await value.apply(target, args)
                  outcome = 'complete'
                  return result
                } finally {
                  diagnosticPaths.length = 0
                  if (typeof args[0] === 'string') diagnosticPaths.push(args[0])
                  if ((key === 'rename' || key === 'copy') && typeof args[1] === 'string')
                    diagnosticPaths.push(args[1])
                  this.host.diagnostic(diagnosticLabel, startedAt, outcome, diagnosticPaths)
                }
              }
            : value.bind(target)
        if (
          ![
            'write',
            'writeBinary',
            'appendBinary',
            'append',
            'process',
            'mkdir',
            'rename',
            'remove',
            'rmdir',
            'copy',
          ].includes(String(key))
        ) {
          guardedMethods.set(key, { source, wrapped: bound })
          return bound
        }
        const wrapped = (...args: unknown[]) => {
          const paths = args.slice(0, key === 'rename' || key === 'copy' ? 2 : 1) as string[]
          for (const path of paths) this.host.inventory()?.mutations.add(path)
          if (key === 'rmdir' || key === 'rename' || key === 'remove')
            for (const path of paths)
              for (const parent of this.host.inventory()?.parentFolders ?? [])
                if (parent === path || parent.startsWith(path + '/'))
                  this.host.inventory()?.parentFolders?.delete(parent)
          this.host.externalCoordination.assertEnginePaths(paths)
          const result = this.host.withScanMutation(paths, () => bound(...args))
          if (key !== 'rename') return result
          return Promise.resolve(result).then(async (answer) => {
            const reconcile = Reflect.get(this.host.scopedAdapter, 'reconcileInternalFile')
            if (typeof reconcile === 'function') {
              this.runtimeFence?.assertOwned()
              await reconcileVaultFile(this.host.vault, this.host.scopedAdapter, paths[1])
              this.runtimeFence?.assertOwned()
            }
            return answer
          })
        }
        guardedMethods.set(key, { source, wrapped })
        return wrapped
      },
    })
  }

  nativeFor(disk: DataAdapter): NativeFs | null {
    const cached = this.nativePorts.get(disk)
    if (cached) return cached
    const methods = new Map<
      PropertyKey,
      { source: unknown; wrapped: (...args: unknown[]) => unknown }
    >()
    const raw = nativeOf(
      disk,
      (paths = [], mutation = true) => {
        if (mutation) for (const path of paths) this.host.inventory()?.mutations.add(path)
        this.runtimeFence?.assertOwned()
        this.host.externalCoordination.assertEnginePaths(paths)
      },
      this.host.privateRoot ? this.host.privateRoot + '/recovery' : undefined,
      this.host.diagnostic
    )
    const native =
      raw &&
      new Proxy(raw, {
        get: (target, key) => {
          const value = Reflect.get(target, key)
          if (
            typeof value !== 'function' ||
            ![
              'rename',
              'replaceFenced',
              'replaceFencedIdentity',
              'installExclusive',
              'restoreDirectoryExclusive',
              'archiveBackup',
              'rmdirEmpty',
              'syncPath',
              'syncFile',
            ].includes(String(key))
          )
            return value
          const cached = methods.get(key)
          if (cached?.source === value) return cached.wrapped
          const wrapped = (...args: unknown[]) => {
            if (key === 'syncPath' || key === 'syncFile')
              return this.host.trackMutation(Promise.resolve(value.apply(target, args)))
            const count = key === 'archiveBackup' || key === 'rmdirEmpty' ? 1 : 2
            return this.host.withScanMutation(
              args.slice(0, count) as string[],
              () => value.apply(target, args),
              key === 'installExclusive' ? [args[1] as string] : []
            )
          }
          methods.set(key, { source: value, wrapped })
          return wrapped
        },
      })
    const port =
      native && this.runtimeFence
        ? fencedPort(
            native,
            this.runtimeFence,
            [
              'rename',
              'rmdirEmpty',
              'replaceFenced',
              'replaceFencedIdentity',
              'installExclusive',
              'restoreDirectoryExclusive',
              'archiveBackup',
              'syncPath',
              'syncFile',
              'sameObject',
              'fileIdentity',
              'pathCandidateStat',
            ],
            false
          )
        : native
    if (port) this.nativePorts.set(disk, port)
    return port
  }
}
