import { uiFields, UiError, uiMessage } from '@/i18n/streamBErrors'
import type { Ref } from 'vue'
import { ChannelError } from '@abele/channel-protocol'
import type { RepositoryRevision } from '@abele/node-protocol'
import {
  pathTargetKey,
  type NodePathPort,
  type PathDocument,
  type PathFileStage,
  type PathTarget,
} from './NodePathPort'
import type { NodePathTree } from './NodePathTree'

/** What reading files needs of the model whose targets they belong to. */
export interface PathDocumentsOwner {
  port: NodePathPort
  online: Readonly<Ref<boolean>>
  tree: Pick<
    NodePathTree,
    'knownRead' | 'revisionEpoch' | 'invalidateRevision' | 'rememberRevision'
  >
  disposed(): boolean
  /** The person has the current version of this change in front of them. */
  reviewed(target: PathTarget, path: string, changeId: string): void
}

/** Files read from the node, the latest of them retained (4 MB in all) for when it is offline. */
export class NodePathDocuments {
  private retained = new Map<string, { document: PathDocument; bytes: number }>()
  private retainedBytes = 0

  constructor(private readonly owner: PathDocumentsOwner) {}

  has(target: PathTarget, path: string, stage?: PathFileStage): boolean {
    return this.retained.has(JSON.stringify([pathTargetKey(target), path, stage, undefined]))
  }
  async open(
    target: PathTarget,
    path: string,
    stage?: PathFileStage,
    revision?: RepositoryRevision,
    publish: (document: PathDocument) => boolean = () => true,
    fresh = false
  ): Promise<PathDocument> {
    target = Object.freeze({ ...target })
    const cacheKey = JSON.stringify([pathTargetKey(target), path, stage, revision])
    if (!this.owner.online.value) {
      const retained = this.retained.get(cacheKey)
      if (!retained) throw new UiError(uiMessage('streamBError.d6473017d0'))
      return uiFields(
        {
          ...retained.document,
          note: 'Offline · retained version. Reconnect to capture current bytes.',
        },
        { note: uiMessage('streamBError.cf3ad06448') },
        retained.document
      )
    }
    const key = pathTargetKey(target)
    let known = revision || fresh ? undefined : this.owner.tree.knownRead(target)
    let epoch = this.owner.tree.revisionEpoch(target)
    let file: PathDocument
    try {
      file = await this.owner.port.file({ ...target }, path, stage, revision, known)
    } catch (error) {
      if (!known || !(error instanceof ChannelError) || error.code !== 'stale_revision') throw error
      // An error from A must not delete B if a refresh won the race while A was in flight.
      if (epoch === this.owner.tree.revisionEpoch(target))
        this.owner.tree.invalidateRevision(target)
      known = this.owner.tree.knownRead(target)
      epoch = this.owner.tree.revisionEpoch(target)
      file = await this.owner.port.file({ ...target }, path, stage, revision, known)
    }
    if (this.owner.disposed()) return file
    if (
      pathTargetKey(file.target) !== key ||
      file.target.projectId !== target.projectId ||
      file.target.registrationId !== target.registrationId
    )
      throw new UiError(uiMessage('streamBError.4566a5a6f4'))
    if (!publish(file)) return file
    // An accepted display still owns its retained bytes even if target metadata advanced.
    // Only promotion into the shared working-revision cache is fenced by that epoch.
    if (
      !revision &&
      file.revision?.kind === 'working' &&
      epoch === this.owner.tree.revisionEpoch(target)
    ) {
      const changes =
        known && JSON.stringify(known.revision) === JSON.stringify(file.revision)
          ? known.changes
          : undefined
      this.owner.tree.rememberRevision(target, {
        revision: file.revision,
        ...(changes ? { changes } : {}),
      })
    }
    const bytes =
      (file.image?.bytes.byteLength ?? 0) +
      new TextEncoder().encode(file.text + (file.change?.before ?? '') + (file.change?.after ?? ''))
        .length
    const previous = this.retained.get(cacheKey)
    if (previous) {
      this.retainedBytes -= previous.bytes
      this.retained.delete(cacheKey)
    }
    if (bytes <= 4 * 1024 * 1024) {
      this.retained.set(cacheKey, { document: file, bytes })
      this.retainedBytes += bytes
    }
    while (this.retainedBytes > 4 * 1024 * 1024) {
      const key = this.retained.keys().next().value!
      this.retainedBytes -= this.retained.get(key)!.bytes
      this.retained.delete(key)
    }
    // Frozen commits are not evidence that the current working change has been reviewed.
    if (!revision && file.change?.changeId) this.owner.reviewed(target, path, file.change.changeId)
    return file
  }
  clear(): void {
    this.retained.clear()
    this.retainedBytes = 0
  }
}
