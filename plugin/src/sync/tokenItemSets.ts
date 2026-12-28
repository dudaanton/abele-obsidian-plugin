import { shallowReactive, triggerRef } from 'vue'
import { DEVICE_SCOPE_LEASE } from './deviceScopeLease'
import { t } from '@/i18n'
import { SyncTaskBudget } from './syncTaskBudget'
import { deviceScopeMatcher } from './deviceScope'
import { SCOPE_SOURCE, SCOPE_BOOTSTRAP, SCOPE_OWNED_BY } from './deviceScopedConnections'
import { connectionBusy } from './connectionLine'
import { encodeAccessToken, type V2AccessToken } from '@abele/sync-sdk/protocol'
import {
  ConnectionSets,
  assertItemSet,
  itemUploader,
  type SetItem,
  type ConnectionSet,
  type StoredSetItem,
} from './connectionSets'
import { V2Client, decodeAccessToken, type ScopeItem } from './v2/client'
import { declined, type DeletionEnding } from './serverDeletion'
import { connectionError, withinServerRoot, type ServerFile, type TokenUi } from './tokenUi'
import type { DeviceTokenSecrets, TokenConnectionRecord } from './tokenConnectionRegistry'
import {
  shareSetSource,
  itemLabel,
  type ShareSetSource,
  type SyncPauseOptions,
  type ShareItem,
  type ConnectionItem,
  type IssuedShare,
  type ShareDeleteFacts,
  type ConnectScope,
  type DeviceScope,
} from './shareSets'

const toItem = (item: ScopeItem): SetItem => ({
  id: item.id,
  scopeId: item.scope_id,
  kind: item.scope.kind,
  path: item.scope.path,
})
const visible = (item: ScopeItem) => item.removed_at === null
const shareKind = (kind: SetItem['kind'], path: string): ShareItem['kind'] =>
  kind === 'folder' && path === '/' ? 'vault' : kind

