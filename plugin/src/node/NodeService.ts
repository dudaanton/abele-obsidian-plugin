import { deviceInstallation } from '@/services/deviceInstallation'
import { pruneNodePathCaches, trimLocalPreference } from '@/helpers/localStorageBudget'
import { uiField, uiMessage, uiErrorMessage } from '@/i18n/streamBErrors'
import { agentText } from '@/i18n/streamBText'
import { ref, watch, type Ref } from 'vue'
import { AgentsService } from '@/agents/AgentsService'
import { NodeClient, MemoryClientStore } from '@abele/node-client'
import { NodePairingConnector } from './NodePairingConnector'
import { RequestChannel } from '@abele/channel-client'
import { mobileBackground } from '@/ai/mobileBackground'
import { type PairingInvite, fingerprint, ChannelError } from '@abele/channel-protocol'
import { NodeDeviceKeyStore, claimedEnrollment } from './NodeDeviceKeyStore'
import { GlobalStore } from '@/stores/GlobalStore'
import { secrets } from '@/secrets/SecretStore'
import { NodeRegistry, channelUrl, isPairedNode, type RegisteredNode } from './NodeRegistry'
import { nodeRegistryStorage } from './nodeRegistryStorage'
import { NodeClientStore } from './NodeClientStore'
import { NodeDelegationController } from './NodeDelegationController'
import { NodeManagerController } from './NodeManagerController'
import { delegationSettled, type DelegationCard } from './delegation'
import { NodeObsidianTools } from './NodeObsidianTools'
import { nodeAdvertisesMethod } from './advertisedMethods'
import { ensureNodeAgents } from './nodeAgentTools'
import { nodeScopeEntries } from '@/ai/nodeScope'
import { requireDelegationScope, scopedPlainCommandRoot } from '@/ai/tools/node/delegationScope'
import { NodeRequestActivity, nodeRequestWaitMs } from './NodeRequestActivity'
import { nodeLogAvailable } from './nodeLogCapability'
import { pruneNodeDatabases } from './pruneNodeDatabases'
import { sameStoredValue } from './storeDraft'
import { installNodeOutbox, retryNodeOutbox } from './nodeOutbox'

RequestChannel.backgroundActive = () => mobileBackground.active
RequestChannel.debug = (...args) => console.debug(...args)

