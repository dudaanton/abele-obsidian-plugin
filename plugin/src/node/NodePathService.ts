import { ChannelError } from '@abele/channel-protocol'
import { pruneNodePathCaches } from '@/helpers/localStorageBudget'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { watch, type WatchStopHandle } from 'vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { NodeService } from './NodeService'
import { NodePathModel } from './NodePathModel'
import { githubForge } from './nodePathForge'
import { NodePathClientPort } from './NodePathClientPort'
import { NodePathSnapshotSchema } from './nodePathSnapshot'

/** Device-local lifetime: tabs and the drawer share metadata, never each other's selection. */
export class NodePathService {
  private static instance?: NodePathService
  static getInstance(): NodePathService {
    return (this.instance ??= new NodePathService())
  }
  static destroyCurrent(): void {
    this.instance?.destroy()
    this.instance = undefined
  }
  private models = new Map<string, NodePathModel>()
  private stops = new Map<string, WatchStopHandle>()
  private loads = new Map<string, { done: Promise<void>; retire: () => void }>()
  private cacheStops = new Map<string, WatchStopHandle>()
  private debugStops = new Map<string, WatchStopHandle>()
  private readonly seen = new Map<string, string>()
  private registrations?: NodeService['nodes']
  private stopNodes?: WatchStopHandle
  private constructor() {
    const app = GlobalStore.getInstance().app
    const saved: unknown = app.loadLocalStorage('abele-node-path-seen')
    if (saved && typeof saved === 'object' && !Array.isArray(saved))
      for (const [key, id] of Object.entries(saved))
        if (typeof id === 'string') this.seen.set(key, id)
    this.watchRegistrations(NodeService.getInstance().nodes)
  }
  private watchRegistrations(registrations: NodeService['nodes']): void {
    if (this.registrations === registrations) return
    this.stopNodes?.()
    this.registrations = registrations
    const app = GlobalStore.getInstance().app
    this.stopNodes = watch(
      registrations,
      (nodes) => {
        pruneNodePathCaches(app, new Set(nodes.map((node) => node.id)))
        for (const id of this.models.keys())
          if (!nodes.some((n) => n.id === id)) {
            this.release(id)
            app.saveLocalStorage(`abele-node-path-cache:${id}`, null)
          }
      },
      { immediate: true }
    )
  }
  private release(id: string): void {
    this.models.get(id)?.destroy()
    this.models.delete(id)
    this.stops.get(id)?.()
    this.stops.delete(id)
    this.loads.get(id)?.retire()
    this.loads.delete(id)
    this.cacheStops.get(id)?.()
    this.cacheStops.delete(id)
    this.debugStops.get(id)?.()
    this.debugStops.delete(id)
  }
  model(registrationId: string): NodePathModel {
    const service = NodeService.getInstance()
    this.watchRegistrations(service.nodes)
    const node = service.nodes.value.find((n) => n.id === registrationId)
    if (!node) throw new UiError(uiMessage('streamBError.29f8c77828'))
    const connection = service.connection(registrationId)
    const existing = this.models.get(registrationId)
    if (existing) {
      // Reconnecting keeps the client. A replacement must shed its predecessor’s subscriptions.
      if (existing.port instanceof NodePathClientPort && existing.port.client === connection.client)
        return existing
      this.release(registrationId)
    }
    const port = new NodePathClientPort(
      connection.client,
      { nodeId: node.expectedNodeId, registrationId },
      githubForge
    )
    const model = new NodePathModel(node.expectedNodeId, registrationId, port, {
      get: (key) => this.seen.get(key),
      set: (key, id) => {
        this.seen.set(key, id)
        if (this.seen.size > 4096) this.seen.delete(this.seen.keys().next().value!)
        GlobalStore.getInstance().app.saveLocalStorage(
          'abele-node-path-seen',
          Object.fromEntries(this.seen)
        )
      },
    })
    model.online.value = connection.state.value === 'connected'
    const app = GlobalStore.getInstance().app,
      cacheKey = `abele-node-path-cache:${registrationId}`
    model.restoreSnapshot(app.loadLocalStorage(cacheKey))
    this.cacheStops.set(
      registrationId,
      watch(
        [
          model.folders,
          model.targets,
          model.inspections,
          model.selected,
          model.receivedAt,
          model.panelBase,
        ],
        () => {
          const parsed = NodePathSnapshotSchema.safeParse(model.snapshot())
          if (parsed.success) {
            // Snapshots are disposable metadata; live models remain authoritative in memory.
            app.saveLocalStorage(cacheKey, null)
            if (JSON.stringify(parsed.data).length <= 32768)
              app.saveLocalStorage(cacheKey, parsed.data)
            pruneNodePathCaches(app, new Set(service.nodes.value.map((node) => node.id)), cacheKey)
          }
        }
      )
    )
    this.models.set(registrationId, model)
    this.debugStops.set(
      registrationId,
      watch(model.selected, () => {
        const target = model.current.value
        if (!target) return
        void import('@/debugger/DebuggerService').then(({ DebuggerService }) => {
          if (this.models.get(registrationId) === model && model.current.value === target)
            DebuggerService.instance.selectFolder(target)
        })
      })
    )
    // A failed reload leaves nothing on screen: it stays owed until one succeeds.
    let attempt = 0,
      owed = false
    const reload = () => {
      const mine = ++attempt
      owed = false
      void model
        .reconnected()
        .then(async () => {
          if (connection.state.value !== 'connected' || this.models.get(registrationId) !== model)
            return
          // reconnected() re-lists, drops the previous process's handles and reselects;
          // panels that read their own lists reload after it.
          // Their failure (a spent GitHub allowance, no account) says nothing about the node:
          // it is shown once and never reloads the rest of the panel.
          try {
            if (model.panelMode.value === 'history') await model.loadPanelHistory()
            if (model.panelMode.value === 'pulls') await model.loadPanelPulls()
          } catch (e) {
            model.report(e)
          }
        })
        .catch((e) => {
          // Only a lost answer is worth asking for again; a refusal would be repeated.
          if (mine === attempt)
            owed =
              e instanceof ChannelError &&
              ['disconnected', 'outcome_unknown', 'storage_unavailable'].includes(e.code)
          model.report(e)
        })
    }
    this.stops.set(
      registrationId,
      watch(
        () => [connection.state.value, connection.healthEpoch?.value] as const,
        ([state], previous) => {
          model.online.value = state === 'connected'
          if (state === 'connected') model.connectionRecovered()
          if (state === 'connected' && (previous?.[0] !== 'connected' || owed)) reload()
        }
      )
    )
    const loading = connection
      .connect()
      .then(() => model.start())
      .catch((e) => model.report(e))
    // A disconnected client may never finish loading. Wake its waiters on replacement.
    let retire!: () => void
    const retired = new Promise<void>((resolve) => {
      retire = resolve
    })
    this.loads.set(registrationId, { done: Promise.race([loading, retired]), retire })
    return model
  }
  async ready(registrationId: string): Promise<void> {
    this.model(registrationId)
    let load = this.loads.get(registrationId)
    while (load) {
      await load.done
      const current = this.loads.get(registrationId)
      if (current === load) return
      load = current
    }
  }
  destroy(): void {
    this.stopNodes?.()
    for (const id of this.models.keys()) this.release(id)
  }
}