/** Device grouping and the real server source used by the approved share screens. */
export class TokenItemSets implements ShareSetSource {
  readonly store: ConnectionSets
  private readonly capabilities = new Map<string, boolean>()
  private readonly pending = new Map<string, Promise<boolean>>()
  /** Items shared again whose connection has not been restored yet. After a restart the
   * constructor restores them, because their record is still paused and the item is not. */
  private readonly returning = new Set<string>()
  private readonly pauseTransitions = new Map<string, Promise<void>>()
  private readonly choiceCache = shallowReactive(new Map<string, ShareItem[]>())
  private readonly issued = new Map<string, { connectionId: string; share: IssuedShare }>()
  private readonly facts = shallowReactive(new Map<string, ShareDeleteFacts>())
  private readonly factsPending = new Set<string>()
  private installed = false
  private epoch = 0
  /** The runtime host supplies guarded local-copy operations, never a server delete. */
  removeLocal: (recordId: string) => Promise<void> = async () => {
    throw new Error('Local file host is unavailable')
  }
  copyCounts: (recordId: string) => Promise<{ files: number; edited: number; kept?: number }> =
    async () => ({
      files: 0,
      edited: 0,
    })
  private readonly counts = new Map<string, { files: number; edited: number; kept?: number }>()
  private readonly departed = new Map<string, ConnectionItem[]>()
  private readonly uploadBindings = new Map<
    string,
    { connection: ConnectionSet; item: StoredSetItem }
  >()
  private refreshUploadBindings(): void {
    this.uploadBindings.clear()
    for (const connection of this.store.all())
      for (const item of connection.items)
        if (item.recordId) this.uploadBindings.set(item.recordId, { connection, item })
  }
  mayUpload(
    recordId: string,
    path: string,
    covers: (recordId: string, path: string) => boolean
  ): boolean {
    const binding = this.uploadBindings.get(recordId)
    if (!binding) return true
    return (
      itemUploader(binding.connection.items, path, (itemId, candidate) => {
        const item = binding.connection.items.find((one) => one.id === itemId)
        return !!item?.recordId && covers(item.recordId, candidate)
      }) === binding.item.id
    )
  }
  retainedChanged(recordId: string, items: ConnectionItem[]): void {
    if (JSON.stringify(this.departed.get(recordId) ?? []) === JSON.stringify(items)) return
    this.departed.set(recordId, items)
    this.changed()
  }
  itemPaused(id: string, item: ConnectionSet['items'][number]): boolean {
    const record = this.ui.registry.records().find((one) => one.id === item.recordId)
    return record?.scope && record.state[SCOPE_OWNED_BY] === id
      ? this.ui.deviceScopes.effectivePause(id, record.scope, item.paused)
      : item.paused
  }
  constructor(
    private readonly ui: TokenUi,
    private readonly secrets: DeviceTokenSecrets & { remove(reference: string): void },
    private readonly transport: typeof fetch
  ) {
    this.store = new ConnectionSets(ui.registry.localStorage)
    // Item membership is the source of the requested pause. Repair a split before
    // any runtime is opened; the registry copy is only its engine projection.
    const records = new Map(ui.registry.records().map((record) => [record.id, record]))
    for (const connection of this.store.all())
      for (const item of connection.items) {
        const record = records.get(item.recordId)
        const paused = this.itemPaused(connection.id, item)
        if (item.detached || !record) continue
        if (record.paused !== paused) ui.registry.setPaused(record.id, paused)
        if (
          paused &&
          record.state[SCOPE_OWNED_BY] === connection.id &&
          record.status === 'syncing' &&
          !record.rootIssue
        )
          ui.registry.setStatus(record.id, 'paused')
      }
    this.refreshUploadBindings()
  }
  install(): void {
    this.epoch++
    this.installed = true
    shareSetSource.value = this
  }
  uninstall(): void {
    this.epoch++
    if (shareSetSource.value === this) shareSetSource.value = null
    this.installed = false
  }
  private changed(): void {
    if (this.installed) triggerRef(shareSetSource)
    this.ui.refresh()
  }
  enableItems(id: string): void {
    this.capabilities.set(id, true)
    this.changed()
  }
  private selected(id?: string): string {
    const selected = id ?? this.ui.rows.value[0]?.id
    if (!selected) throw new Error('Connect to a server first')
    return selected
  }
  encoded(
    record: TokenConnectionRecord,
    item: StoredSetItem | undefined = this.store.forRecord(record.id)?.item
  ): string {
    if (!record.scope) throw new Error('Connection needs its token')
    const key = this.secrets.get(record.secretReference)
    if (!key) throw new Error('Connection needs its token')
    return encodeAccessToken(
      item
        ? {
            v: 2,
            address: record.address,
            key,
            items: [
              {
                id: item.id,
                kind: record.scope.kind,
                scope_id: item.scopeId,
                path: record.scope.path,
              },
            ],
          }
        : record.scope.kind === 'file'
          ? {
              v: 2,
              address: record.address,
              key,
              items: [
                {
                  id: 'primary:' + record.tokenId,
                  kind: 'file',
                  scope_id: record.scope.id,
                  path: record.scope.path,
                },
              ],
            }
          : {
              v: 1,
              address: record.address,
              key,
              scope: { ...record.scope, kind: record.scope.kind },
            }
    )
  }
  client(id: string): V2Client {
    if (this.ui.registry.records().find((one) => one.id === id)?.state[DEVICE_SCOPE_LEASE])
      return this.ui.deviceScopes.managementClient(id)
    if (this.ui.registry.records().find((one) => one.id === id)?.state[DEVICE_SCOPE_LEASE])
      return this.ui.deviceScopes.managementClient(id)
    const connection = this.store.get(id)
    const selected =
      connection?.items.find((item) => !item.detached && item.recordId)?.recordId ?? id
    const record = this.ui.registry.records().find((one) => one.id === selected)
    if (!record) throw new Error('Connection is unavailable')
    return new V2Client(
      decodeAccessToken(this.encoded(record)),
      this.transport,
      this.store.forRecord(selected)?.item.id
    )
  }
  several = (id?: string): boolean => {
    const selected = id ?? this.ui.rows.value[0]?.id
    return !!selected && this.capabilities.get(selected) !== false
  }
  label = (id: string): string | null => this.store.get(id)?.label ?? null
  owner = (id: string): boolean => {
    const record = this.ui.registry.records().find((one) => one.id === id)
    return record?.scope?.kind === 'folder' && record.scope.path === '/'
  }
  private progressState(record?: TokenConnectionRecord): ConnectionItem['state'] {
    if (record?.paused && record.status !== 'paused') {
      const error = this.ui.activity.value[record.id]?.error
      return error
        ? { kind: 'error', reason: error }
        : { kind: 'syncing', completed: 0, total: 0, totalKnown: false }
    }
    return record && connectionBusy(record, this.ui.activity.value[record.id])
      ? { kind: 'syncing', completed: 0, total: 0, totalKnown: false }
      : { kind: 'synced' }
  }
  items = (id: string): ConnectionItem[] | null => {
    const connection = this.store.get(id)
    if (!connection) {
      const departed = this.departed.get(id) ?? []
      const record = this.ui.registry.records().find((one) => one.id === id)
      if (!departed.length || !record?.scope) return null
      return [
        {
          id: 'scope:' + id,
          kind: record.scope.kind,
          path: record.localRoot ?? record.scope.path,
          state:
            record.paused && record.status === 'paused'
              ? { kind: 'paused' }
              : this.progressState(record),
        },
        ...departed,
      ]
    }
    return [
      ...connection.items.map<ConnectionItem>((item) => {
        const row = this.ui.registry.records().find((one) => one.id === item.recordId)
        const error = item.recordId && this.ui.activity.value[item.recordId]?.error
        return {
          id: item.id,
          kind: shareKind(item.kind, item.path),
          path: row?.localRoot ?? item.path,
          ...this.counts.get(item.id),
          state: item.detached
            ? { kind: 'detached' }
            : this.itemPaused(id, item) && (!row || row.status === 'paused')
              ? { kind: 'paused' }
              : row?.rootIssue?.kind === 'server-renamed'
                ? { kind: 'moved', to: row.rootIssue.to }
                : error
                  ? { kind: 'error', reason: error }
                  : this.progressState(row),
        }
      }),
      ...connection.items.flatMap((item) => this.departed.get(item.recordId) ?? []),
    ]
  }
  private localInventory?: ReturnType<TokenUi['scopeInventory']>
  private inventory() {
    return (this.localInventory ??= this.ui.scopeInventory())
  }
  refreshChoices = (): void => {
    this.localInventory = this.ui.scopeInventory()
    this.changed()
  }
  choices = (id?: string): ShareItem[] => {
    const connectionId = this.selected(id)
    const remote = this.choiceCache.get(connectionId) ?? []
    if (!this.ui.registry.records().some((record) => record.id === connectionId)) return remote
    if (!this.owner(connectionId)) {
      const local = this.ui.deviceScopes.choices(connectionId, this.inventory())
      const known = new Set(local.map((item) => item.kind + ':' + item.path))
      return [...local, ...remote.filter((item) => !known.has(item.kind + ':' + item.path))]
    }
    const present = new Set(remote.map((item) => item.kind + ':' + item.path))
    return [
      ...remote,
      ...this.inventory().choices.filter((item) => !present.has(item.kind + ':' + item.path)),
    ]
  }
  members = (item: ShareItem): number | undefined =>
    item.kind === 'group'
      ? Math.max(
          0,
          this.inventory()
            .members(item.path)
            .filter((path) => /\.md$/i.test(path)).length - 1
        )
      : undefined
  deviceScope = (id: string): DeviceScope | null => {
    const record = this.ui.registry.records().find((one) => one.id === id)
    if (!record?.scope) return null
    const initial = this.store
      .get(id)
      ?.items.filter((item) => !item.detached)
      .map((item) => ({
        id: item.id,
        kind: shareKind(item.kind, item.path),
        path: item.path,
      })) ?? [
      {
        id: record.scope.id,
        kind: shareKind(record.scope.kind, record.scope.path),
        path: record.localRoot ?? record.scope.path,
      },
    ]
    const items = this.ui.deviceScopes.state(id)?.selection ?? initial
    const narrowed = !this.owner(id)
    const choices = narrowed
      ? this.ui.deviceScopes.choices(id, this.inventory())
      : this.inventory().choices
    return {
      items,
      choices,
      narrowed,
      notes: Object.fromEntries(
        items
          .filter(
            (item) => !choices.some((one) => one.kind === item.kind && one.path === item.path)
          )
          .map((item) => [item.id, { text: t('sync.deviceScope.missingLocal'), faint: true }])
      ),
    }
  }
  setDeviceScope = async (id: string, items: ShareItem[]): Promise<void> => {
    try {
      await this.ui.deviceScopes.change(id, items)
    } finally {
      this.changed()
    }
  }
  async connectScope(text: string, signal: AbortSignal): Promise<ConnectScope> {
    const token = decodeAccessToken(text)
    const fetcher: typeof fetch = (input, init) => this.transport(input, { ...init, signal })
    const client = new V2Client(token, fetcher)
    const scopes = token.v === 2 ? (await this.resolvePreview(text, signal)).items : null
    const authority = scopes ? null : await client.connection(signal)
    const initial: ShareItem[] = scopes ?? [
      {
        id: authority.scope.id,
        kind: shareKind(authority.scope.kind, authority.scope.path),
        path: authority.scope.path,
      },
    ]
    const narrowed = !initial.some((item) => item.kind === 'vault')
    this.localInventory = this.ui.scopeInventory()
    const choices = narrowed ? [...initial] : [...this.inventory().choices]
    const present = new Set(choices.map((item) => item.kind + ':' + item.path))
    const budget = new SyncTaskBudget()
    let serverFiles = 0
    const clients =
      token.v === 1 ? [client] : initial.map((item) => new V2Client(token, fetcher, item.id))
    for (const scopedClient of clients) {
      let next: string | null = null
      do {
        signal.throwIfAborted()
        const page = await scopedClient.manifest(next)
        for (const item of page.items) {
          const checkpoint = budget.metadataRow(signal)
          if (checkpoint !== undefined) await checkpoint
          if (item.kind !== 'directory') serverFiles++
          const kinds: ShareItem['kind'][] =
            item.kind === 'directory'
              ? ['folder']
              : item.kind === 'note'
                ? ['file', 'group']
                : ['file']
          for (const kind of kinds)
            if (!present.has(kind + ':' + item.path)) {
              choices.push({ kind, path: item.path, id: item.file_id })
              present.add(kind + ':' + item.path)
            }
        }
        next = page.next
      } while (next !== null)
    }
    if (narrowed) {
      for (const item of this.inventory().choices) {
        if (
          !initial.some(
            (root) =>
              root.kind === 'folder' &&
              (item.path === root.path || item.path.startsWith(root.path + '/'))
          )
        )
          continue
        const key = item.kind + ':' + item.path
        if (!present.has(key)) {
          choices.push(item)
          present.add(key)
        }
      }
    }
    return { choices, serverFiles, ...(narrowed ? { narrowed: initial } : {}) }
  }
  preview = (text: string) => {
    try {
      const token = decodeAccessToken(text)
      return token.v === 2
        ? {
            items: token.items.map((one) => ({
              id: one.id,
              kind: shareKind(one.kind, one.path),
              path: one.path,
            })),
            readOnly: false,
          }
        : null
    } catch {
      return null
    }
  }
  async resolvePreview(text: string, signal: AbortSignal) {
    const token = decodeAccessToken(text)
    const fetcher: typeof fetch = (input, init) => this.transport(input, { ...init, signal })
    const inventory = await new V2Client(token, fetcher).itemClient().items()
    const current = inventory.items.filter(visible)
    const authority = current.length
      ? await new V2Client(token, fetcher, current[0].id).connection(signal)
      : null
    return {
      items: current.map((one) => ({
        id: one.id,
        kind: shareKind(one.scope.kind, one.scope.path),
        path: one.scope.path,
      })),
      readOnly: authority?.read_only ?? false,
    }
  }
  async enroll(
    token: V2AccessToken,
    signal?: AbortSignal,
    beforeAttach?: (id: string, leader: string) => void | Promise<void>
  ): Promise<string> {
    const fetcher: typeof fetch = (input, init) => this.transport(input, { ...init, signal })
    const inventory = await new V2Client(token, fetcher).itemClient().items()
    const items = inventory.items.filter(visible)
    if (!items.length) throw new Error('This key currently shares no items. Local files are kept.')
    const authorities: Awaited<ReturnType<V2Client['connection']>>[] = []
    for (const item of items) {
      if (signal?.aborted) throw new Error('Connection cancelled')
      await this.ui.connectionChangeGuard(
        undefined,
        () => {
          if (signal?.aborted) throw new Error('Connection cancelled')
        },
        item.scope
      )
      const authority = await new V2Client(token, fetcher, item.id).connection(signal)
      if (authority.scope.kind !== item.scope.kind || authority.scope.id !== item.scope.id)
        throw new Error('Share item identity changed')
      authorities.push(authority)
    }
    const existing = this.ui.registry
      .records()
      .find(
        (one) =>
          one.address === token.address &&
          one.tokenId === authorities[0].token_id &&
          one.spaceId === authorities[0].space_id
      )
    if (existing && this.store.forRecord(existing.id)) {
      const connectionId = this.store.forRecord(existing.id).connection.id
      await this.refresh(connectionId)
      return connectionId
    }
    let leader = existing?.id
    const records: string[] = []
    const provisional: string[] = []
    try {
      for (let index = 0; index < items.length; index++) {
        if (signal?.aborted) throw new Error('Connection cancelled')
        const item = items[index],
          authority = authorities[index]
        if (
          authority.token_id !== authorities[0].token_id ||
          authority.space_id !== authorities[0].space_id
        )
          throw new Error('Share authority changed')
        const id = index === 0 && existing ? existing.id : this.ui.registry.add(true)
        leader ??= id
        if (id !== existing?.id) provisional.push(id)
        await beforeAttach?.(id, leader)
        await this.ui.registry.attachDurably(
          id,
          { v: 1, address: token.address, key: token.key, scope: item.scope },
          authority,
          this.secrets
        )
        records.push(id)
        leader ??= id
      }
      this.store.create(
        leader,
        '',
        items.map(toItem),
        Object.fromEntries(items.map((item, index) => [item.id, records[index]]))
      )
      if (existing)
        for (const id of records) {
          this.ui.registry.setSelective(id, existing.selective)
          if (existing.trusted) this.ui.registry.setTrusted(id, true)
        }
    } catch (error) {
      for (const id of provisional) this.ui.registry.beginForget(id)
      await this.ui.registry.finishForgottenDurably(this.secrets)
      throw error
    }
    this.capabilities.set(leader, true)
    await this.ui.registry.flush()
    this.changed()
    return leader
  }
  async refresh(id: string): Promise<boolean> {
    const pending = this.pending.get(id)
    if (pending !== undefined) return pending
    const work = this.refreshNow(id).finally(() => this.pending.delete(id))
    this.pending.set(id, work)
    return work
  }
  private async refreshNow(id: string): Promise<boolean> {
    const epoch = this.epoch
    const record = this.ui.registry.records().find((one) => one.id === id)
    if (record?.state[SCOPE_SOURCE] || record?.state[SCOPE_BOOTSTRAP]) return false
    if (!record?.scope || !record.secretReference) return false
    const client = new V2Client(
      decodeAccessToken(this.encoded(record)),
      this.transport
    ).itemClient()
    let inventory
    try {
      inventory = await client.items()
    } catch (error) {
      if ((error as { code?: string }).code === 'scope_deleted') await this.ui.scopeDeleted(id)
      if ((error as { status?: number }).status === 404) {
        this.capabilities.set(id, false)
        this.changed()
        return false
      }
      throw error
    }
    const currentRecord = () =>
      epoch === this.epoch &&
      this.ui.registry
        .records()
        .some(
          (one) =>
            one.id === id &&
            one.ledgerId === record.ledgerId &&
            one.secretReference === record.secretReference
        )
    if (!currentRecord()) return false
    this.capabilities.set(id, true)
    const current = inventory.items.filter(visible)
    let connection = this.store.get(id)
    if (!connection) {
      const primary = current.find(
        (one) => one.scope.kind === record.scope.kind && one.scope.id === record.scope.id
      )
      if (!primary) return false
      this.store.create(id, '', current.map(toItem), { [primary.id]: id })
      connection = this.store.get(id)
    }
    const changes = this.store.reconcile(id, current.map(toItem))
    if (this.store.get(id).items.some((item) => item.recordId === id && item.detached))
      this.ui.publish(id, { error: undefined, startup: undefined })
    let changed = changes.added.length > 0 || changes.detached.length > 0
    let failure: unknown
    for (const item of this.store.get(id).items) {
      if (item.detached) {
        this.returning.delete(item.recordId)
        if (item.recordId && (changes.detached.includes(item.id) || !this.counts.has(item.id))) {
          // Trouble with an item that is gone concerns only that item.
          try {
            await this.ui.stopForGood(item.recordId)
          } catch (error) {
            console.debug('[Abele Sync items] cannot stop a detached item', item.id, error)
          }
          this.ui.registry.setPaused(item.recordId, true)
          try {
            this.counts.set(item.id, await this.copyCounts(item.recordId))
          } catch (error) {
            console.debug('[Abele Sync items] cannot count kept copies', item.id, error)
          }
        }
        continue
      }
      try {
        if (!item.recordId) {
          const scope = current.find((one) => one.id === item.id).scope
          await this.ui.connectionChangeGuard(undefined, undefined, scope)
          const authority = await new V2Client(
            decodeAccessToken(this.encoded(record)),
            this.transport,
            item.id
          ).connection()
          if (!currentRecord()) return false
          const added = this.ui.registry.add(true)
          try {
            await this.ui.registry.attachDurably(
              added,
              {
                v: 1,
                address: record.address,
                key: this.secrets.get(record.secretReference),
                scope,
              },
              authority,
              this.secrets
            )
            this.store.bind(id, item.id, added)
          } catch (error) {
            this.ui.registry.beginForget(added)
            await this.ui.registry.finishForgottenDurably(this.secrets)
            throw error
          }
          this.ui.registry.setPaused(added, item.paused)
          this.ui.registry.setSelective(added, record.selective)
          if (record.trusted) this.ui.registry.setTrusted(added, true)
          changed = true
        } else if (changes.added.includes(item.id) || this.returning.has(item.recordId)) {
          this.returning.add(item.recordId)
          const authority = await new V2Client(
            decodeAccessToken(this.encoded(record)),
            this.transport,
            item.id
          ).connection()
          const prior = this.ui.registry.records().find((one) => one.id === item.recordId)
          if (
            !currentRecord() ||
            prior?.scope?.id !== authority.scope.id ||
            prior.scope.kind !== authority.scope.kind
          )
            throw new Error('Share item identity changed')
          await this.ui.disconnectRuntime(item.recordId)
          // The person may have paused the item while this was waiting.
          const paused =
            this.store.get(id)?.items.find((one) => one.id === item.id)?.paused ?? item.paused
          this.ui.registry.setPaused(item.recordId, paused)
          this.ui.registry.setStatus(
            item.recordId,
            authority.status === 'active' ? (paused ? 'paused' : 'idle') : authority.status
          )
          this.returning.delete(item.recordId)
          this.ui.publish(item.recordId, { error: undefined })
          changed = true
        }
      } catch (error) {
        // The other items still get their connections; this one is tried at the next refresh.
        console.debug('[Abele Sync items] cannot connect an item', item.id, error)
        failure ??= error
        if (item.recordId) this.ui.publish(item.recordId, { error: connectionError(error) })
      }
    }
    for (const item of changes.added)
      this.ui.recordEvent(
        id,
        'Added: ' + this.store.get(id).items.find((one) => one.id === item).path
      )
    for (const item of changes.detached)
      this.ui.recordEvent(
        id,
        'No longer shared — copy kept: ' +
          this.store.get(id).items.find((one) => one.id === item).path
      )
    await this.ui.registry.flush()
    this.changed()
    // One item that cannot connect yet does not stop the exchange of the others.
    const connected = this.store
      .get(id)
      .items.some((item) => !item.detached && item.recordId && !this.returning.has(item.recordId))
    if (failure && !connected) throw failure
    return changed
  }
  async refreshAll(ready: (id: string) => boolean = () => true): Promise<boolean> {
    let changed = false
    const leaders = this.ui.registry
      .records()
      .filter((one) => !this.store.forRecord(one.id) || this.store.get(one.id))
    for (const row of leaders) {
      // The public set ID can retain a detached first item after restart. Discovery
      // remains gated by recovery, but any active member can establish readiness.
      if (
        !ready(row.id) &&
        !this.store
          .get(row.id)
          ?.items.some((item) => !item.detached && item.recordId && ready(item.recordId))
      )
        continue
      if (!row.secretReference || (row.status === 'needs-token' && !this.store.get(row.id)))
        continue
      try {
        changed = (await this.refresh(row.id)) || changed
      } catch (error) {
        console.debug('[Abele Sync items]', row.id, error)
      }
    }
    return changed
  }
  prune(): void {
    const records = this.ui.registry.records()
    for (const connection of this.store.all()) {
      if (
        !connection.items.some(
          (item) => item.recordId && records.some((record) => record.id === item.recordId)
        )
      )
        this.store.forget(connection.id)
      else if (!records.some((record) => record.id === connection.id)) {
        const next = this.store.recoverLeader(
          connection.id,
          new Set(records.map((record) => record.id))
        )
        for (const item of this.store.get(next).items)
          if (item.recordId) this.ui.registry.setPaused(item.recordId, true)
      }
    }
    for (const id of this.capabilities.keys())
      if (!records.some((record) => record.id === id)) {
        this.capabilities.delete(id)
        this.choiceCache.delete(id)
        this.departed.delete(id)
      }
    for (const [id, entry] of this.issued)
      if (!records.some((record) => record.id === entry.connectionId)) this.issued.delete(id)
    this.refreshUploadBindings()
  }
  pauseItem(
    id: string,
    itemId: string,
    paused: boolean,
    options?: SyncPauseOptions
  ): Promise<void> {
    if (itemId === 'scope:' + id && !this.store.get(id)) return this.ui.pause(id, paused, options)
    return this.queuePause(id, () => this.pauseItemUnlocked(id, itemId, paused, options))
  }
  queuePause(id: string, action: () => Promise<void>): Promise<void> {
    const previous = this.pauseTransitions.get(id) ?? Promise.resolve()
    const work = previous.catch(() => {}).then(action)
    this.pauseTransitions.set(id, work)
    void work
      .finally(() => {
        if (this.pauseTransitions.get(id) === work) this.pauseTransitions.delete(id)
      })
      .catch(() => {})
    return work
  }
  async pauseItemUnlocked(
    id: string,
    itemId: string,
    paused: boolean,
    options?: SyncPauseOptions
  ): Promise<void> {
    const item = this.store.get(id)?.items.find((one) => one.id === itemId)
    if (!item?.recordId || item.detached) throw new Error('Item is no longer shared')
    if (paused) await this.ui.pausableRuntime(item.recordId)?.pause(true)
    const record = this.ui.registry.records().find((one) => one.id === item.recordId)
    const scoped = record?.scope && record.state[SCOPE_OWNED_BY] === id
    if (scoped) this.ui.deviceScopes.setItemPause(id, record.scope, paused)
    this.store.pause(id, itemId, paused)
    this.ui.registry.setPaused(item.recordId, paused)
    if (scoped) await this.ui.registry.flush()
    const runtime = this.ui.pausableRuntime(item.recordId)
    if (!paused) await runtime?.pause(false, options)
    if (!paused) await this.ui.resumeStartupStop(item.recordId, options)
    if (!paused && scoped && !runtime && !this.ui.runtimes.has(item.recordId))
      await this.ui.reconcileResume(options)
    this.changed()
  }
  async followItem(id: string, itemId: string): Promise<void> {
    const item = this.store.get(id)?.items.find((one) => one.id === itemId)
    const runtime = this.ui.runtimes.get(item?.recordId ?? id)
    if (!runtime?.followServerRoot) throw new Error('Item is unavailable')
    await runtime.followServerRoot()
  }
  async removeCopy(id: string, itemId: string): Promise<void> {
    if (itemId.startsWith('retained:')) {
      const recordId =
        this.store
          .get(id)
          ?.items.find((item) => this.departed.get(item.recordId)?.some((one) => one.id === itemId))
          ?.recordId ?? id
      const runtime = this.ui.runtimes.get(recordId)
      if (!runtime?.removeRetainedCopy) throw new Error('Local file host is unavailable')
      await runtime.removeRetainedCopy(itemId)
      return
    }
    const item = this.store.get(id)?.items.find((one) => one.id === itemId)
    if (!item?.detached || !item.recordId) throw new Error('Only a detached copy may be removed')
    await this.removeLocal(item.recordId)
    this.counts.set(item.id, await this.copyCounts(item.recordId))
    this.changed()
  }
  async previewCopy(id: string, itemId: string): Promise<ConnectionItem> {
    const stored = this.store.get(id)?.items.find((one) => one.id === itemId)
    if (stored?.detached && stored.recordId) {
      const counts = await this.copyCounts(stored.recordId)
      const current = this.store.get(id)?.items.find((one) => one.id === itemId)
      if (!current?.detached || current.recordId !== stored.recordId)
        throw new Error('Local copy changed; open its preview again')
      this.counts.set(itemId, counts)
      this.changed()
    }
    const item = this.items(id)?.find((one) => one.id === itemId)
    if (!item) throw new Error('Local copy is unavailable')
    return item
  }
  async shares(id?: string): Promise<IssuedShare[]> {
    this.localInventory = this.ui.scopeInventory()
    const connectionId = this.selected(id),
      client = this.client(connectionId)
    const scopes = await this.ui.choices(connectionId)
    this.choiceCache.set(
      connectionId,
      scopes
        .filter(
          (scope, index) =>
            scopes.findIndex((other) => other.kind === scope.kind && other.path === scope.path) ===
            index
        )
        .map((scope) => ({
          kind: scope.kind === 'folder' && scope.path === '/' ? 'vault' : scope.kind,
          id: scope.id,
          path: scope.path,
        }))
    )
    this.changed()
    const tokens = (await client.tokens()).items
    const shares: IssuedShare[] = []
    for (const token of tokens) {
      const items = (await client.ownedItems(token.id)).items.filter(visible)
      const share: IssuedShare = {
        id: token.id,
        label: token.label,
        readOnly: token.read_only ?? false,
        createdAt: token.created_at,
        revokedAt: token.revoked_at,
        items: items.map((one) => ({
          id: one.id,
          kind: shareKind(one.scope.kind, one.scope.path),
          path: one.scope.path,
        })),
      }
      this.issued.set(token.id, { connectionId, share })
      shares.push(share)
    }
    return shares
  }
  async issue(
    id: string | undefined,
    set: { items: ShareItem[]; label: string; readOnly: boolean },
    sending?: (sent: number, total: number) => void
  ): Promise<string> {
    const connectionId = this.selected(id),
      client = this.client(connectionId)
    if (!this.several(connectionId)) throw new Error('This server supports one item per key')
    assertItemSet(
      set.items.map((one) => ({
        ...one,
        kind: one.kind === 'vault' ? 'folder' : one.kind,
        scopeId: one.id,
      }))
    )
    if (!set.items.length) throw new Error('Choose something to share')
    const missing = this.notOnServer(connectionId, set.items)
    if (missing) sending?.(0, missing.files)
    const resolved = await this.ui.deviceScopes.resolve(connectionId, set.items, sending)
    if (missing) sending?.(missing.files, missing.files)
    const selector = (item: ShareItem) => ({
      kind: item.kind === 'vault' ? ('folder' as const) : item.kind,
      id: item.id,
    })
    const issued = await (
      await this.ui.deviceScopes.delegationClient(connectionId, resolved[0])
    ).issue({
      scope: selector(resolved[0]),
      label: set.label,
      read_only: set.readOnly || (await client.connection()).read_only === true,
    })
    for (const item of resolved.slice(1))
      await (await this.ui.deviceScopes.delegationClient(connectionId, item))
        .itemClient()
        .addItem(issued.info.id, selector(item))
    await this.ui.releaseLocalOnly(
      connectionId,
      set.items.map((one) => one.path)
    )
    const token = decodeAccessToken(issued.token)
    const inventory = await new V2Client(decodeAccessToken(issued.token), this.transport)
      .itemClient()
      .items()
    return encodeAccessToken({
      v: 2,
      address: token.address,
      key: token.key,
      items: inventory.items.filter(visible).map((one) => ({
        id: one.id,
        kind: one.scope.kind,
        scope_id: one.scope_id,
        path: one.scope.path,
      })),
    })
  }
  notOnServer = (id: string | undefined, items: ShareItem[]) => {
    if (items.length === 1 && items[0].kind === 'vault') return null
    const remote = this.choiceCache.get(this.selected(id)) ?? []
    const inventory = this.inventory()
    const remotePaths = new Set(
      remote.filter((item) => item.kind === 'file').map((item) => item.path)
    )
    const localFiles = inventory.choices.filter((item) => item.kind === 'file')
    const included = (item: ShareItem) => {
      const matcher = deviceScopeMatcher([item], (one) => inventory.members(one.path))
      return localFiles.filter((one) => !matcher.ignores(one.path) && !remotePaths.has(one.path))
    }
    const missing = items.filter(
      (item) =>
        included(item).length ||
        !remote.some((one) => one.kind === item.kind && one.path === item.path)
    )
    if (!missing.length) return null
    const paths = new Set<string>()
    for (const item of missing) for (const file of included(item)) paths.add(file.path)
    return { files: paths.size, items: missing.map((item) => item.id) }
  }
  async add(id: string | undefined, shareId: string, items: ShareItem[]): Promise<void> {
    const current = this.issued.get(shareId)?.share.items ?? []
    assertItemSet(
      [...current, ...items].map((one) => ({
        id: one.id,
        kind: one.kind === 'vault' ? 'folder' : one.kind,
        scopeId: one.id,
        path: one.path,
      }))
    )
    const selected = this.selected(id)
    const resolved = await this.ui.deviceScopes.resolve(selected, items)
    const client = this.client(selected).itemClient()
    for (const item of resolved)
      await client.addItem(shareId, {
        kind: item.kind === 'vault' ? 'folder' : item.kind,
        id: item.id,
      })
    await this.ui.releaseLocalOnly(
      this.selected(id),
      items.map((one) => one.path)
    )
    this.facts.clear()
  }
  async remove(id: string | undefined, shareId: string, itemId: string): Promise<void> {
    await this.client(this.selected(id)).itemClient().removeItem(shareId, itemId)
    this.facts.clear()
  }
  async revoke(id: string | undefined, shareId: string): Promise<void> {
    await this.client(this.selected(id)).revoke(shareId)
  }
  deleteFacts = (shareId: string, itemId: string | null): ShareDeleteFacts | null => {
    const key = shareId + ':' + (itemId ?? '*')
    if (!this.facts.has(key) && !this.factsPending.has(key)) {
      this.factsPending.add(key)
      void this.loadDeleteFacts(shareId, itemId)
        .then((facts) => {
          this.facts.set(key, facts)
          this.changed()
        })
        .catch((error) => {
          console.debug('[Abele Sync item delete facts]', error)
          this.facts.set(key, {
            files: 0,
            bytes: 0,
            access: [],
            canWrite: false,
            unavailableReason:
              (error as { code?: string })?.code === 'forbidden' ||
              (error as { status?: number })?.status === 403
                ? t('screens.serverDelete.forbidden')
                : t('screens.serverDelete.unread'),
          })
          this.changed()
        })
        .finally(() => this.factsPending.delete(key))
    }
    return this.facts.get(key) ?? null
  }
  closeDeletePreview(shareId: string): void {
    for (const key of this.facts.keys()) if (key.startsWith(shareId + ':')) this.facts.delete(key)
  }
  private async loadDeleteFacts(shareId: string, itemId: string | null): Promise<ShareDeleteFacts> {
    const issued = this.issued.get(shareId)
    if (!issued) throw new Error('Share is unavailable')
    const client = this.client(issued.connectionId)
    const preview =
      itemId === null
        ? await client.previewToken(shareId)
        : await client.previewTokenItem(shareId, itemId)
    const items =
      'items' in preview ? preview.items.filter((item) => item.removed_at === null) : [preview]
    const also = new Map<
      string,
      { path: string; group?: string; groupId?: string; overlapCount?: number }
    >()
    const affected = new Map<string, { label: string; scope: string }>()
    const tokens = (await client.tokens()).items
    const deletedFiles = new Set(items.flatMap((item) => item.files.map((file) => file.file_id)))
    const losesScope = (scope: ScopeItem['scope']) =>
      items.some(
        (item) =>
          scope.id === item.scope.id ||
          (scope.kind !== 'folder' && deletedFiles.has(scope.id)) ||
          (item.scope.kind === 'folder' &&
            (item.scope.path === '/' || scope.path.startsWith(item.scope.path + '/')))
      )
    for (const token of tokens.filter((one) => !one.revoked_at)) {
      const scopes =
        token.id === shareId
          ? items.map((item) => item.scope)
          : (await client.ownedItems(token.id)).items.filter(visible).map((item) => item.scope)
      const losses = [
        ...new Set(
          scopes.filter(losesScope).map((scope) =>
            t('screens.share.loses', {
              item: itemLabel({
                id: scope.id,
                kind: shareKind(scope.kind, scope.path),
                path: scope.path,
              }),
            })
          )
        ),
      ]
      if (losses.length)
        affected.set(token.id, {
          label: token.label || issued.share.label,
          scope: losses.join(' · '),
        })
    }
    let alsoMore = false
    for (const item of items) {
      if (item.scope.kind === 'group' && item.files.length < item.file_count) alsoMore = true
      for (const file of item.files) {
        const undisclosed = file.overlap_count - file.overlaps.length
        for (const overlap of file.overlaps) {
          if (losesScope(overlap.scope)) continue
          if (overlap.scope.kind === 'group') {
            const group = overlap.scope.path.split('/').pop().replace(/\.md$/i, '')
            also.set(file.file_id + ':' + overlap.scope_id, {
              path: file.path,
              group,
              groupId: overlap.scope.id,
            })
          }
        }
        if (undisclosed > 0)
          also.set(file.file_id + ':undisclosed', { path: file.path, overlapCount: undisclosed })
      }
    }
    return {
      files: preview.file_count,
      bytes: preview.total_bytes,
      access: [...affected.values()],
      also: [...also.values()],
      alsoMore,
      canWrite:
        items.every((item) => item.status === 'active') && !(await client.connection()).read_only,
    }
  }