export type NodeConnectionState = 'connecting' | 'connected' | 'offline'
export class NodeConnection {
  readonly activity = new NodeRequestActivity()
  readonly version = ref('')
  private capabilities = ''
  /** What the node last said of itself: read on every connection and by the regular probe. */
  described: unknown
  private capabilityKey(description: unknown): string {
    return JSON.stringify((description as { capabilities?: unknown } | null)?.capabilities ?? {})
  }
  private recordVersion(description: unknown): void {
    this.described = description
    this.capabilities = this.capabilityKey(description)
    if (
      description &&
      typeof description === 'object' &&
      'node_version' in description &&
      typeof description.node_version === 'string'
    )
      this.version.value = description.node_version
  }
  obsidian?: NodeObsidianTools
  readonly state: Ref<NodeConnectionState> = ref('offline')
  readonly error = ref('')
  /** Successful peer probes also signal recovery when the socket stayed admitted. */
  readonly healthEpoch = ref(0)
  readonly manager: NodeManagerController
  readonly managerCards = ref<Record<string, Awaited<ReturnType<NodeManagerController['cards']>>>>(
    {}
  )
  readonly delegation: NodeDelegationController
  readonly delegationCards = ref<Record<string, DelegationCard[]>>({})
  private refreshingDelegations?: Promise<void>
  private delegationDirty = true
  private delegationActive = true
  private stopEvents?: () => unknown
  private disposed = false
  private generation = 0
  private timer?: number
  private connecting?: Promise<void>
  private authorizationRefresh?: Promise<void>
  private admissionTransport = 0
  private admissionHadTransport = false
  private transportClosing?: Promise<void>
  private transportGeneration = 0
  private startingAdmissionDescription = false
  private retryGeneration = 0
  private retryStarted = false
  private retryDelay = 2000
  private lastHealthCheck = 0
  constructor(
    readonly client: NodeClient,
    readonly store: NodeClientStore,
    private readonly tools?: { nodeId: string; label: string }
  ) {
    installNodeOutbox(client)
    this.manager = new NodeManagerController(client, store)
    this.manager.canApprove = async (parent, run) => {
      const { ChatService } = await import('@/ai/ChatService')
      const chat = ChatService.getInstance()
        .getAllSessions()
        .find((s) => s.delegationParentId === parent)
      const tool = run.method === 'git.v1.integrate' ? 'node_git_integrate' : 'node_command_run'
      if (!chat || !['ask', 'auto'].includes(chat.getToolMode(tool))) return false
      const target = await this.manager.targetFor(parent, run.session_id, run.run_id)
      const node = client.target.expected_node_id
      if (!node) return false
      const verify = (project?: string, workspace?: string, worktree?: string) => {
        const guard = () => {
          if (
            !ChatService.getInstance().getAllSessions().includes(chat) ||
            !['ask', 'auto'].includes(chat.getToolMode(tool))
          )
            throw new Error(agentText('node.manager.permissionChanged'))
          requireDelegationScope(chat, node, project, workspace, worktree)
        }
        try {
          guard()
          return guard
        } catch {
          return false as const
        }
      }
      const entries = nodeScopeEntries(chat).filter((e) => e.node_id === node)
      if (entries.some((e) => e.kind === 'node')) return verify()
      if (target?.project_id) {
        const root = await scopedPlainCommandRoot(client, chat, node, target.project_id)
        return verify(target.project_id, root)
      }
      const resolveWorktree = async (worktree: string) => {
        const projects = new Set(entries.flatMap((e) => (e.kind === 'node' ? [] : [e.project_id])))
        for (const project of projects) {
          let cursor: string | undefined
          do {
            const page = await client.repository.worktrees({
              project_id: project,
              cursor,
              limit: 256,
            })
            const row = page.entries.find((row) => row.worktree_id === worktree)
            if (row) return verify(project, row.workspace_id ?? undefined, worktree)
            if (!page.cursor || page.cursor === cursor) break
            cursor = page.cursor
          } while (cursor)
        }
        return false as const
      }
      const source = (
        run.approval?.input as { params?: { source_worktree_id?: string } } | undefined
      )?.params?.source_worktree_id
      const guards: (() => void)[] = []
      for (const worktree of [
        target?.worktree_id,
        ...(tool === 'node_git_integrate' ? [source] : []),
      ]) {
        if (!worktree) return false
        const guard = await resolveWorktree(worktree)
        if (!guard) return false
        guards.push(guard)
      }
      return () => guards.forEach((guard) => guard())
    }
    this.delegation = new NodeDelegationController(client, store)
    this.stopEvents = client.onEvent?.((event) => {
      const delegation = (event.data as { delegation_id?: string })?.delegation_id
      const changed = this.delegation.mailboxChanged(event.stream_id, delegation)
      if (changed || /^(delegation\.|command\.|integration\.)/.test(event.type))
        this.delegationDirty = true
    })
    this.delegation.ownerNodeId = tools?.nodeId
    this.delegation.ownerPermissionMode = (provider) => {
      if (!this.tools) return undefined
      const agent = ensureNodeAgents(this.tools.nodeId, this.tools.label, [provider])[0]
      return agent?.node?.permissionModeConfigured || agent?.permissionMode !== 'confirm-all'
        ? agent?.permissionMode
        : undefined
    }
    // The SDK supplies wire deadlines. This host deadline also bounds timer grace
    // while backgrounded, and publishes failure before callers render their error.
    const request = client.request?.bind(client)
    if (request)
      client.request = async (method, params) => {
        const settled = this.activity.start(method, params)
        const waitMs = nodeRequestWaitMs(method, params)
        const admissionDescription = this.startingAdmissionDescription && method === 'node.describe'
        const generation = this.transportGeneration
        const hostDeadline = new ChannelError('outcome_unknown')
        let timer: number | undefined
        const deadline = new Promise<never>((_, reject) => {
          timer = window.setTimeout(
            () => reject(hostDeadline),
            waitMs > 0
              ? waitMs + 10000
              : method === 'lsp.v1.install'
                ? 660000
                : /^(project|workspace|review|repository)\./.test(method)
                  ? 60000
                  : 10000
          )
        })
        // A safe read retry shares the original host deadline with its first wire attempt.
        const attempt = () => Promise.race([request(method, params), deadline])
        try {
          try {
            return await attempt()
          } catch (error) {
            const read =
              admissionDescription ||
              method === 'job.get' ||
              /^repository\.v1\.(resolve|compare|patch|content)$/.test(method)
            if (
              !read ||
              error === hostDeadline ||
              !(error instanceof ChannelError) ||
              error.code !== 'outcome_unknown' ||
              this.disposed ||
              generation !== this.transportGeneration ||
              !client.connected
            )
              throw error
            console.debug('[Abele node] repeating unconfirmed read', { method })
            return await attempt()
          }
        } catch (error) {
          if (
            error instanceof ChannelError &&
            ['outcome_unknown', 'disconnected'].includes(error.code)
          ) {
            const failure = new ChannelError(
              error.code,
              `${error.code}: No answer from the node; the request may have completed.`
            )
            // An operation deadline says nothing about the socket's health. The regular
            // node.describe probe owns reconnects; do not strand unrelated approval cards.
            if (
              !this.disposed &&
              generation === this.transportGeneration &&
              (error.code === 'disconnected' ||
                !this.client.connected ||
                method === 'node.describe')
            ) {
              ++this.transportGeneration
              this.state.value = 'offline'
              uiField(this.error, 'value', uiErrorMessage(failure))
              console.debug('[Abele node] request lost; reconnecting', { method })
              const closing = this.client.disconnect().catch(() => {})
              this.transportClosing = closing
              void closing.then(() => {
                if (this.transportClosing === closing) this.transportClosing = undefined
              })
            }
            throw failure
          }
          throw error
        } finally {
          settled()
          window.clearTimeout(timer)
        }
      }
  }

