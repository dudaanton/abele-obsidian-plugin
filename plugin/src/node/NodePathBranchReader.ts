import { UiError, uiMessage } from '@/i18n/streamBErrors'
import type { WorktreeEntry } from '@abele/node-protocol'
import type { BranchState } from '@/components/nodeWork/types'
import type { PathForge } from './nodePathForge'
import type { PathGit } from './nodePathGit'
import type { NewPull, PathBranch, PathChange, PathPulls, PathTarget } from './NodePathPort'
import { branchName, changeKind, pathPages, type PathNode } from './nodePathWire'
import { shortRef } from './presentation'

/** A worktree's branch against its base and its remote, with the pull requests of that remote. */
export class NodePathBranchReader {
  private forgePulls = new Map<string, { at: number; read: ReturnType<PathForge['pulls']> }>()
  constructor(
    private readonly node: PathNode,
    /** The worktrees as last listed: a branch's own name, and the project's root branch. */
    private readonly worktrees: ReadonlyMap<string, WorktreeEntry>,
    /** Git on the node, where it offers it. */
    private readonly git: () => PathGit | undefined,
    private readonly forge?: PathForge
  ) {}
  /** A service's open pull requests, read at most once a minute: every save observes anew. */
  private readPulls(repo: Parameters<PathForge['pulls']>[0]): ReturnType<PathForge['pulls']> {
    const key = `${this.forge!.cacheKey?.(repo) ?? repo.kind}:${repo.deployment ?? repo.host}/${repo.owner}/${repo.name}`,
      known = this.forgePulls.get(key)
    if (known && Date.now() - known.at < 60000) return known.read
    const read = this.forge!.pulls(repo)
    this.forgePulls.set(key, { at: Date.now(), read })
    read.catch(() => this.forgePulls.delete(key))
    return read
  }
  async pulls(git: PathGit, target: PathTarget): Promise<PathPulls> {
    const info = await git.info(target)
    if (!info.forge) return { remote: null, connected: false, pulls: [] }
    const read = await this.readPulls(info.forge)
    return { remote: `${info.forge.owner}/${info.forge.name}`, ...read }
  }
  async createPull(
    git: PathGit,
    target: PathTarget,
    pull: NewPull
  ): Promise<{ number: number; url?: string }> {
    const info = await git.info(target)
    if (!info.forge) throw new UiError(uiMessage('streamBError.91f21e6d95'))
    if (!info.branch) throw new UiError(uiMessage('streamBError.474dc449ab'))
    const made = await this.forge!.create(info.forge, { ...pull, head: info.branch })
    this.forgePulls.clear()
    return made
  }
  /**
   * Where the branch stands: its base (the default branch or the one chosen), how far apart they
   * are, the remote branch of the same name and what is not on it yet, and the files the branch
   * committed that its base does not have.
   */
  async branch(target: PathTarget, base?: string): Promise<PathBranch> {
    await this.node.describe()
    if (target.kind !== 'worktree' || !this.node.capabilities().includes('node_path_v2'))
      throw new UiError(uiMessage('streamBError.d4a2fc884b'))
    const own = this.worktrees.get(target.id)?.branch ?? null
    const name = own ? branchName(own) : null
    let [divergence, refs] = await Promise.all([
      this.node.client.nodePath.divergence({
        worktree_id: target.id,
        ...(base ? { base_ref: base } : {}),
      }),
      pathPages((cursor) => this.node.client.repository.refs({ worktree_id: target.id, cursor })),
    ])
    const remotes = name
      ? refs.filter((r) => /^refs\/remotes\/[^/]+\//.test(r.name) && r.name.endsWith(`/${name}`))
      : []
    // The remote branch of the same name, origin's first: how far the branch is pushed.
    const upstream = remotes.find((r) => r.name === `refs/remotes/origin/${name}`) ?? remotes[0]
    // The node's git names the real upstream and a rebase that stopped; without it, the remote
    // branch of the same name stands in for the upstream.
    const info = await this.git()?.info(target)
    if (!base && !divergence.base_ref && divergence.reason === 'default_branch_required') {
      const rootBranch = [...this.worktrees.values()].find(
        (row) => row.project_id === target.projectId && row.kind === 'root'
      )?.branch
      const candidates = [
        info?.defaultBranch,
        refs.find((ref) => ref.name === 'refs/remotes/origin/HEAD')?.symbolic,
        rootBranch && rootBranch !== own ? `refs/heads/${branchName(rootBranch)}` : undefined,
        ...['main', 'master', 'trunk'].map((name) => `refs/heads/${name}`),
      ]
      const fallback = candidates.find(
        (candidate) => candidate && candidate !== own && refs.some((ref) => ref.name === candidate)
      )
      if (fallback)
        divergence = await this.node.client.nodePath.divergence({
          worktree_id: target.id,
          base_ref: fallback,
        })
    }
    const pr =
      info?.forge && info.branch && this.forge
        ? (await this.readPulls(info.forge).catch((): undefined => undefined))?.pulls.find(
            (p) => p.branch === info.branch
          )
        : undefined
    const pushed =
      !info && upstream
        ? await this.node.client.nodePath.divergence({
            worktree_id: target.id,
            base_ref: upstream.name,
          })
        : undefined
    const ahead = divergence.ahead ?? 0
    const committed =
      ahead && divergence.base_commit && divergence.head_commit
        ? (
            await pathPages((cursor) =>
              this.node.client.repository.compare({
                worktree_id: target.id,
                base: { kind: 'commit', commit: divergence.base_commit! },
                head: { kind: 'commit', commit: divergence.head_commit! },
                mode: 'merge-base',
                cursor,
              })
            )
          ).map(
            (entry): PathChange => ({
              path: entry.path,
              kind: changeKind(entry.status),
              before: '',
              after: '',
              added: 0,
              removed: 0,
            })
          )
        : []
    const state: BranchState = {
      ...(info ? { hasRemote: info.hasRemote } : {}),
      base: divergence.base_ref ? shortRef(divergence.base_ref) : null,
      ...(divergence.base_ref ? { baseRef: divergence.base_ref } : {}),
      ahead,
      behind: divergence.behind ?? 0,
      ...(info
        ? {
            ...(pr ? { pr } : {}),
            ...(info.upstream ? { upstream: shortRef(info.upstream.ref) } : {}),
            unpushed: info.upstream?.ahead ?? 0,
            ...(info.operation &&
            (info.operation.kind === 'rebase' || info.operation.kind === 'merge')
              ? {
                  stopped: {
                    kind: info.operation.kind,
                    onto: divergence.base_ref ? shortRef(divergence.base_ref) : '',
                    conflicts: info.operation.conflicts.length,
                  },
                }
              : {}),
          }
        : {
            ...(upstream ? { upstream: shortRef(upstream.name) } : {}),
            unpushed: pushed?.ahead ?? 0,
          }),
    }
    return {
      state,
      committed,
      refs: refs
        .filter((r) => !r.symbolic && r.name !== own && !r.name.endsWith('/HEAD'))
        .map((r) => r.name),
    }
  }
}
