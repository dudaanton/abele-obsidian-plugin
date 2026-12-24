import { uiErrorMessage, UiError, uiMessage } from '@/i18n/streamBErrors'

import { searchNodePathCode } from './NodePathSearch'
import type { RepositoryRevision } from '@abele/node-protocol'
import type { PathTreeBatch } from './nodePathChanges'
import type { CommitSummary, FileChange, TreeEntry } from '@/components/nodeWork/types'
import { formatTimestamp } from '@/helpers/displayFormat'
import { COMMIT_FILE_READS, eachBounded } from './bounded'
import {
  commitSummary,
  pathPages,
  pathStatus,
  supportedNodePathCapabilities,
  type PathNode,
  type ReadClient,
} from './nodePathWire'
import { NodePathCatalogueReader } from './NodePathCatalogueReader'
import { NodePathContentReader } from './NodePathContentReader'
import { NodePathBranchReader } from './NodePathBranchReader'
import { watchNodePath } from './nodePathWatch'
import { GIT_WRITE_CAPABILITY, nodePathGit, type NodeGitClient, type PathGit } from './nodePathGit'
import type { PathForge } from './nodePathForge'
import type {
  NewPull,
  PathPulls,
  NodePathPort,
  PathCatalogue,
  PathDocument,
  PathFileStage,
  PathBranch,
  PathInspection,
  PathTarget,
  PathTreePage,
  KnownPathRead,
} from './NodePathModel'

export { pathPages, pathStatus, supportedNodePathCapabilities } from './nodePathWire'
export { reverseNodePatch } from './NodePathContentReader'