  private publishedDelegationNode?: string

  refreshDelegations(force = true): Promise<void> {
    if (this.refreshingDelegations) return this.refreshingDelegations
    if (!force && !this.delegationDirty && !this.delegationActive) return Promise.resolve()
    this.delegationDirty = false
    return (this.refreshingDelegations ??= (async () => {
      try {
        await this.delegation.restore(force)
        await this.manager.restore()
      } finally {
        const { snapshot, nodeId, parents, pendingManager } = await this.store.read((s) => ({
          snapshot: s,
          nodeId: s.node_id,
          parents: [...new Set(Object.values(s.managerOperations ?? {}).map((e) => e.parent))],
          pendingManager: Object.values(s.managerOperations ?? {}).some(
            (entry) =>
              !entry.notified ||
              !['exited', 'applied', 'failed', 'cancelled', 'denied', 'timed_out'].includes(
                entry.run?.state ?? ''
              )
          ),
        }))
        const managerCards = await this.manager.cardsForParents(parents, snapshot)
        const cards = await this.delegation.snapshot(snapshot)
        if (!this.disposed) {
          // An idle refresh must not invalidate every subscriber to the agents list
          // or rerender an open chat just because its projection objects are fresh.
          if (!sameStoredValue(this.managerCards.value, managerCards))
            this.managerCards.value = managerCards
          const changed = !sameStoredValue(this.delegationCards.value, cards)
          if (changed) this.delegationCards.value = cards
          if (nodeId && (changed || this.publishedDelegationNode !== nodeId)) {
            AgentsService.getInstance().setDelegations(nodeId, cards)
            this.publishedDelegationNode = nodeId
          }
          const { ChatService } = await import('@/ai/ChatService')
          await this.delegation.wakeDelivered(cards, (parent, id, notice) => {
            const session = ChatService.getInstance()
              .getAllSessions()
              .find((s) => s.delegationParentId === parent)
            if (!session) return false
            return session.wakeDelegationResult(id, notice)
          })
          await this.manager.wakeDelivered((parent, notice) => {
            const session = ChatService.getInstance()
              .getAllSessions()
              .find((s) => s.delegationParentId === parent)
            return session?.wakeDelegationResult('', notice) ?? false
          })
          this.delegationActive =
            pendingManager ||
            Object.values(cards)
              .flat()
              .some((card) => !delegationSettled(card.state)) ||
            Object.values(managerCards)
              .flat()
              .some(
                (card) =>
                  !['exited', 'applied', 'failed', 'cancelled', 'denied', 'timed_out'].includes(
                    card.run.state
                  )
              )
        }
      }
    })().finally(() => {
      this.refreshingDelegations = undefined
    }))
  }

  private describeForAdmission(): ReturnType<NodeClient['describe']> {
    this.startingAdmissionDescription = true
    try {
      return this.client.describe()
    } finally {
      this.startingAdmissionDescription = false
    }
  }

  /** What the node can do, read anew on every admitted transport. */
  private async admitCapabilities(current: () => boolean): Promise<boolean> {
    if (!current() || !this.client.connected) return false
    if (!this.client.describe) return true
    const description = await this.describeForAdmission()
    if (!current() || !this.client.connected) return false
    this.recordVersion(description)
    this.admitObsidianTools()
    await this.obsidian?.connectionChanged(description)
    return current() && this.client.connected
  }

  private admitObsidianTools(): void {
    if (
      !this.obsidian &&
      this.tools &&
      nodeAdvertisesMethod(this.client, 'obsidian.tools.v1.advertise')
    ) {
      this.obsidian = new NodeObsidianTools(
        this.client,
        this.store,
        this.tools.nodeId,
        this.tools.label
      )
      this.delegation.obsidianSnapshot = (parent, provider) =>
        this.obsidian.delegationSnapshot(parent, provider)
      this.delegation.configureChildTools = (session) => this.obsidian.adoptSession(session)
    }
  }

  private executionPolicyReady = false

  private async enableExecutionPolicy(current: () => boolean): Promise<void> {
    if (this.executionPolicyReady || !current() || !this.client.connected) return
    if (!this.client.describe) {
      this.executionPolicyReady = true
      return
    }
    const description = (await this.describeForAdmission()) as {
      capabilities?: { capabilities?: Record<string, { status?: string }> }
    }
    if (!current() || !this.client.connected) return
    if (description.capabilities?.capabilities?.command_context_v1?.status === 'supported')
      await this.client.request('command.context.v1.enable', {})
    if (!current() || !this.client.connected) return
    if (description.capabilities?.capabilities?.integration_context_v1?.status === 'supported')
      await this.client.request('integration.context.v1.enable', {})
    if (!current() || !this.client.connected) return
    if (description.capabilities?.capabilities?.['execution.policy.v1']?.status !== 'supported') {
      this.executionPolicyReady = true
      return
    }
    const result = await this.client.request('execution.policy.v1.enable', {})
    if (!current() || !this.client.connected) return
    if (!(result as { enabled?: boolean }).enabled) throw new Error('execution_policy_not_enabled')
    // Extended descriptions must be fetched after this connection opts in.
    await this.describeForAdmission()
    if (!current() || !this.client.connected) return
    this.executionPolicyReady = true
    console.debug('[Abele node] execution policy enabled')
  }

