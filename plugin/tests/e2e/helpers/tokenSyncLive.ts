import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { sha256, V2EngineClient, AccessClient } from '@abele/sync-sdk/core'
import type { CommitOp, V2ManifestItem } from '@abele/sync-sdk/protocol'
import { vaultCli } from './obsidianCli'
import { SyncDriver } from './syncDriver'
import { spawnSyncServer, siblingMissing, fixtureFetch, type SyncServer } from './syncServer'
import {
  PHONE_VAULT,
  beginPhoneCase,
  endPhoneCase,
  exposeToPhone,
  waitForPhoneRoute,
  phoneReverseStatus,
} from './phone'
import { onPhone } from './target'
import { phoneRouteProbe, phoneRouteDetail, type PhoneRouteResult } from './phoneRouteProbe'
import { waitFor } from './syncVault'
import { syncFixtureRules } from './syncFixtureRules'
import { restoreSyncActiveFile } from './syncActiveFile'
import { settleSyncPeers } from './syncQuiescence'
import { V2Client } from '../../../src/sync/v2/client'
import { decodeAccessToken } from '@abele/sync-sdk/protocol'
function cleanupReason(error: unknown, depth = 0): string {
  const message = error instanceof Error ? error.message : String(error)
  return error instanceof AggregateError && depth < 3
    ? message + ': ' + error.errors.map((one) => cleanupReason(one, depth + 1)).join('; ')
    : message
}
/** Manager leases both named pool vaults. Never open, register or dispose shared app windows. */
export class TokenSyncLive {
  readonly root = 'Sync fixtures ' + randomUUID().slice(0, 8)
  readonly primary: SyncDriver
  readonly peer?: SyncDriver
  readonly servers: SyncServer[] = []
  private readonly reverses: (() => Promise<void>)[] = []
  readonly ids = new Map<SyncDriver, string[]>()
  private readonly saved = new Map<SyncDriver, { ignore: string | null; file: string | null }>()
  private work = ''
  private closing?: Promise<void>
  constructor(peer = true) {
    const name = onPhone() ? PHONE_VAULT : process.env.OBSIDIAN_TEST_VAULT
    if (!name) throw new Error('An exclusively leased primary pool vault is required')
    this.primary = new SyncDriver(() => vaultCli(name))
    if (peer && !onPhone()) {
      const other = process.env.ABELE_SYNC_PEER_VAULT
      if (!other || other === name)
        throw new Error('A different exclusively leased peer pool vault is required')
      this.peer = new SyncDriver(() => vaultCli(other))
    }
  }
  async start(): Promise<void> {
    siblingMissing()
    try {
      if (onPhone()) {
        beginPhoneCase()
        this.primary.phaseMemory('phone case', 'before', true)
      }
      // Validate BOTH leases before mutating either one; never reset pre-existing state here.
      for (const [label, device] of [
        ['primary', this.primary],
        ...(this.peer ? [['peer', this.peer] as const] : []),
      ] as const) {
        const rows = device.rows(),
          candidates = device.candidates(),
          questions = device.questions()
        if (rows.length || candidates.length || questions.length)
          throw new Error(
            'Pool vault contains existing connections or pending reviews; untouched. ' +
              label +
              ': ' +
              JSON.stringify({
                connections: rows.map((one) => `${one.id} (${one.status}) ${one.address}`),
                candidates: candidates.map((one) => one.path),
                consents: questions.map((one) => one.path),
              })
          )
      }
      for (const device of [this.primary, ...(this.peer ? [this.peer] : [])]) {
        const saved = device.run<{ ignore: string | null; file: string | null }>(
          `return {ignore:await app.vault.adapter.exists('.abele-sync-ignore')?await app.vault.adapter.read('.abele-sync-ignore'):null,file:app.workspace.getActiveFile()?.path||null}`
        )
        this.saved.set(device, saved)
        if (!onPhone())
          device.run(
            `window.__abeleSyncVisibility = Object.fromEntries(['hidden','visibilityState'].map(key=>[key,Object.getOwnPropertyDescriptor(document,key)]));Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});document.dispatchEvent(new Event('visibilitychange'));return true`
          )
        // Configuration is excluded except in the explicit settings suite; do not exchange pool credentials.
        device.run(
          `await app.vault.adapter.write('.abele-sync-ignore',${JSON.stringify(syncFixtureRules(this.root))});return true`
        )
        this.ids.set(device, [])
      }
      this.work = mkdtempSync(join(tmpdir(), 'abele-token-live-'))
      await this.addServer()
    } catch (error) {
      await this.close()
      throw error
    }
  }
  async addServer(): Promise<SyncServer> {
    const dir = join(this.work, 'server-' + this.servers.length)
    mkdirSync(dir)
    let server = await spawnSyncServer(dir)
    const serverIndex = this.servers.length
    this.servers.push(server)
    if (onPhone()) {
      let url = new URL(server.url)
      let token = AccessClient.fromToken(server.rootToken, { fetch: fixtureFetch }).token
      // This fixture has not been handed to a client yet. Recreate it before
      // provisioning any client state, with a token for the replacement endpoint.
      const rebind = async () => {
        await server.kill()
        server = await spawnSyncServer(dir)
        this.servers[serverIndex] = server
        url = new URL(server.url)
        token = AccessClient.fromToken(server.rootToken, { fetch: fixtureFetch }).token
        return Number(url.port)
      }
      let stopReverse: (() => Promise<void>) | undefined
      if (url.protocol === 'http:' && url.hostname === '127.0.0.1') {
        stopReverse = await exposeToPhone(Number(url.port), 20000, true, rebind)
        this.reverses.push(stopReverse)
      }
      // Check the actual device route, including WebSocket upgrades, before using this token.
      await waitForPhoneRoute(
        async () => {
          const port = Number(url.port)
          const result = await this.primary
            .long<PhoneRouteResult>(
              'phone fixture WebSocket route',
              `return await (${phoneRouteProbe.toString()})(${JSON.stringify(server.url.replace(/^http/, 'ws') + '/v2/events')},${JSON.stringify(token.key)})`,
              true,
              7000
            )
            .catch(() => {
              // A private job can fail outside the socket probe. Never echo its error or snapshot.
              const detail = `port=${port} reverse=${phoneReverseStatus(port)} stage=unknown cause=private-job`
              console.debug('[phone-route]', detail)
              throw new Error('phone fixture WebSocket route: ' + detail)
            })
          if (result.ok === false) {
            const detail = phoneRouteDetail(result, port, phoneReverseStatus(port))
            console.debug('[phone-route]', detail)
            throw Object.assign(new Error('phone fixture WebSocket route: ' + detail), {
              phoneRouteUpgradeClosed:
                result.stage === 'upgrade' && result.cause === 'close' && result.code === 1006,
            })
          }
        },
        30000,
        stopReverse
          ? async (remainingMs) => {
              const deadline = Date.now() + remainingMs
              const local = await phoneRouteProbe(
                server.url.replace(/^http/, 'ws') + '/v2/events',
                token.key
              )
              console.debug('[phone-route-local]', { port: Number(url.port), ...local })
              if (!local.ok)
                throw new Error(
                  'Fixture local WebSocket authentication failed before reverse repair'
                )
              await stopReverse!()
              const remaining = deadline - Date.now()
              if (remaining <= 0) throw new Error('Phone reverse repair exhausted route deadline')
              stopReverse = await exposeToPhone(Number(url.port), remaining, true, rebind)
              this.reverses.push(stopReverse)
            }
          : undefined
      )
    }
    return server
  }
  get server(): SyncServer {
    return this.servers[0]
  }
  client(server = this.server): V2EngineClient {
    return new V2EngineClient(server.rootToken, { fetch: fixtureFetch })
  }
  auditClient(): V2EngineClient {
    return new V2EngineClient(this.server.rootToken, { fetch: this.server.auditFetch })
  }
  connectWithinPhoneBudget(budgetMs: number): Promise<string> {
    return this.connect(this.primary, this.server.rootToken, undefined, budgetMs, budgetMs)
  }
  async connect(
    device = this.primary,
    token = this.server.rootToken,
    qrImage?: string,
    timeoutMs?: number,
    firstSyncBudgetMs?: number,
    observeFirstSync?: (elapsedMs: number) => void
  ): Promise<string> {
    const decoded = decodeAccessToken(token)
    const item =
      decoded.v === 2
        ? (await new V2Client(decoded, fixtureFetch).itemClient().items()).items.find(
            (one) => one.removed_at === null
          )?.id
        : undefined
    const client = AccessClient.fromToken(token, { fetch: fixtureFetch, item })
    await waitFor(
      'new group scope to become active',
      async () => {
        try {
          return (await client.connection()).status === 'active'
        } catch (error) {
          if ((error as { code?: string }).code === 'scope_updating') return false
          throw new Error('Fixture token is not available')
        }
      },
      timeoutMs ?? device.timeoutMs
    ).catch((error) => {
      throw device.failure('fixture token readiness', error)
    })
    const before = new Set(device.rows().map((one) => one.id))
    let settled = false
    try {
      let id: string
      try {
        id = await device.connect(token, qrImage, timeoutMs, firstSyncBudgetMs, observeFirstSync)
      } finally {
        // Even a failed activation can have saved a native connection. Own it for teardown.
        const owned = this.ids.get(device)!
        for (const row of device.rows())
          if (!before.has(row.id) && !owned.includes(row.id)) owned.push(row.id)
        device.captureTokenOwnership()
      }
      // The timed phone gate already has a receipt for the initial successful sync.
      if (firstSyncBudgetMs === undefined && !observeFirstSync) await device.syncNow(id)
      settled = true
      return id
    } finally {
      // Remove saved connections before the caller restores/reloads its window.
      // Keep the driver live so that caller's finally can still restore geometry.
      if (!settled) await this.resetDevice(device)
    }
  }
  async cycle(): Promise<void> {
    await settleSyncPeers(
      async () => (await this.client().manifest(null)).head_seq,
      [() => this.primary.syncNow(), ...(this.peer ? [() => this.peer!.syncNow()] : [])]
    )
  }
  async items(server = this.server): Promise<V2ManifestItem[]> {
    const result: V2ManifestItem[] = []
    let cursor: string | null = null
    do {
      const page = await this.client(server).manifest(cursor)
      result.push(...page.items)
      cursor = page.next
    } while (cursor)
    return result
  }
  async put(path: string, text: string, server = this.server): Promise<void> {
    const bytes = new TextEncoder().encode(text),
      sha = await sha256(bytes),
      client = this.client(server),
      prior = (await this.items(server)).find((one) => one.path === path)
    await client.putBlob(sha, bytes)
    await this.commit(
      [
        prior
          ? {
              op: 'modify',
              file_id: prior.file_id,
              base_version_id: prior.version_id,
              sha,
              size: bytes.length,
              mtime: Date.now(),
            }
          : { op: 'create', path, sha, size: bytes.length, mtime: Date.now() },
      ],
      server
    )
  }
  async commit(
    ops: (CommitOp | { op: 'mkdir'; path: string })[],
    server = this.server
  ): Promise<void> {
    // The engine sends mkdir on this endpoint, but commitRaw still declares only file operations.
    const result = await this.client(server).commitRaw(ops as CommitOp[], randomUUID())
    if (result.body.results.some((one) => one.status === 'rejected'))
      throw new Error('Remote fixture commit was rejected')
  }
  close(): Promise<void> {
    return (this.closing ??= this.closeOwned().finally(() => {
      if (onPhone()) this.primary.phaseMemory('phone case', 'after', true)
    }))
  }
  private async resetDevice(device: SyncDriver): Promise<void> {
    try {
      await device.resetTokenState()
      device.assertTokenStateReset()
    } catch (error) {
      try {
        await device.forceResetTokenState()
        device.assertTokenStateReset()
        console.warn(
          'Live sync polite cleanup failed; guarded pool reset succeeded:',
          cleanupReason(error)
        )
      } catch (fallback) {
        throw new AggregateError(
          [error, fallback],
          'Polite cleanup and guarded pool reset both failed: ' +
            cleanupReason(error) +
            '; guarded reset: ' +
            cleanupReason(fallback)
        )
      }
    }
  }
  private async closeOwned(): Promise<void> {
    const failures: unknown[] = []
    // Keep the reload verdict while allowing all owned fixture cleanup to finish.
    if (onPhone()) {
      try {
        endPhoneCase()
      } catch (error) {
        failures.push(error)
      }
    }
    for (const device of this.saved.keys()) device.retire()
    for (const [device, saved] of [...this.saved].reverse()) {
      let reset = false
      try {
        await this.resetDevice(device)
        reset = true
      } catch (error) {
        failures.push(error)
      }
      try {
        // Fixture files are the only notes this case owns. Reset itself never touches files.
        // A failed reset can still own writers or retained recovery bytes. Removing
        // their source tree would create more destructive intent on the next run.
        if (reset) await device.removeTree([this.root], true)
      } catch (error) {
        failures.push(error)
      }
      try {
        device.run(
          `if(${JSON.stringify(saved.ignore)}===null){if(await app.vault.adapter.exists('.abele-sync-ignore'))await app.vault.adapter.remove('.abele-sync-ignore')}else await app.vault.adapter.write('.abele-sync-ignore',${JSON.stringify(saved.ignore)});await (${restoreSyncActiveFile.toString()})(app,${JSON.stringify(saved.file)},${onPhone()});app.setting.close();return true`,
          true
        )
      } catch (error) {
        failures.push(error)
      } finally {
        try {
          if (!onPhone())
            device.run(
              `for(const key of ['hidden','visibilityState']){const prior=window.__abeleSyncVisibility?.[key];if(prior)Object.defineProperty(document,key,prior);else delete document[key]}delete window.__abeleSyncVisibility;document.dispatchEvent(new Event('visibilitychange'));return true`,
              true
            )
        } catch (error) {
          failures.push(error)
        }
      }
    }
    this.saved.clear()
    for (const stop of this.reverses.splice(0))
      try {
        await stop()
      } catch (error) {
        failures.push(error)
      }
    for (const server of this.servers.splice(0))
      try {
        await server.kill()
      } catch (error) {
        failures.push(error)
      }
    if (this.work) rmSync(this.work, { recursive: true, force: true })
    if (failures.length)
      throw new AggregateError(
        failures,
        'Live sync fixture cleanup failed: ' + failures.map((one) => cleanupReason(one)).join('; ')
      )
  }
}
