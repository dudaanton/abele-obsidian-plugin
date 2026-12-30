import { ChannelError } from '@abele/channel-protocol'
import type { WorktreeEntry } from '@abele/node-protocol'
import { nodeAdvertisesMethod } from './advertisedMethods'
import { eachBounded } from './bounded'
import { supportsExpectedTarget } from './expectedTarget'
import { readStore } from './NodeClientStore'
import { nodePages } from './nodePages'
import { bindPathTarget } from './nodePathChat'
import type { PathCatalogue, PathTarget } from './NodePathPort'
import { branchName, pathPages, record, type PathNode, type ReadClient } from './nodePathWire'
import { sessionActivity } from './sessionActivity'
import { worktreeDisplayPath } from './worktreePresentation'

/** Session bindings read at once; the node refuses reads beyond a few together. */
const SESSION_READS = 2

/**
 * The node's folders, their worktrees and the sessions bound to each. Owns what makes the next
 * listing cheap: bindings and subscriptions already known, dropped as soon as an event or the
 * caller says they may have moved.
 */
export class NodePathCatalogueReader {
  /** Every worktree listed so far, those the panel does not show included. */
  readonly worktrees = new Map<string, WorktreeEntry>()
  private subscribedSessions = new Set<string>()
  /** Where each session works, kept only while the node's events say when it moves. */
  private readonly sessionTargets = new Map<
    string,
    { workspace: string | null | undefined; target: PathTarget }
  >()
  /** Moves with every forgotten binding, so a read begun before it is not kept. */
  private sessionEpoch = 0
  private listeners = 0
  private readonly workspaceCatalogues = new Map<
    string,
    Awaited<ReturnType<ReadClient['listWorkspaces']>>
  >()
  constructor(private readonly node: PathNode) {}
  forget(target?: PathTarget): void {
    if (target) {
      this.worktrees.delete(target.id)
      for (const [session, bound] of this.sessionTargets)
        if (bound.target.id === target.id) this.sessionTargets.delete(session)
      ++this.sessionEpoch
    } else {
      this.worktrees.clear()
      this.subscribedSessions.clear()
      this.forgetSessionTargets()
    }
  }
  private forgetSessionTargets(session?: string): void {
    ++this.sessionEpoch
    if (session) this.sessionTargets.delete(session)
    else this.sessionTargets.clear()
  }
  private binding(projectId: string, kind: PathTarget['kind'], id: string): PathTarget {
    return { ...this.node.identity, projectId, kind, id }
  }
  private async folderAbsent(path: string): Promise<boolean> {
    const root = path.replace(/\/+$/, '') || '/'
    const parent = root.slice(0, root.lastIndexOf('/')) || '/'
    if (parent === root) return false
    try {
      const entries = await pathPages((cursor) =>
        this.node.client.nodePath.directories({ path: parent, ...(cursor ? { cursor } : {}) })
      )
      return !entries.some((entry) => entry.path.replace(/\/+$/, '') === root)
    } catch (error) {
      // An unreadable parent cannot prove the folder is gone; retain confirmation recovery.
      console.debug('[Abele] node path: parent directory check unavailable', error)
      return false
    }
  }
  async catalogue(capabilities?: (capabilities: string[]) => void): Promise<PathCatalogue> {
    const started = performance.now()
    const timed = async <T>(call: string, read: () => Promise<T>): Promise<T> => {
      const start = performance.now()
      try {
        return await read()
      } finally {
        console.debug('[Abele] node path: catalogue call', call, {
          ms: Math.round(performance.now() - start),
        })
      }
    }
    const description = await timed('describe', () => this.node.describe(true))
    capabilities?.([...this.node.capabilities()])
    const guarded = supportsExpectedTarget(description)
    const enriched = this.node.capabilities().includes('node_path_v2')
    const lazyDirty = this.node.capabilities().includes('repository_exact_file_v1')
    const [projects, sessions] = await Promise.all([
      nodePages(
        (after) => timed('listProjects', () => this.node.client.listProjects(after)),
        (p) => p.project_id
      ),
      nodePages(
        (after) => timed('listSessions', () => this.node.client.listSessions(after)),
        (s) => s.session_id
      ),
    ])
    const targets: PathTarget[] = [],
      workspaceTargets = new Map<string, PathTarget>()
    const folders: PathCatalogue['folders'] = []
    /** Places this read found in order; a kept binding to any other is read again. */
    const present = new Set<string>()
    for (const project of projects) {
      let unavailable = false
      let identityChanged = false
      const captureUnavailable = (error: ChannelError) => {
        unavailable = true
        identityChanged ||=
          error.code === 'stale_resource' &&
          error.details?.reason === 'folder_identity_changed' &&
          error.details.project_id === project.project_id &&
          error.details.path === project.root_path &&
          error.details.recovery === 'confirm_re_registration'
      }
      const workspaces = await nodePages(
        (after) =>
          timed('listWorkspaces', () => this.node.client.listWorkspaces(project.project_id, after)),
        (w) => w.workspace_id
      ).catch((error: unknown) => {
        if (
          !(error instanceof ChannelError) ||
          !['repository_unavailable', 'stale_resource'].includes(error.code)
        )
          throw error
        console.debug('[Abele] node path: registered workspace unavailable', project.project_id)
        captureUnavailable(error)
        return this.workspaceCatalogues.get(project.project_id) ?? []
      })
      if (!unavailable) this.workspaceCatalogues.set(project.project_id, workspaces)
      if (unavailable && !project.repository_path) {
        const confirmIdentity = identityChanged && !(await this.folderAbsent(project.root_path))
        const root = workspaces.find((w) => w.kind === 'root' && w.state !== 'removed')
        if (root) targets.push(this.binding(project.project_id, 'workspace', root.workspace_id))
        folders.push({
          id: project.project_id,
          name: project.root_path.split('/').pop() || project.root_path,
          path: project.root_path,
          git: false,
          missing: true,
          ...(confirmIdentity
            ? { identityChanged: { path: project.root_path, trust: project.trust } }
            : {}),
          copies: [],
        })
        continue
      }
      if (project.repository_path) {
        const rows = unavailable
          ? []
          : await pathPages((cursor) =>
              timed('repository.v1.worktrees', () =>
                this.node.client.repository.worktrees({
                  project_id: project.project_id,
                  cursor,
                  ...(lazyDirty ? { include_dirty: false } : {}),
                  ...(enriched ? { include_selection: true } : {}),
                  ...(nodeAdvertisesMethod(this.node.client, 'repository.v1.file.directory')
                    ? { include_identity: true }
                    : {}),
                })
              )
            ).catch((error: unknown): WorktreeEntry[] => {
              // The project's fingerprint is checked before filesystem availability. A
              // removed .git can therefore refuse the entire catalogue as stale_resource.
              // This is not an obsolete worktree ID: choosing another row cannot repair it.
              if (
                !(error instanceof ChannelError) ||
                !['repository_unavailable', 'stale_resource'].includes(error.code)
              )
                throw error
              console.debug(
                '[Abele] node path: registered repository unavailable',
                project.project_id
              )
              captureUnavailable(error)
              return []
            })
        if (unavailable) {
          const confirmIdentity = identityChanged && !(await this.folderAbsent(project.root_path))
          const root = workspaces.find((w) => w.kind === 'root' && w.state !== 'removed')
          if (root) targets.push(this.binding(project.project_id, 'workspace', root.workspace_id))
          folders.push({
            id: project.project_id,
            name: project.root_path.split('/').pop() || project.root_path,
            path: project.root_path,
            git: true,
            missing: true,
            ...(confirmIdentity
              ? { identityChanged: { path: project.root_path, trust: project.trust } }
              : {}),
            copies: [],
          })
          continue
        }
        rows.sort((a, b) => Number(b.kind === 'root') - Number(a.kind === 'root'))
        const listed = rows.filter((w) =>
          enriched ? w.listed === true || w.kind === 'root' : w.kind !== 'external'
        )
        for (const row of rows) {
          this.worktrees.set(row.worktree_id, row)
          if (row.availability === 'available') present.add(row.worktree_id)
        }
        for (const row of listed) {
          const target = this.binding(project.project_id, 'worktree', row.worktree_id)
          const workspace = workspaces.find((w) => w.workspace_id === row.workspace_id)
          const path =
            row.kind === 'root'
              ? project.root_path
              : (row.identity?.canonical_path ??
                workspace?.path ??
                (row.path_label.startsWith('/') ? row.path_label : undefined))
          if (path?.startsWith('/'))
            target.location = {
              root: project.root_path,
              path,
              kind: row.kind,
            }
          targets.push(target)
          if (row.workspace_id) workspaceTargets.set(row.workspace_id, target)
        }
        folders.push({
          id: project.project_id,
          name: project.root_path.split('/').pop() || project.root_path,
          path: project.root_path,
          git: true,
          copies: listed.map((w) => ({
            id: w.worktree_id,
            kind: w.kind === 'root' ? 'project' : w.detached ? 'detached' : 'worktree',
            branch: branchName(w.branch),
            path: worktreeDisplayPath(w.path_label, w.branch),
            changed: 0,
            missing: w.availability !== 'available',
          })),
        })
      } else {
        const root = workspaces.find((w) => w.kind === 'root' && w.state !== 'removed')
        if (root) {
          const target = this.binding(project.project_id, 'workspace', root.workspace_id)
          targets.push(target)
          present.add(root.workspace_id)
          workspaceTargets.set(root.workspace_id, target)
        }
        folders.push({
          id: project.project_id,
          name: project.root_path.split('/').pop() || project.root_path,
          path: project.root_path,
          git: false,
          copies: [],
        })
      }
    }
    const bound: PathCatalogue['sessions'] = []
    let failed = false
    const readSession = async (session: (typeof sessions)[number], index: number) => {
      let target = session.workspace_id ? workspaceTargets.get(session.workspace_id) : undefined
      if (this.node.capabilities().includes('node_path_execution')) {
        const known = this.sessionTargets.get(session.session_id)
        if (known && known.workspace === session.workspace_id && present.has(known.target.id))
          target = known.target
        else {
          const epoch = this.sessionEpoch
          try {
            const binding = await timed('sessionWorktreeGet', () =>
              this.node.client.nodePath.sessionWorktreeGet({
                session_id: session.session_id,
                ...(guarded ? { include_incarnation: true } : {}),
              })
            )
            target = {
              ...bindPathTarget(this.node.identity, binding.project_id, binding.target),
              ...(binding.incarnation ? { incarnation: binding.incarnation } : {}),
            }
            if (this.listeners && epoch === this.sessionEpoch)
              this.sessionTargets.set(session.session_id, {
                workspace: session.workspace_id,
                target,
              })
          } catch (error) {
            if (
              !(
                error instanceof ChannelError &&
                ['workspace_required', 'stale_resource', 'repository_unavailable'].includes(
                  error.code
                )
              )
            )
              throw error
            // A dead binding is unresolved, never rebound to a replacement worktree.
            target = undefined
          }
        }
      }
      if (target && !this.subscribedSessions.has(session.session_id)) {
        await timed('subscribe(session)', () => this.node.client.subscribe(session.session_id))
        this.subscribedSessions.add(session.session_id)
      }
      // Runs and a long-lived session's turns alike, and a question waiting for the owner.
      const activity = await readStore(this.node.client.store, (state) =>
        sessionActivity(state.events[session.session_id] ?? [])
      )
      bound[index] = { session, target, running: activity.running, activity }
    }
    await eachBounded(
      sessions,
      SESSION_READS,
      (session, index) =>
        readSession(session, index).catch((error: unknown) => {
          failed = true
          throw error
        }),
      () => failed
    )
    console.debug('[Abele] node path: catalogue ready', {
      ms: Math.round(performance.now() - started),
      projects: projects.length,
      sessions: sessions.length,
    })
    return { folders, targets, capabilities: this.node.capabilities(), sessions: bound }
  }
  async subscribe(notify: () => void): Promise<() => void> {
    const stop = this.node.client.onEvent((event) => {
      // A batch that only moves files changes no folder, copy or branch; the watch applies it.
      if (event.type === 'lsp.diagnostics' || event.type === 'lsp.status') return
      const data = record(event.data)
      if (event.type === 'repository.changed' && data.complete === true && data.git === null) return
      if (event.type === 'workspace.files_changed' && data.complete === true) return
      // A run moves no session to another place; anything else in the catalogue might.
      if (event.type === 'session.worktree.changed' || event.type === 'session.updated')
        this.forgetSessionTargets(
          typeof data.session_id === 'string'
            ? data.session_id
            : event.stream_id === 'catalog'
              ? undefined
              : event.stream_id
        )
      else if (
        event.type === 'stream.redacted' ||
        (event.stream_id === 'catalog' && !event.type.startsWith('run.'))
      )
        this.forgetSessionTargets()
      if (
        event.stream_id === 'catalog' ||
        event.type === 'stream.redacted' ||
        [
          'run.started',
          'run.completed',
          'run.failed',
          'run.interrupted',
          'session.worktree.changed',
        ].includes(event.type)
      )
        notify()
    })
    try {
      await this.node.client.subscribe('catalog')
    } catch (error) {
      stop()
      throw error
    }
    ++this.listeners
    let listening = true
    return () => {
      stop()
      if (!listening) return
      listening = false
      if (--this.listeners === 0) this.forgetSessionTargets()
    }
  }
}