  connect(reason = 'explicit'): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('Node connection closed'))
    if (this.authorizationRefresh !== undefined)
      return Promise.reject(new Error('Node authorization is being refreshed'))
    if (this.connecting !== undefined) {
      if (
        this.admissionTransport === this.transportGeneration &&
        (!this.admissionHadTransport || this.client.connected)
      )
        return this.connecting
      return this.connecting.catch(() => {}).then(() => this.connect(reason))
    }
    if (this.transportClosing !== undefined)
      return this.transportClosing.then(() => this.connect(reason))
    if (
      this.client.connected &&
      this.executionPolicyReady &&
      this.state.value === 'connected' &&
      !this.error.value
    )
      return Promise.resolve()
    const alreadyConnected = this.client.connected
    if (!alreadyConnected) {
      console.debug('[Abele node] connect/reconnect', {
        reason,
        backgroundAudio: mobileBackground.active,
      })
      this.state.value = 'connecting'
      this.executionPolicyReady = false
      ++this.transportGeneration
    }
    const generation = this.generation
    const transport = this.transportGeneration
    this.admissionTransport = transport
    const current = () =>
      !this.disposed && generation === this.generation && transport === this.transportGeneration
    this.admissionHadTransport = alreadyConnected
    // Keep the shared attempt until its socket cleanup finishes. Authorization
    // replacement and disposal own their own cleanup and may outlive this attempt.
    const finish = async () => {
      if (this.disposed || generation !== this.generation) return
      const lost = !this.client.connected || !current()
      if (lost) {
        this.executionPolicyReady = false
        if (this.state.value === 'connecting' || this.state.value === 'connected')
          this.state.value = 'offline'
        if (current()) await this.client.disconnect().catch(() => {})
        else await this.transportClosing
        if (this.disposed || generation !== this.generation) return
      }
      this.connecting = undefined
      if (lost && (this.admissionHadTransport || !current()) && !this.retryStarted) this.start()
    }
    if (alreadyConnected) {
      this.connecting = this.enableExecutionPolicy(current)
        .then(async () => {
          if (!current()) return
          if (this.client.connected && !this.client.describe) this.admitObsidianTools()
          if (!(await this.admitCapabilities(current)) || !current() || !this.client.connected)
            return
          nodeLogAvailable(this)
          this.state.value = 'connected'
          uiField(this.error, 'value', uiErrorMessage(''))
          ++this.healthEpoch.value
        })
        .finally(finish)
      return this.connecting
    }
    this.connecting = this.client
      .connect(async () => {
        if (!current()) throw new ChannelError('disconnected')
        this.admissionHadTransport = this.client.connected
        await this.enableExecutionPolicy(current)
        if (!current() || !this.client.connected) throw new ChannelError('disconnected')
      })
      .then(async () => {
        if (this.disposed || generation !== this.generation) {
          console.debug('[Abele node] disconnect: stale admission')
          await this.client.disconnect()
          return
        }
        if (!current()) return
        await this.enableExecutionPolicy(current)
        // Re-negotiate capabilities on every admitted transport, before exposing it.
        if (!(await this.admitCapabilities(current)) || !current() || !this.client.connected) {
          console.debug('[Abele node] ignoring stale capability response')
          return
        }
        this.delegation.connectionChanged()
        this.delegationDirty = true
        this.manager.connectionChanged()
        uiField(this.error, 'value', uiErrorMessage(''))
        nodeLogAvailable(this)
        this.state.value = 'connected'
        console.debug('[Abele node] connected')
      })
      .catch(async (error: unknown) => {
        // NodeClient admits the transport before replaying cached stream cursors. A
        // revoked mailbox must not disable unrelated owner chats or strand the outbox.
        // This applies only AFTER authenticated admission; failed admission never sets
        // client.connected, and all requests still undergo node-side authorization.
        if (
          current() &&
          this.client.connected &&
          error instanceof ChannelError &&
          error.code === 'unauthorized'
        ) {
          this.delegation.connectionChanged()
          this.manager.connectionChanged()
          // NodeClient stops cursor replay on the first unauthorized stream. Probe
          // each saved cursor independently and discard only rejected subscriptions;
          // retained events stay durable. The next reconnect can then replay B.
          const streams = await this.store.transaction((s) => Object.keys(s.cursors))
          for (const stream of streams) {
            try {
              await this.client.subscribe(stream)
            } catch (failure) {
              if (!(failure instanceof ChannelError) || failure.code !== 'unauthorized')
                throw failure
              await this.store.transaction((s) => {
                delete s.cursors[stream]
              })
            }
          }
          await this.client.flush()
          // The rest of an ordinary admission, or vault tools stay off until the next one.
          if (!current()) return
          const admitted = await this.admitCapabilities(current).catch((failure: unknown) => {
            // One more refused stream must not take away the node that was just admitted.
            if (!(failure instanceof ChannelError) || failure.code !== 'unauthorized') throw failure
            console.debug('[Abele node] Obsidian tools were refused after recovery', failure)
            return current() && this.client.connected
          })
          if (!admitted || !current() || !this.client.connected) {
            console.debug('[Abele node] ignoring stale recovery')
            return
          }
          this.delegationDirty = true
          nodeLogAvailable(this)
          this.state.value = 'connected'
          uiField(this.error, 'value', uiMessage('streamBError.64d6fbbc80'))
          return
        }
        console.debug('[Abele node] connect failed', {
          reason: error instanceof ChannelError ? error.code : 'connection_failed',
        })
        if (current()) {
          this.state.value = 'offline'
          uiField(
            this.error,
            'value',
            error instanceof Error ? uiErrorMessage(error) : uiMessage('streamBError.596c52f1eb')
          )
        }
        throw error
      })
      .finally(finish)
    return this.connecting
  }

  /** Read grants bind to this owner-controller generation, never to a transport reconnect. */
  get authorizationGeneration(): number {
    return this.generation
  }

  /** Keep the client, subscriptions and store alive across same-principal re-pairing.
   * Settle the old admission before reusing NodeClient; a late channel is discarded.
   */
  refreshAuthorization(): Promise<void> {
    this.authorizationRefresh ??= this.replaceAuthorization().finally(() => {
      this.authorizationRefresh = undefined
    })
    return this.authorizationRefresh
  }

  private async replaceAuthorization(): Promise<void> {
    ++this.generation
    ++this.transportGeneration
    this.retryStarted = false
    ++this.retryGeneration
    window.clearTimeout(this.timer)
    this.state.value = 'offline'
    uiField(this.error, 'value', uiErrorMessage(''))
    const old = this.connecting
    await old?.catch(() => {})
    await this.transportClosing
    console.debug('[Abele node] disconnect: authorization refresh')
    try {
      await this.client.disconnect()
    } finally {
      this.connecting = undefined
    }
  }

  /** Authenticated transport still completing policy/cursor admission, not retry backoff. */
  get admissionInProgress(): boolean {
    return this.connecting !== undefined && this.client.connected
  }

  /** Wait only before dispatch: reconnect never replays an already-sent request. */
  waitUntilConnected(
    signal?: AbortSignal,
    timeoutMs = 30000,
    onlyCurrentAdmission = false
  ): Promise<boolean> {
    signal?.throwIfAborted()
    if (this.disposed) return Promise.resolve(false)
    if (this.client.connected && this.state.value === 'connected') return Promise.resolve(true)
    return new Promise<boolean>((resolve, reject) => {
      const finish = (ready: boolean) => {
        stop()
        window.clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        resolve(ready)
      }
      const abort = () => {
        stop()
        window.clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        reject(new DOMException('Aborted', 'AbortError'))
      }
      const stop = watch(
        this.state,
        (state) => {
          if (this.disposed) finish(false)
          else if (state === 'connected' && this.client.connected) finish(true)
        },
        { flush: 'sync' }
      )
      const timer = window.setTimeout(() => finish(false), timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      if (onlyCurrentAdmission) {
        // A failed attempt returns the draft immediately; do not inherit its backoff.
        void this.connecting?.then(
          () => finish(this.client.connected && this.state.value === 'connected'),
          () => finish(false)
        )
        if (this.connecting === undefined) finish(false)
        return
      }
      if (!this.retryStarted) this.start()
      // The plugin-owned retry loop owns the backoff; callers must not reset it.
    })
  }

  /** Plugin-owned retry/foreground lifetime, independent of which tab is visible. */
  start(): void {
    if (this.disposed || this.authorizationRefresh !== undefined) return
    this.retryStarted = true
    window.clearTimeout(this.timer)
    const retryGeneration = ++this.retryGeneration
    const generation = this.generation
    const tick = async () => {
      if (
        this.disposed ||
        retryGeneration !== this.retryGeneration ||
        generation !== this.generation
      )
        return
      let attemptTransport = this.transportGeneration
      try {
        if (this.connecting !== undefined || !this.client.connected || !this.executionPolicyReady) {
          if (this.connecting === undefined) {
            this.obsidian?.disconnected()
            this.state.value = 'connecting'
          }
          const attempt = this.connect('retry_tick')
          attemptTransport = this.transportGeneration
          await attempt
        } else if (Date.now() - this.lastHealthCheck >= 15000) {
          this.lastHealthCheck = Date.now()
          // A live socket alone does not prove the peer is answering requests.
          const transportGeneration = this.transportGeneration
          const current = () =>
            !this.disposed &&
            generation === this.generation &&
            retryGeneration === this.retryGeneration &&
            transportGeneration === this.transportGeneration
          await this.client
            .describe()
            .then(async (description) => {
              if (current() && this.client.connected) {
                const changed = this.capabilities !== this.capabilityKey(description)
                this.recordVersion(description)
                if (changed) {
                  this.executionPolicyReady = false
                  await this.enableExecutionPolicy(current)
                  if (!current() || !this.client.connected) return
                  this.admitObsidianTools()
                  await this.obsidian?.connectionChanged(description)
                }
                if (!current() || !this.client.connected) return
                this.state.value = 'connected'
                uiField(this.error, 'value', uiErrorMessage(''))
                ++this.healthEpoch.value
              }
            })
            .catch(() => {})
        }
        if (this.client.connected && this.state.value === 'connected') this.retryDelay = 2000
      } catch (error) {
        console.debug('[Abele node] retry pending', error)
        if (
          !this.disposed &&
          generation === this.generation &&
          retryGeneration === this.retryGeneration &&
          attemptTransport === this.transportGeneration &&
          this.connecting === undefined &&
          error instanceof ChannelError &&
          ['disconnected', 'outcome_unknown'].includes(error.code)
        )
          await this.client.disconnect().catch(() => {})
      } finally {
        if (
          !this.disposed &&
          generation === this.generation &&
          retryGeneration === this.retryGeneration
        ) {
          const connected = this.client.connected && this.state.value === 'connected'
          const delay = connected ? 2000 : this.retryDelay
          if (!connected) this.retryDelay = Math.min(this.retryDelay * 2, 30000)
          if (!connected) this.state.value = 'connecting'
          this.timer = window.setTimeout((): void => {
            void tick()
          }, delay)
          // A reply lost on a live socket leaves its entry queued; only this sends it again.
          void retryNodeOutbox(this.client)
          // Mailbox restoration must never own the transport retry lifetime.
          void this.refreshDelegations(false).catch(() => {})
          void this.obsidian
            ?.tick()
            .catch((error: unknown) =>
              console.debug('[Abele node] Obsidian tools synchronization pending', error)
            )
        }
      }
    }
    void tick()
  }

  destroy(): void {
    this.disposed = true
    this.stopEvents?.()
    this.activity.destroy()
    ++this.generation
    ++this.transportGeneration
    this.state.value = 'offline'
    window.clearTimeout(this.timer)
    console.debug('[Abele node] disconnect: connection destroyed')
    const opening = this.connecting
    const closeTransport = async () => {
      await this.client.disconnect().catch(() => {})
      if (opening !== undefined) {
        // The connector may have been opening a channel when the first close ran.
        await opening.catch(() => {})
        await this.client.disconnect()
      }
      await this.transportClosing
      await this.authorizationRefresh
      this.connecting = undefined
    }
    void Promise.allSettled([this.obsidian?.destroy(), closeTransport()]).finally(() =>
      this.store.close()
    )
  }
}