/** Schema-validated node reads; enriched fields are explicitly capability-gated. */
export class NodePathClientPort implements NodePathPort {
  protected capabilities: string[] = []
  private readonly node: PathNode
  private readonly places: NodePathCatalogueReader
  private readonly branches: NodePathBranchReader
  private readonly contents: NodePathContentReader
  private description?: ReturnType<ReadClient['describe']>
  private treeReads = 0
  private treeQueue: (() => void)[] = []
  private interactiveReads = 0
  private resumeTrees: (() => void)[] = []
  private statusReads = new Map<string, ReturnType<NodePathClientPort['readStatus']>>()
  constructor(
    readonly client: ReadClient,
    readonly identity: { nodeId: string; registrationId: string },
    /** The git service a folder's remote lives on, for its pull requests. */
    private readonly forge?: PathForge
  ) {
    this.node = {
      client,
      identity,
      capabilities: () => this.capabilities,
      describe: (refresh) => this.describe(refresh),
    }
    this.places = new NodePathCatalogueReader(this.node)
    this.branches = new NodePathBranchReader(
      this.node,
      this.places.worktrees,
      () => this.git,
      forge
    )
    this.contents = new NodePathContentReader(this.node, (target, revision) =>
      this.status(target, revision)
    )
  }
  invalidate(target?: PathTarget): void {
    if (target) {
      this.places.forget(target)
      for (const key of this.statusReads.keys()) {
        const [nodeId, id] = JSON.parse(key) as [string, string]
        if (nodeId === target.nodeId && id === target.id) this.statusReads.delete(key)
      }
    } else {
      this.statusReads.clear()
      this.places.forget()
      this.description = undefined
    }
  }
  /** Git writes, once the node says it has them and its client speaks them. */
  get git(): PathGit | undefined {
    const git = (this.client.repository as unknown as { git?: NodeGitClient }).git
    return git && this.capabilities.includes(GIT_WRITE_CAPABILITY) ? nodePathGit(git) : undefined
  }
  /** Pull requests come from the remote's git service, which only the node's git can name. */
  get pulls(): ((target: PathTarget) => Promise<PathPulls>) | undefined {
    const git = this.git
    return git && this.forge ? (target) => this.branches.pulls(git, target) : undefined
  }
  get createPull():
    | ((target: PathTarget, pull: NewPull) => Promise<{ number: number; url?: string }>)
    | undefined {
    const git = this.git
    return git && this.forge
      ? (target, pull) => this.branches.createPull(git, target, pull)
      : undefined
  }
  branch(target: PathTarget, base?: string): Promise<PathBranch> {
    return this.branches.branch(target, base)
  }
  private describe(refresh = false): ReturnType<ReadClient['describe']> {
    if (refresh) this.description = undefined
    return (this.description ??= this.client
      .describe()
      .then((description) => {
        this.capabilities = supportedNodePathCapabilities(description)
        return description
      })
      .catch((error: unknown) => {
        this.description = undefined
        throw error
      }))
  }
  catalogue(capabilities?: (capabilities: string[]) => void): Promise<PathCatalogue> {
    return this.places.catalogue(capabilities)
  }
  subscribe(notify: () => void): Promise<() => void> {
    return this.places.subscribe(notify)
  }
  async inspect(
    target: PathTarget,
    files = true,
    observed?: RepositoryRevision
  ): Promise<PathInspection> {
    if (target.kind === 'workspace')
      return { entries: files ? (await this.tree(target, '')).entries : [], changes: [] }
    const revision =
      observed ?? (await this.client.repository.observe({ worktree_id: target.id })).revision
    const status = await this.status(target, revision)
    const head = revision.kind === 'commit' ? revision.commit : revision.head
    const last = head
      ? (
          await this.client.repository.history({
            worktree_id: target.id,
            revision: { kind: 'commit', commit: head },
            limit: 1,
          })
        ).entries[0]
      : undefined
    return {
      revision,
      lastCommit: last
        ? `${last.subject} · ${formatTimestamp(last.authored_at).label}`
        : 'No commits yet',
      changes: status.map(pathStatus),
      entries: files ? (await this.tree(target, '', undefined, revision)).entries : [],
      ...(this.capabilities.includes('node_path_v2')
        ? await this.divergence(target)
        : { note: 'Change times and branch divergence require an updated node.' }),
    }
  }
  async search(target: PathTarget, query: string): Promise<TreeEntry[]> {
    const rows =
      target.kind === 'worktree'
        ? await (async () => {
            const { revision } = await this.client.repository.observe({ worktree_id: target.id })
            return pathPages((cursor) =>
              this.client.repository.search({
                worktree_id: target.id,
                revision,
                query,
                mode: 'filename',
                scope: 'repository',
                case_sensitive: false,
                limit: 100,
                cursor,
              })
            )
          })()
        : await pathPages((cursor) =>
            this.client.nodePath.search({
              workspace_id: target.id,
              query,
              mode: 'filename',
              case_sensitive: false,
              limit: 100,
              cursor,
            })
          )
    return [...new Set(rows.map((row) => row.path))].map((path) => ({
      path,
      name: path.split('/').pop()!,
      kind: 'file',
    }))
  }
  searchCode(...args: Parameters<NonNullable<NodePathPort['searchCode']>>) {
    return searchNodePathCode(this.client, ...args)
  }
  protected status(target: PathTarget, revision: RepositoryRevision) {
    const key = JSON.stringify([target.nodeId, target.id, revision])
    const previous = this.statusReads.get(key)
    if (previous !== undefined) return previous
    const read = this.readStatus(target, revision).catch((error: unknown) => {
      this.statusReads.delete(key)
      throw error
    })
    this.statusReads.set(key, read)
    if (this.statusReads.size > 64) this.statusReads.delete(this.statusReads.keys().next().value)
    return read
  }
  private readStatus(target: PathTarget, revision: RepositoryRevision) {
    return pathPages((cursor) =>
      this.client.repository.status({
        worktree_id: target.id,
        revision,
        cursor,
        ...(this.capabilities.includes('node_path_v2') ? { include_change_details: true } : {}),
      })
    )
  }
  private async divergence(
    target: PathTarget
  ): Promise<Pick<PathInspection, 'ahead' | 'behind' | 'base' | 'note'>> {
    const result = await this.client.nodePath.divergence({ worktree_id: target.id })
    return {
      ahead: result.ahead ?? undefined,
      behind: result.behind ?? undefined,
      base: result.base_ref ?? undefined,
      ...(result.reason !== 'ok'
        ? {
            note:
              result.reason === 'default_branch_required'
                ? 'Choose the default branch in repository settings to compare divergence.'
                : 'No commits yet on one side of this comparison.',
          }
        : {}),
    }
  }
  /** Bound the recursive browser across concurrent refreshes, not just within one folder. */
  private async treeRead<T>(read: () => Promise<T>): Promise<T> {
    if (this.treeReads >= 4) await new Promise<void>((resolve) => this.treeQueue.push(resolve))
    else ++this.treeReads
    try {
      while (this.interactiveReads)
        await new Promise<void>((resolve) => this.resumeTrees.push(resolve))
      return await read()
    } finally {
      const next = this.treeQueue.shift()
      if (next) next()
      else --this.treeReads
    }
  }
  private async gitTree(
    id: string,
    revision: RepositoryRevision,
    path = '',
    budget = { count: 0 }
  ): Promise<TreeEntry[]> {
    const entries = await pathPages((cursor) =>
      this.treeRead(() => this.client.repository.tree({ worktree_id: id, revision, path, cursor }))
    )
    const out = await Promise.all(
      entries.map(async (entry): Promise<TreeEntry | undefined> => {
        if (++budget.count > 10000) throw new UiError(uiMessage('streamBError.6714d255c9'))
        if (entry.kind === 'file') return { path: entry.path, name: entry.name, kind: 'file' }
        if (entry.kind === 'directory')
          return {
            path: entry.path,
            name: entry.name,
            kind: 'folder',
            children: await this.gitTree(id, revision, entry.path, budget),
          }
      })
    )
    return out.filter((entry): entry is TreeEntry => entry !== undefined)
  }
  async tree(
    target: PathTarget,
    path = '',
    cursor?: string,
    observed?: RepositoryRevision
  ): Promise<PathTreePage> {
    const revision =
      target.kind === 'worktree'
        ? (observed ?? (await this.client.repository.observe({ worktree_id: target.id })).revision)
        : undefined
    const page =
      target.kind === 'worktree'
        ? await this.treeRead(() =>
            this.client.repository.tree({
              worktree_id: target.id,
              revision: revision!,
              path,
              cursor,
            })
          )
        : await this.treeRead(() => this.client.listFiles(target.id, path, cursor))
    if ('incomplete' in page && page.incomplete)
      throw new UiError(
        page.omissions.join(' · ')
          ? uiErrorMessage(new Error(page.omissions.join(' · ')))
          : uiMessage('streamBError.e12006025a')
      )
    return {
      revision,
      cursor: 'cursor' in page ? page.cursor : (page.next ?? null),
      entries: page.entries.flatMap((entry): TreeEntry[] =>
        entry.kind === 'file'
          ? [{ path: entry.path, name: entry.name, kind: 'file' }]
          : entry.kind === 'directory'
            ? [{ path: entry.path, name: entry.name, kind: 'folder' }]
            : []
      ),
    }
  }
  private async interactive<T>(read: () => Promise<T>): Promise<T> {
    ++this.interactiveReads
    try {
      return await read()
    } finally {
      if (!--this.interactiveReads) {
        const waiting = this.resumeTrees.splice(0)
        for (const resume of waiting) resume()
      }
    }
  }
  file(
    target: PathTarget,
    path: string,
    stage?: PathFileStage,
    frozen?: RepositoryRevision,
    known?: KnownPathRead
  ): Promise<PathDocument> {
    return this.interactive(() => this.contents.readFile(target, path, stage, frozen, known))
  }
  history(target: PathTarget, cursor?: string, frozen?: RepositoryRevision) {
    return this.interactive(() => this.readHistory(target, cursor, frozen))
  }
  private async readHistory(target: PathTarget, cursor?: string, frozen?: RepositoryRevision) {
    if (target.kind !== 'worktree') throw new UiError(uiMessage('streamBError.d822bad866'))
    const observed =
      frozen ?? (await this.client.repository.observe({ worktree_id: target.id })).revision
    const revision: RepositoryRevision | undefined =
      observed.kind === 'commit'
        ? observed
        : observed.head
          ? { kind: 'commit', commit: observed.head }
          : undefined
    if (!revision) return { entries: [], cursor: null, revision }
    const page = await this.client.repository.history({
      worktree_id: target.id,
      revision,
      cursor,
      limit: 100,
    })
    if (page.incomplete)
      throw new UiError(
        page.omissions.join(' · ')
          ? uiErrorMessage(new Error(page.omissions.join(' · ')))
          : uiMessage('streamBError.7d3850fd71')
      )
    return { entries: page.entries.map(commitSummary), cursor: page.cursor, revision }
  }
  /** A commit and every file it changed, contents included. */
  async commit(target: PathTarget, hash: string): Promise<CommitSummary> {
    const index = await this.commitIndex(target, hash),
      files = [...(index.files ?? [])]
    await eachBounded(files, COMMIT_FILE_READS, async (file, i) => {
      files[i] = await this.commitFile(target, index, file)
    })
    return { ...index, files }
  }
  /**
   * A commit and the paths it changed, without their contents: two reads however big the commit
   * is, so its page opens at once. Each file stays `pending` until `commitFile` reads it.
   */
  async commitIndex(target: PathTarget, hash: string): Promise<CommitSummary> {
    const revision = { kind: 'commit' as const, commit: hash }
    const commit = await this.client.repository.commit({ worktree_id: target.id, revision })
    const parent = commit.parents[0]
    const pending = (path: string, kind: FileChange['kind']): FileChange => ({
      path,
      kind,
      before: '',
      after: '',
      added: 0,
      removed: 0,
      pending: true,
    })
    const files: FileChange[] = []
    if (parent) {
      const changed = await pathPages((cursor) =>
        this.client.repository.compare({
          worktree_id: target.id,
          base: { kind: 'commit', commit: parent },
          head: revision,
          mode: 'endpoint',
          cursor,
        })
      )
      for (const entry of changed)
        files.push(
          pending(
            entry.path,
            entry.status.startsWith('A')
              ? 'added'
              : entry.status.startsWith('D')
                ? 'deleted'
                : 'modified'
          )
        )
    } else {
      const walk = (entries: TreeEntry[]) => {
        for (const entry of entries)
          if (entry.kind === 'folder') walk(entry.children ?? [])
          else files.push(pending(entry.path, 'added'))
      }
      walk(await this.gitTree(target.id, revision))
    }
    return { ...commitSummary(commit), ...(parent ? { parent } : {}), files }
  }
  /**
   * Both sides of one file a commit changed, read as the commit page reaches it. One read at a
   * time, and tree reads wait meanwhile: the node refuses a fifth repository read in flight.
   */
  commitFile(target: PathTarget, commit: CommitSummary, file: FileChange): Promise<FileChange> {
    return this.interactive(() => this.contents.readCommitFile(target, commit, file))
  }
  /**
   * `changed`, when given, receives the node's change batches in order on a node that streams
   * them; `notify` then asks for a full reread only when a batch is incomplete, one is missing,
   * or the node says it lost track.
   */
  async watch(
    target: PathTarget,
    notify: () => void,
    changed?: (batch: PathTreeBatch) => void
  ): Promise<() => void> {
    await this.describe()
    return watchNodePath(this.client, () => this.capabilities, target, notify, changed)
  }
}
