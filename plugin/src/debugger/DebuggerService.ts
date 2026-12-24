import { responseSchema } from '@abele/channel-protocol'
import { t } from '@/i18n'
import { computed, shallowRef } from 'vue'
import type { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { debugIdentity, debugOwnerParams, folderKey, isFolderOwner, type DebugOwner } from './owner'
import { DebuggerSnapshotSchema, type DebuggerSnapshot } from '@abele/node-protocol'
import { z } from 'zod'
import { DebuggerBinding } from './DebuggerBinding'
import { nodeDebuggerSupported } from '@/node/providers'
import type { PathTarget } from '@/node/NodePathModel'
import { PendingPoints, type PendingPoint } from './PendingPoints'
import { SourceAdmissions } from './SourceAdmissions'
import { DebugSources, sourceKey, type DebugSourceReveal } from './DebugSources'
export { DebuggerBinding } from './DebuggerBinding'
export type { DebugSourceReveal } from './DebugSources'
export { sourceRefusal, type SourceAdmission } from './SourceAdmissions'

export class DebuggerService {
  static readonly instance = new DebuggerService()
  readonly sourceRevision = shallowRef(0)
  private stopped = false
  private initialSelection: unknown
  preferSelection(selection: unknown) {
    this.initialSelection = selection
    return () => {
      if (this.initialSelection === selection) this.initialSelection = undefined
    }
  }
  private selectionTarget(selection: unknown) {
    if (!selection || typeof selection !== 'object') return undefined
    const target = (selection as { target?: Partial<PathTarget> }).target
    return target && typeof target === 'object'
      ? JSON.stringify([target.registrationId, target.nodeId, target.kind, target.id])
      : undefined
  }
  private readonly folders = new Map<DebuggerBinding, { sessionId: string; target: PathTarget }>()
  private readonly selectedFolders = new Map<string, DebuggerBinding>()
  private readonly pending: PendingPoints = new PendingPoints(this)
  get pendingRevision() {
    return this.pending.pendingRevision
  }
  private readonly admissions: SourceAdmissions = new SourceAdmissions(this, this.pending)
  pendingBreakpoints(target: PathTarget, path: string) {
    return this.pending.pendingBreakpoints(target, path)
  }
  pendingPoint(target: PathTarget, path: string, line: number) {
    return this.pending.pendingPoint(target, path, line)
  }
  editPendingPoint(target: PathTarget, path: string, line: number, edit: Partial<PendingPoint>) {
    this.pending.editPendingPoint(target, path, line, edit)
  }
  togglePendingBreakpoint(target: PathTarget, path: string, line: number) {
    this.pending.togglePendingBreakpoint(target, path, line)
  }
  observeFolder(binding: DebuggerBinding, sessionId: string) {
    const folder = this.folders.get(binding)
    if (folder) {
      folder.sessionId = sessionId
      ++this.sourceRevision.value
      this.pending.admitPendingFiles(folder.target)
    }
  }
  trackFolder(owner: DebugOwner, sessionId: string, target: PathTarget) {
    this.folders.set(this.binding(owner, sessionId), { sessionId, target: { ...target } })
    ++this.sourceRevision.value
    this.pending.admitPendingFiles(target)
  }
  takenFiles(binding: DebuggerBinding) {
    return this.files.takenFiles(binding)
  }
  /** Reactive lookup also observes session changes, so a file already open gains its margin. */
  folderBinding(target: PathTarget | null | undefined) {
    void this.sourceRevision.value
    if (!target) return undefined
    const selected = this.selectedFolders.get(folderKey(target)) ?? this.active.value
    const entries = [...this.folders].sort(
      ([a], [b]) => Number(b === selected) - Number(a === selected)
    )
    for (const [binding, folder] of entries) {
      void binding.revision.value
      if (
        folder.target.registrationId === target.registrationId &&
        folder.target.nodeId === target.nodeId &&
        folder.target.kind === target.kind &&
        folder.target.id === target.id &&
        (!folder.sessionId || folder.sessionId === binding.sessionId) &&
        binding.controller.current &&
        !['exited', 'disconnected'].includes(binding.controller.session.status)
      )
        return binding
    }
    return undefined
  }
  /** Package boundaries distinguish services; shared sources require an explicit process. */
  attachedBindings(target: PathTarget) {
    return [...this.folders]
      .filter(
        ([binding, folder]) =>
          folderKey(folder.target) === folderKey(target) &&
          binding.controller.current &&
          !binding.controller.session.unavailable &&
          binding.controller.snapshot?.lifecycle === 'active'
      )
      .map(([binding]) => binding)
  }
  fileBinding(
    target: PathTarget,
    path: string,
    selector: { session?: string; process?: number } = {}
  ) {
    const known = [...this.folders]
      .filter(
        ([binding, folder]) =>
          folderKey(folder.target) === folderKey(target) && !!binding.controller.snapshot
      )
      .map(([binding]) => binding)
    const live = (binding: DebuggerBinding) =>
      binding.controller.current &&
      !binding.controller.session.unavailable &&
      binding.controller.snapshot?.lifecycle === 'active'
    if (selector.session || selector.process !== undefined) {
      let selected = known.filter((binding) => {
        const snapshot = binding.controller.snapshot
        const pid =
          snapshot.target.process_evidence?.pid ??
          Number(/ · pid (\d+)$/.exec(snapshot.target.launch_configuration_id)?.[1])
        return (
          (!selector.session || binding.sessionId === selector.session) &&
          (selector.process === undefined || pid === selector.process)
        )
      })
      if (selected.some(live)) selected = selected.filter(live)
      if (selected.length !== 1)
        throw new Error('No unique debug process matches the requested session/process')
      return selected[0]
    }
    const candidates = known.filter(live)
    // Launching a peer admits other open files for navigation too. Its admitted copy of
    // another process's entry does not make it that entry's owner.
    const entries = candidates.filter((binding) => {
      const entry = this.entryOf(binding)
      return entry === path || (!!path && entry.endsWith('/' + path))
    })
    if (entries.length === 1) return entries[0]
    if (entries.length > 1)
      throw new Error(
        `Ambiguous source ${path}; specify process: ${entries.map((binding) => this.sessionName(binding.controller.snapshot)).join(', ')}`
      )
    const packageOf = (file: string) =>
      /(?:^|\/)((?:packages|apps|services)\/[^/]+)\//.exec(file)?.[1]
    const filePackage = packageOf(path)
    const mapped = candidates.filter((binding) => !!this.sourceFor(binding, path))
    if (mapped.length === 1) return mapped[0]
    if (mapped.length > 1)
      throw new Error(
        `Ambiguous source ${path}; specify process: ${mapped.map((b) => this.sessionName(b.controller.snapshot)).join(', ')}`
      )
    const matches = candidates.filter((binding) => {
      const entryPackage = packageOf(this.entryOf(binding))
      if (filePackage && entryPackage === filePackage) return true
      return !filePackage && !entryPackage && candidates.length === 1
    })
    if (matches.length > 1)
      throw new Error(
        `Ambiguous source ${path}; specify process: ${matches.map((b) => this.sessionName(b.controller.snapshot)).join(', ')}`
      )
    return matches[0]
  }
  private entryOf(binding: DebuggerBinding) {
    if (binding.entryPath) return binding.entryPath
    const launch =
      binding.controller.snapshot?.target.launch_configuration_id.split(' · pid ')[0] ?? ''
    if (launch.includes('/')) return launch
    return this.takenFiles(binding).find((path) => path.endsWith('/' + launch)) ?? launch
  }
  admitSessionFile(binding: DebuggerBinding, path: string) {
    return this.admissions.admitSessionFile(binding, path)
  }
  admitFile(target: PathTarget, path: string, recheck?: boolean, session?: DebuggerBinding) {
    return this.admissions.admitFile(target, path, recheck, session)
  }
  readonly active = shallowRef<DebuggerBinding | null>(null)
  projectBindings(registrationId: string, projectId: string) {
    void this.sourceRevision.value
    return [...this.bindings.values()].filter((binding) => {
      void binding.revision.value
      return (
        binding.registrationId === registrationId &&
        binding.controller.snapshot?.target.project_id === projectId
      )
    })
  }
  private readonly bindings = new Map<string, DebuggerBinding>()
  private readonly owners = new WeakMap<DebuggerBinding, DebugOwner>()
  private readonly chatOwners = new WeakMap<DebuggerBinding, Set<string>>()
  private rememberChat(binding: DebuggerBinding, presenter: DebugOwner) {
    if (isFolderOwner(presenter)) return
    const chats = this.chatOwners.get(binding) ?? new Set<string>()
    chats.add(debugIdentity(presenter).key)
    this.chatOwners.set(binding, chats)
  }
  private readonly preferredSessions = new Set<string>()
  owner(binding: DebuggerBinding) {
    return this.owners.get(binding)
  }
  folder(binding: DebuggerBinding) {
    return this.folders.get(binding)?.target
  }
  forAttachment(owner: DebugOwner, key: string) {
    const identity = debugIdentity(owner)
    return [...this.bindings.values()].reverse().find((binding) => {
      if (binding.registrationId !== identity.registrationId || binding.attachmentKey !== key)
        return false
      const folder = this.folder(binding)
      return isFolderOwner(owner)
        ? folder?.kind === owner.target.kind && folder.id === owner.target.id
        : this.chatOwners.get(binding)?.has(identity.key) || binding.conversationId === identity.key
    })
  }
  selectionState() {
    if (this.stopped) return undefined
    const binding = this.active.value
    const target = binding && this.folder(binding)
    const sessionId = binding?.sessionId ?? (binding && this.folders.get(binding)?.sessionId)
    if (!binding || !sessionId || !target) return {}
    const peers = [...new Set([binding, ...this.peers(binding)])]
    return {
      sessionId,
      sessions: [
        ...new Set([
          sessionId,
          ...this.peers(binding).flatMap((peer) => (peer.sessionId ? [peer.sessionId] : [])),
        ]),
      ].slice(0, 256),
      target,
      entries: peers.flatMap((peer) =>
        peer.entryPath && peer.sessionId
          ? [{ sessionId: peer.sessionId, path: peer.entryPath }]
          : []
      ),
      attachments: peers
        .flatMap((peer) =>
          peer.attachmentKey && peer.sessionId
            ? [{ sessionId: peer.sessionId, key: peer.attachmentKey }]
            : []
        )
        .slice(0, 256),
      watches: peers
        .flatMap((peer) =>
          peer.sessionId
            ? peer.controller.session.watches.slice(0, 128).map(({ expression }) => ({
                sessionId: peer.sessionId,
                expression,
              }))
            : []
        )
        .slice(0, 256),
      forgottenBreakpoints: peers
        .flatMap((peer) =>
          peer.sessionId
            ? [...peer.forgottenBreakpoints].map((id) => ({ sessionId: peer.sessionId, id }))
            : []
        )
        .slice(0, 256),
      sources: peers
        .flatMap((peer) => {
          const id = peer === binding ? sessionId : peer.sessionId
          const incarnation = peer.controller.snapshot?.incarnation
          const known = new Map(
            [...(this.files.of(peer) ?? [])].filter(
              ([, source]) => source.debugSessionId === id && source.incarnation === incarnation
            )
          )
          if (id && incarnation)
            for (const point of peer.controller.knownBreakpoints()) {
              if (
                known.has(point.sourceId) ||
                point.file === point.sourceId ||
                /^(?:\/|[a-z]+:)|(?:^|\/)\.\.(?:\/|$)/i.test(point.file)
              )
                continue
              known.set(point.sourceId, {
                path: point.file,
                debugSessionId: id,
                incarnation,
              })
            }
          return [...known]
        })
        .slice(0, 256)
        .map(([sourceId, source]) => ({
          sourceId,
          sessionId: source.debugSessionId,
          path: source.path,
          incarnation: source.incarnation,
        })),
    }
  }
  async restoreSelection(raw: unknown, ownerOf: (target: PathTarget) => DebugOwner) {
    const target = this.selectionTarget(raw)
    if (
      this.initialSelection !== undefined &&
      raw &&
      typeof raw === 'object' &&
      'sessionId' in raw &&
      (this.initialSelection === null ||
        (target !== undefined && target === this.selectionTarget(this.initialSelection)))
    )
      raw = this.initialSelection
    const parsed = z
      .object({
        sessionId: z.string().min(1).max(128),
        sessions: z.array(z.string().min(1).max(128)).max(256).default([]),
        entries: z
          .array(z.object({ sessionId: z.string(), path: z.string().max(4096) }))
          .max(256)
          .default([]),
        attachments: z
          .array(
            z.object({ sessionId: z.string().min(1).max(128), key: z.string().min(1).max(128) })
          )
          .max(256)
          .default([]),
        target: z.unknown(),
        watches: z
          .array(
            z.object({
              sessionId: z.string().min(1).max(128),
              expression: z.string().min(1).max(16384),
            })
          )
          .max(256)
          .default([]),
        forgottenBreakpoints: z
          .array(
            z.object({
              sessionId: z.string().min(1).max(128),
              id: z.string().min(1).max(128),
            })
          )
          .max(256)
          .default([]),
        sources: z
          .array(
            z.object({
              sourceId: z.string().max(128),
              sessionId: z.string().min(1).max(128).optional(),
              path: z.string().max(4096),
              incarnation: z.string().max(128),
            })
          )
          .max(256)
          .default([]),
      })
      .safeParse(raw)
    if (!parsed.success) return
    const { NodePathTabSchema } = await import('@/node/nodePathNavigation')
    const tab = NodePathTabSchema.safeParse({ kind: 'history', target: parsed.data.target })
    if (!tab.success) return
    const owner = ownerOf(tab.data.target)
    for (const id of parsed.data.sessions) this.preferredSessions.add(id)
    const binding = this.binding(owner, parsed.data.sessionId)
    for (const saved of parsed.data.watches) {
      const watches = this.binding(owner, saved.sessionId).controller.session.watches
      if (!watches.some((watch) => watch.expression === saved.expression))
        watches.push({ expression: saved.expression, stale: true })
    }
    for (const forgotten of parsed.data.forgottenBreakpoints)
      this.binding(owner, forgotten.sessionId).forgottenBreakpoints.add(forgotten.id)
    for (const attachment of parsed.data.attachments)
      this.binding(owner, attachment.sessionId).attachmentKey = attachment.key
    for (const entry of parsed.data.entries)
      this.binding(owner, entry.sessionId).entryPath = entry.path
    for (const source of parsed.data.sources) {
      const sourceSessionId = source.sessionId ?? parsed.data.sessionId
      const sourceBinding = this.binding(owner, sourceSessionId)
      this.registerSource(
        sourceBinding.registrationId,
        sourceBinding.conversationId,
        source.sourceId,
        source.path,
        sourceSessionId,
        source.incarnation,
        tab.data.target
      )
    }
    this.select(binding)
    try {
      await owner.connection.connect()
    } catch (error) {
      binding.fail(error)
      throw error
    }
    await binding.open(parsed.data.sessionId)
    for (const id of new Set(parsed.data.sessions)) {
      if (id !== parsed.data.sessionId) await this.binding(owner, id).open(id)
    }
    ++binding.revision.value
    await this.discover(owner)
  }
  peers(binding: DebuggerBinding) {
    void this.sourceRevision.value
    const target = this.folder(binding)
    if (!target) return [binding]
    const candidates = [...this.bindings.values()].filter((candidate) => {
      const folder = this.folder(candidate)
      return (
        folder?.registrationId === target.registrationId &&
        folder.kind === target.kind &&
        folder.id === target.id &&
        !!candidate.sessionId
      )
    })
    const visible = new Set(
      this.uniqueSessions(
        candidates.flatMap((candidate) =>
          candidate.controller.snapshot ? [candidate.controller.snapshot] : []
        )
      ).map((snapshot) => snapshot.debug_session_id)
    )
    return candidates.filter(
      (candidate) => !!candidate.sessionId && visible.has(candidate.sessionId)
    )
  }
  private processKey(snapshot: DebuggerSnapshot) {
    const target = snapshot.target,
      evidence = target.process_evidence
    const nativePid = / · pid ([1-9]\d*)$/.exec(target.launch_configuration_id)?.[1]
    const pid = evidence?.pid ?? (nativePid ? Number(nativePid) : undefined)
    return (evidence || target.process_ownership === 'external') && pid
      ? JSON.stringify([
          target.node_id,
          target.project_id,
          target.workspace_id,
          target.worktree_id,
          pid,
        ])
      : snapshot.debug_session_id
  }
  private uniqueSessions(sessions: DebuggerSnapshot[]) {
    const known = new Set([...this.bindings.values()].map((binding) => binding.sessionId))
    const score = (snapshot: DebuggerSnapshot) =>
      (['active', 'starting'].includes(snapshot.lifecycle) ? 1000000 : 0) +
      (snapshot.debug_session_id === this.active.value?.sessionId ? 100000 : 0) +
      (this.preferredSessions.has(snapshot.debug_session_id) ? 20000 : 0) +
      (known.has(snapshot.debug_session_id) ? 10000 : 0) +
      (snapshot.lifecycle === 'active' ? 1000 : 0) +
      (snapshot.selected_thread_id !== null ? 100 : 0) +
      snapshot.breakpoints.length
    const unique = new Map<string, DebuggerSnapshot>()
    for (const snapshot of sessions) {
      // Older native adapters expose both their wrapper and driver session. Prefer process
      // evidence; their PID-bearing launch identity is the compatibility fallback.
      const key = this.processKey(snapshot)
      const previous = unique.get(key)
      if (!previous || score(snapshot) > score(previous)) unique.set(key, snapshot)
    }
    return [...unique.values()]
  }
  async discover(owner: DebugOwner) {
    if (!isFolderOwner(owner)) return
    const selected = this.active.value
    const sessions = await this.sessions(owner)
    const known = [...this.bindings.values()].flatMap((binding) => {
      const folder = this.folder(binding),
        snapshot = binding.controller.snapshot
      return folder?.registrationId === owner.target.registrationId &&
        folder.kind === owner.target.kind &&
        folder.id === owner.target.id &&
        snapshot
        ? [snapshot]
        : []
    })
    const visible = this.uniqueSessions([...known, ...sessions])
    for (const s of visible) {
      const binding = this.binding(owner, s.debug_session_id)
      if (!binding.sessionId) await binding.open(s.debug_session_id)
    }
    const folder = selected && this.folder(selected)
    if (
      this.active.value === selected &&
      selected?.controller.snapshot &&
      folder &&
      folderKey(folder) === folderKey(owner.target)
    ) {
      const key = this.processKey(selected.controller.snapshot)
      const replacement = visible.find((snapshot) => this.processKey(snapshot) === key)
      if (replacement && replacement.debug_session_id !== selected.sessionId)
        this.select(this.binding(owner, replacement.debug_session_id))
    }
    ++this.sourceRevision.value
  }
  private readonly files: DebugSources = new DebugSources(this)
  get sources() {
    return this.files.sources
  }
  sessionName(snapshot: DebuggerSnapshot, fallback = '') {
    const launch = snapshot.target?.launch_configuration_id ?? fallback
    const program = launch.split(' · pid ')[0]
    const suffix = launch.slice(program.length)
    const entry = program.split('/').pop()
    if (!entry) return launch
    const source = [...this.sources.values()]
      .flatMap((sources) => [...sources.values()])
      .find(
        (source) =>
          source.debugSessionId === snapshot.debug_session_id && source.path.endsWith(`/${entry}`)
      )
    const binding = [...this.bindings.values()].find(
      (b) => b.sessionId === snapshot.debug_session_id
    )
    const path = binding?.entryPath ?? source?.path ?? program
    const pkg = /(?:^|\/)(?:packages|apps|services)\/([^/]+)\//.exec(path)?.[1]
    const parts = path.split('/')
    const folder =
      pkg ??
      (parts.length > 2 && parts[parts.length - 2] === 'src' ? parts[parts.length - 3] : undefined)
    return `${folder ? folder + '/' : ''}${entry}${suffix}`
  }
  binding(presenter: DebugOwner, sessionId?: string) {
    this.stopped = false
    const identity = debugIdentity(presenter, sessionId)
    if (sessionId) {
      const existing = [...this.bindings.values()].find(
        (binding) =>
          binding.registrationId === identity.registrationId &&
          (binding.observationId === sessionId ||
            (!binding.observationId && this.folders.get(binding)?.sessionId === sessionId))
      )
      if (existing) {
        this.owners.set(existing, presenter)
        if (isFolderOwner(presenter))
          this.folders.set(existing, { sessionId, target: { ...presenter.target } })
        else this.rememberChat(existing, presenter)
        return existing
      }
    }
    if (!isFolderOwner(presenter) && !sessionId) {
      const candidates = [...this.bindings.values()].reverse()
      const selected = this.active.value
      if (selected) candidates.unshift(selected)
      const existing = candidates.find(
        (binding) =>
          binding.registrationId === identity.registrationId &&
          this.chatOwners.get(binding)?.has(identity.key)
      )
      if (existing) return existing
    }
    if (isFolderOwner(presenter)) {
      if (!sessionId) {
        const selected = this.active.value
        if (
          selected &&
          this.folders.get(selected)?.target.id === presenter.target.id &&
          selected.registrationId === identity.registrationId
        )
          return selected
      }
    }
    const key = sourceKey(identity.registrationId, identity.key)
    let binding = this.bindings.get(key)
    if (!binding) {
      binding = new DebuggerBinding(presenter.connection, identity.key, identity.registrationId)
      this.bindings.set(key, binding)
      ++this.sourceRevision.value
    }
    this.owners.set(binding, presenter)
    this.rememberChat(binding, presenter)
    if (isFolderOwner(presenter)) {
      const tracked = this.folders.get(binding)
      if (!tracked)
        this.folders.set(binding, { sessionId: sessionId ?? '', target: { ...presenter.target } })
    }
    return binding
  }
  forSource(registrationId: string, conversationId: string) {
    return this.bindings.get(sourceKey(registrationId, conversationId))
  }
  async sessions(presenter: DebugOwner) {
    await presenter.connection.connect()
    if (!nodeDebuggerSupported(await presenter.connection.client.describe()))
      throw new Error('This node does not advertise debugger support')
    const result = await presenter.connection.client.request('debugger.v1.sessions', {
      ...debugOwnerParams(presenter),
    })
    const sessions = z
      .array(z.unknown().transform((raw) => responseSchema(DebuggerSnapshotSchema).parse(raw)))
      .parse(result)
    return this.uniqueSessions(sessions)
  }
  select(binding: DebuggerBinding) {
    this.active.value = binding
    const target = this.folder(binding)
    if (target) this.selectedFolders.set(folderKey(target), binding)
    ++this.sourceRevision.value
  }
  focusPause(binding: DebuggerBinding) {
    if (binding.restoringPoints) return
    const active = this.active.value
    const folder = this.folder(binding)
    const selected = active && this.folder(active)
    if (folder && selected && folderKey(folder) === folderKey(selected)) this.select(binding)
  }
  selectFolder(target: PathTarget) {
    const current = this.active.value
    const folder = current && this.folder(current)
    // Rehydrating the file drawer can select this folder before the retained debugger's
    // first status reply. Keep that pending selection instead of clearing it as absent.
    if (folder && folderKey(folder) === folderKey(target)) return
    this.active.value = this.folderBinding(target) ?? null
    ++this.sourceRevision.value
  }
  /** A run belongs to one session on one node, even when another debugger is active. */
  forRun(registrationId: string, projectId: string, sessionId: string) {
    return [...this.bindings.values()].find(
      (b) =>
        b.registrationId === registrationId &&
        b.sessionId === sessionId &&
        b.controller.snapshot?.target.project_id === projectId
    )
  }
  registerRevealer(reveal: (request: DebugSourceReveal) => boolean) {
    return this.files.registerRevealer(reveal)
  }
  registerSource(...source: Parameters<DebugSources['registerSource']>) {
    return this.files.registerSource(...source)
  }
  debugFor(target: PathTarget | null | undefined, path: string, sessionBinding?: DebuggerBinding) {
    return this.files.debugFor(target, path, sessionBinding)
  }
  syncSources(binding: DebuggerBinding) {
    this.files.syncSources(binding)
  }
  sourceFor(binding: DebuggerBinding, file: string) {
    return this.files.sourceFor(binding, file)
  }
  reveal(binding: DebuggerBinding, file: string, line: number, keepControls = false) {
    this.files.reveal(binding, file, line, keepControls)
  }
  cards(presenter: NodeChatPresenter) {
    const binding = this.binding(presenter)
    return computed(() => {
      void binding.revision.value
      return binding.controller.actions.map((action) => ({ ...action }))
    })
  }
  destroy() {
    this.stopped = true
    this.initialSelection = undefined
    for (const binding of this.bindings.values()) binding.destroy()
    this.bindings.clear()
    this.files.clear()
    this.preferredSessions.clear()
    this.folders.clear()
    this.selectedFolders.clear()
    this.admissions.clear()
    this.pending.clear()
    this.active.value = null
  }
}

DebuggerBinding.service = DebuggerService.instance