/** Obsidian adapter: local preferences + local keychain, not AbeleSettings/transfer. */
export class NodeService {
  /** Presentation may inspect an existing connection without initializing storage. */
  static peekConnection(id: string): NodeConnection | undefined {
    const service = this.instance
    return service?.nodes.value.some((node) => node.id === id)
      ? service.connections.get(id)
      : undefined
  }
  private static instance: NodeService | null = null
  readonly nodes: Ref<RegisteredNode[]>
  readonly registry: NodeRegistry
  readonly deviceKeys = new NodeDeviceKeyStore()
  readonly pairedConnector = new NodePairingConnector(this.deviceKeys)
  private readonly connections = new Map<string, NodeConnection>()
  private readonly installation: string
  private readonly openStores = new Set<string>()
  private clientStore(namespace: string): NodeClientStore {
    this.openStores.add(`abele-node-${namespace}`)
    return new NodeClientStore(namespace)
  }
  private readonly foreground = () => {
    if (document.visibilityState !== 'hidden')
      for (const connection of this.connections.values())
        void connection.connect('foreground').catch(() => {})
  }

  static getInstance(): NodeService {
    return (this.instance ??= new NodeService())
  }
  static destroyCurrent(): void {
    this.instance?.destroy()
  }
  /** File-view enhancements reuse an admitted host connection; they never enroll a node. */
  static connectionIfKnown(id: string): NodeConnection | undefined {
    return this.instance?.connections.get(id)
  }
  static hasPendingManagerApproval(parent: string): boolean {
    for (const connection of this.instance?.connections.values() ?? []) {
      if (
        connection.managerCards.value[parent]?.some(({ run }) => run.state === 'pending_approval')
      )
        return true
    }
    return false
  }
  /** Stop must not create new services/connections just to remove old waiters. */
  static stopDelegationWaiters(parent: string): Promise<void> {
    const connections = this.instance ? [...this.instance.connections.values()] : []
    return Promise.all(
      connections.flatMap((c) => [c.delegation.stopParent(parent), c.manager.stopParent(parent)])
    ).then((): void => {})
  }
  static resumeDelegationWaiters(parent: string): void {
    for (const connection of this.instance?.connections.values() ?? [])
      connection.delegation.resumeParent(parent)
  }
  private constructor() {
    const { app } = GlobalStore.getInstance()
    this.installation = deviceInstallation(app)
    this.registry = new NodeRegistry({
      ...nodeRegistryStorage(app),
      getSecret: (id) => secrets().getLocal(id),
      setSecret: (id, value) => secrets().setLocal(id, value),
      removeSecret: (id) => secrets().forgetLocal(id),
    })
    trimLocalPreference(app, 'abele.node.last-agent:')
    trimLocalPreference(app, 'abele-debug-launch-arguments:')
    this.nodes = ref(this.registry.list())
    pruneNodePathCaches(app, new Set(this.nodes.value.map((node) => node.id)))
    void pruneNodeDatabases(
      indexedDB,
      this.installation,
      () =>
        new Set([
          ...this.openStores,
          ...this.registry.list().map((node) => `abele-node-${this.installation}-${node.id}`),
        ])
    ).catch((error) => console.debug('[Abele node] Old cache cleanup pending', error))
    document.addEventListener('visibilitychange', this.foreground)
    window.addEventListener('focus', this.foreground)
  }