  private deletionWork: Promise<void> = Promise.resolve()
  deleteFromServer(shareId: string, itemId: string | null): Promise<void> {
    const work = this.deletionWork.then(() => this.performItemDeletion(shareId, itemId))
    this.deletionWork = work.catch(() => {})
    return work
  }
  private async performItemDeletion(shareId: string, itemId: string | null): Promise<void> {
    const issued = this.issued.get(shareId)
    if (!issued) throw new Error('Only the issuer may delete this share from the server')
    const facts = this.deleteFacts(shareId, itemId)
    if (!facts?.canWrite) throw new Error('Deletion inventory is unavailable')
    const client = this.client(issued.connectionId)
    const items = (await client.ownedItems(shareId)).items
      .filter(visible)
      .filter((one) => itemId === null || one.id === itemId)
    /** What the items hold now: files come and go at any time. */
    const affected = async (): Promise<ServerFile[]> => {
      const preview =
        itemId === null
          ? await client.previewToken(shareId)
          : await client.previewTokenItem(shareId, itemId)
      const previews = 'items' in preview ? preview.items.filter(visible) : [preview]
      const named = previews.flatMap((one) => [
        { file_id: one.scope.id, path: one.scope.path },
        ...one.files,
      ])
      // The server names a limited number of files. The rest of a folder is found by its path;
      // what else a group holds is unknown here, so everything this key reaches may be in it.
      const folders = previews.filter((one) => one.scope.kind === 'folder')
      const unknown = previews.some(
        (one) => one.scope.kind === 'group' && one.files.length !== one.file_count
      )
      if (!folders.length && !unknown) return named
      return [
        ...named,
        ...(await this.ui.reachable(issued.connectionId)).filter(
          ({ path }) => unknown || folders.some((one) => withinServerRoot(path, one.scope.path))
        ),
      ]
    }
    const attempt = crypto.randomUUID()
    const resume = await this.ui.protectLocalFilesForItemDeletion(
      issued.connectionId,
      [],
      affected,
      attempt
    )
    let ending: DeletionEnding = items.length ? 'abandoned' : 'confirmed'
    try {
      const local = this.ui.registry.localStorage
      for (const item of items) {
        const key = 'abele-sync-item-delete:' + shareId + ':' + item.id
        const saved = local.loadLocalStorage(key)
        const requestId = typeof saved === 'string' ? saved : crypto.randomUUID()
        this.ui.sendingDeletion(attempt)
        local.saveLocalStorage(key, requestId)
        if (local.loadLocalStorage(key) !== requestId)
          throw new Error('Could not retain deletion retry identity')
        // A restart must know that the server may have been asked.
        await this.ui.registry.flush()
        const before = ending
        ending = 'unknown'
        try {
          await client.itemClient().deleteItem(item.id, requestId)
        } catch (error) {
          // A request saved earlier may have been applied, whatever the server says to this one.
          if (typeof saved !== 'string' && declined(error)) {
            // With another item already gone, the server's list says which files are left.
            ending = before === 'confirmed' ? 'confirmed' : 'refused'
            local.saveLocalStorage(key, null)
          }
          throw error
        }
        ending = 'confirmed'
      }
      if (itemId === null) await client.revoke(shareId)
    } finally {
      await resume(ending)
    }
  }
}