  async add(
    label: string,
    url: string,
    token: string,
    expectedNodeId?: string,
    current: () => boolean = () => true
  ): Promise<RegisteredNode> {
    const id = crypto.randomUUID()
    const store = this.clientStore(`${this.installation}-${id}`)
    const client = new NodeClient(
      {
        url: channelUrl(url),
        profile: 'local-token-v1',
        token,
        ...(expectedNodeId ? { expected_node_id: expectedNodeId } : {}),
      },
      store
    )
    try {
      console.debug('[Abele node] connect/reconnect', {
        reason: 'registration',
        backgroundAudio: mobileBackground.active,
      })
      await client.connect()
      const admittedNodeId = await store.transaction((state) => state.node_id)
      if (expectedNodeId && admittedNodeId !== expectedNodeId)
        throw new Error('node_identity_mismatch')
      if (!current()) throw new Error('local_discovery_cancelled')
      const node = { id, label, url, expectedNodeId: admittedNodeId }
      this.registry.add(node, token)
      this.nodes.value = this.registry.list()
      AgentsService.getInstance().setNodes(this.nodes.value)
      const connection = new NodeConnection(client, store, { nodeId: admittedNodeId, label })
      this.connections.set(id, connection)
      connection.start()
      return node
    } catch (error) {
      console.debug('[Abele node] disconnect: registration failed')
      await client.disconnect()
      store.close()
      throw error
    }
  }

  /** The foreground pairing model hands over only an authenticated candidate and its exact store. */
  async adoptPaired(
    label: string,
    client: NodeClient,
    store: NodeClientStore,
    current: () => boolean = () => true
  ): Promise<RegisteredNode> {
    const target = client.target
    if (!client.connected || target.profile !== 'paired-wss-v1' || client.store !== store)
      throw new Error('Authenticated paired admission is required before registration.')
    const nodeId = await store.transaction((state) => state.node_id)
    if (!current()) throw new Error('pairing_cancelled')
    if (nodeId !== target.expected_node_id) throw new Error('node_identity_mismatch')
    const device = await this.deviceKeys.load(nodeId)
    if (
      !device ||
      device.installation_id !== target.installation_id ||
      device.node_fingerprint !== target.node_fingerprint ||
      (device.transport_endpoint ?? device.endpoint) !== target.url ||
      (await fingerprint(device.public_key)) !== (await fingerprint(target.public_key))
    )
      throw new Error('enrollment_changed')
    await (await import('./NodePathObsidianActions')).revokeNodePathChatApprovals(nodeId)
    if (!current() || !client.connected) throw new Error('pairing_cancelled')
    const existing = this.registry
      .list()
      .find((node) => isPairedNode(node) && node.expectedNodeId === nodeId)
    const id = existing?.id ?? crypto.randomUUID()
    this.registry.addPaired({
      id,
      label,
      url: device.endpoint,
      ...(target.url !== device.endpoint ? { transportUrl: target.url } : {}),
      expectedNodeId: nodeId,
      profile: 'paired-wss-v1',
      installationId: target.installation_id,
      nodeFingerprint: target.node_fingerprint,
      publicKey: target.public_key,
    })
    const previous = this.connections.get(id)
    let connection: NodeConnection
    if (previous) {
      // Existing views, ports, subscriptions and chats retain this client/store identity.
      await previous.refreshAuthorization()
      Object.assign(previous.client.target, target)
      await client.disconnect()
      if (store !== previous.store) store.close()
      connection = previous
      await connection.connect()
    } else {
      connection = new NodeConnection(client, store, { nodeId: nodeId, label })
      this.connections.set(id, connection)
    }
    this.nodes.value = this.registry.list()
    AgentsService.getInstance().setNodes(this.nodes.value)
    connection.start()
    const enrollment = claimedEnrollment(device)
    if (enrollment) await this.deviceKeys.finishEnrollment(nodeId, enrollment).catch(() => {})
    return this.nodes.value.find((node) => node.id === id)
  }

  /** Invitation secrets stay in device-local IndexedDB for lost-response recovery. */
  async pair(label: string, invite: PairingInvite): Promise<RegisteredNode> {
    await this.deviceKeys.rememberInvitation(invite, label)
    const claim = await this.pairedConnector.claim(invite)
    const device = await this.deviceKeys.recordClaim(invite, claim)
    if (!device.installation_id) throw new Error('pairing_required')
    const existing = this.registry
      .list()
      .find((n) => isPairedNode(n) && n.expectedNodeId === invite.node_id)
    const id = existing?.id ?? crypto.randomUUID()
    await (await import('./NodePathObsidianActions')).revokeNodePathChatApprovals(invite.node_id)
    this.registry.addPaired({
      id,
      label,
      url: device.endpoint,
      ...(device.transport_endpoint && device.transport_endpoint !== device.endpoint
        ? { transportUrl: device.transport_endpoint }
        : {}),
      expectedNodeId: device.node_id,
      profile: 'paired-wss-v1',
      installationId: device.installation_id,
      nodeFingerprint: device.node_fingerprint,
      publicKey: device.public_key,
    })
    const connection = this.connections.get(id)
    if (connection) {
      await connection.refreshAuthorization()
      connection.start()
    }
    this.nodes.value = this.registry.list()
    AgentsService.getInstance().setNodes(this.nodes.value)
    return this.nodes.value.find((n) => n.id === id)
  }

  async deviceFingerprint(nodeId: string): Promise<string> {
    const device = await this.deviceKeys.load(nodeId)
    return device ? fingerprint(device.public_key) : ''
  }

  connection(id: string): NodeConnection {
    const existing = this.connections.get(id)
    if (existing) return existing
    const node = this.registry.list().find((node) => node.id === id)
    if (!node) throw new Error('Reconnect this node in Nodes settings')
    const paired = isPairedNode(node)
    const store = this.clientStore(
      paired ? `paired-${node.expectedNodeId}-${node.installationId}` : `${this.installation}-${id}`
    )
    const client = new NodeClient(
      paired
        ? {
            profile: 'paired-wss-v1',
            url: node.transportUrl ?? node.url,
            expected_node_id: node.expectedNodeId,
            installation_id: node.installationId,
            node_fingerprint: node.nodeFingerprint,
            public_key: node.publicKey,
          }
        : {
            url: channelUrl(node.url),
            profile: 'local-token-v1',
            token: this.registry.token(id),
            expected_node_id: node.expectedNodeId,
          },
      store,
      paired
        ? {
            connect: async () => {
              // Pins change only through explicit transactional owner verification.
              // Keep the NodeClient/store/subscriptions stable, but authenticate with
              // the currently committed pin after a same-principal re-pair.
              const target = await this.pairedConnector.target(node.expectedNodeId)
              if (
                target.profile !== 'paired-wss-v1' ||
                target.installation_id !== node.installationId
              )
                throw new Error('installation_identity_mismatch')
              return this.pairedConnector.connect(target)
            },
          }
        : undefined
    )
    const connection = new NodeConnection(client, store, {
      nodeId: node.expectedNodeId,
      label: node.label,
    })
    this.connections.set(id, connection)
    connection.start()
    return connection
  }

  /** A short-lived connection whose sensitive drafts, requests and receipts stay in memory. */
  transientClient(id: string): NodeClient {
    const target = this.connection(id).client.target
    return new NodeClient(
      { ...target },
      new MemoryClientStore(),
      target.profile === 'paired-wss-v1'
        ? {
            connect: async () => {
              const current = await this.pairedConnector.target(target.expected_node_id)
              if (
                current.profile !== 'paired-wss-v1' ||
                current.installation_id !== target.installation_id
              )
                throw new Error('installation_identity_mismatch')
              return this.pairedConnector.connect(current)
            },
          }
        : undefined
    )
  }

  /** Cached child sessions only; navigation never opens a connection to discover them. */
  chatChildren(parentId: string): Array<{ registrationId: string; sessionId: string }> {
    return [...this.connections].flatMap(([registrationId, connection]) =>
      (connection.delegationCards.value[parentId] ?? []).flatMap((card) =>
        card.sessionId ? [{ registrationId, sessionId: card.sessionId }] : []
      )
    )
  }

  /** Restore durable mailboxes even when no node or parent chat tab is open. */
  resumeDelegations(): void {
    for (const node of this.nodes.value) {
      try {
        this.connection(node.id)
      } catch {
        /* Registration remains visible for owner repair. */
      }
    }
  }

  remove(id: string): void {
    const node = this.registry.list().find((node) => node.id === id)
    if (node)
      void import('./NodePathObsidianActions')
        .then((module) => module.revokeNodePathChatApprovals(node.expectedNodeId))
        .catch(() => {})
    this.connections.get(id)?.destroy()
    this.connections.delete(id)
    this.registry.remove(id)
    this.nodes.value = this.registry.list()
    pruneNodePathCaches(
      GlobalStore.getInstance().app,
      new Set(this.nodes.value.map((node) => node.id))
    )
    AgentsService.getInstance().setNodes(this.nodes.value)
  }

  destroy(): void {
    document.removeEventListener('visibilitychange', this.foreground)
    window.removeEventListener('focus', this.foreground)
    for (const connection of this.connections.values()) connection.destroy()
    this.connections.clear()
    this.deviceKeys.close()
    NodeService.instance = null
  }
}
