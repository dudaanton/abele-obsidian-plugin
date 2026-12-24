import { vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { sha256 } from '@abele/sync-sdk/core'
import type { ChangeItem } from '@abele/sync-sdk/protocol'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { tokenOffloadConnection } from '@/sync/tokenOffloadConnection'
import { TokenOffloadCoordinator } from '@/sync/tokenOffloadCoordinator'
import { PathCoordinator } from '@/sync/pathCoordinator'
import { RuntimeFence } from '@/sync/external/recovery'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import type { ExternalDocument } from '@/sync/external/records'
import { buildFakeVault } from './fakeVault'

export const LEDGER = 'sample-ledger'
type ServerFile = {
  fileId: string
  versionId: string
  path: string
  content: string
  seq: number
}
const encode = (text: string) => new TextEncoder().encode(text)

/** One connection over a fake vault and a fake server, which can die at any durable step.
 * After it dies nothing more reaches the ledger until `restart` opens it again. */
export async function offloadHarness(paths: string[]) {
  const app = buildFakeVault(paths.map((path) => ({ path, content: 'content of ' + path })))
  Object.assign(app.workspace, { iterateAllLeaves: () => {} })
  const factory = new IDBFactory()
  const server = new Map<string, ServerFile>()
  let seq = 1
  const downloads: string[] = []
  const hydratedIdentity = vi.fn<(path: string) => void>()
  let dead: ((document: ExternalDocument) => 'before' | 'after' | null) | 'dead' | null = null
  let state!: IndexedDbStateStore
  let fence!: RuntimeFence
  let port!: Awaited<ReturnType<typeof tokenOffloadConnection>>
  let manager!: TokenOffloadCoordinator
  const wire = async (file: ServerFile): Promise<ChangeItem> => ({
    seq: file.seq,
    file_id: file.fileId,
    version_id: file.versionId,
    op: 'edit',
    path: file.path,
    sha: await sha256(encode(file.content)),
    size: encode(file.content).length,
    mtime: 1000 * file.seq,
    kind: 'attachment',
    actor: { kind: 'system', id: 'sample', name: 'Sample' },
    at: '',
  })
  const client = {
    verifyExternalFile: async (
      id: string,
      request: { version_id: string; path: string; sha: string; size: number }
    ) => {
      const file = server.get(id)
      if (!file || file.versionId !== request.version_id)
        throw Object.assign(new Error('changed'), { code: 'version-changed' })
      return { file_id: id, ...request, verified: true as const }
    },
    versionBytes: async (id: string) => {
      const file = server.get(id)
      if (!file) throw new Error('No such sample file')
      downloads.push(file.path)
      return encode(file.content)
    },
  }
  const open = async () => {
    state = await IndexedDbStateStore.open(factory, LEDGER)
    const commit = state.commitExternalPhase.bind(state)
    vi.spyOn(state, 'commitExternalPhase').mockImplementation(async (batch) => {
      if (dead === 'dead') throw new Error('The app is gone')
      const next = JSON.parse(batch.next) as ExternalDocument
      const moment = dead?.(next)
      if (moment) dead = 'dead'
      if (moment === 'before') throw new Error('The app is gone')
      const result = await commit(batch)
      if (moment === 'after') throw new Error('The app is gone')
      return result
    })
    fence = new RuntimeFence(app, LEDGER, () => true)
    fence.activate()
    manager = new TokenOffloadCoordinator(new PathCoordinator())
    port = await tokenOffloadConnection({
      app: app as never,
      factory,
      state,
      ledgerId: LEDGER,
      binding: {
        endpoint: 'https://sync.example',
        vaultId: 'space',
        mode: 'token',
        principalId: 'token',
        principalType: 'token',
        grantId: null,
        generation: 1,
        credentialAssociation: 'slot',
      },
      fence,
      fs: new ObsidianFileSystem(app as never),
      manager,
      scriptsFolder: () => 'Scripts',
      client: () => client as never,
      sync: async () => {},
      retryNotSynced: async () => {},
      includes: () => true,
      capture: async () => {},
      rememberIdentity: () => {},
      hydratedIdentity,
    })
  }
  const close = () => {
    port.close()
    fence.release()
    state.close()
  }
  await open()
  for (const [index, path] of paths.entries()) {
    const file = {
      fileId: 'file-' + index,
      versionId: 'version-1-' + index,
      path,
      content: 'content of ' + path,
      seq: 1,
    }
    server.set(file.fileId, file)
    const item = await wire(file)
    await state.put({
      path,
      wirePath: path,
      fileId: file.fileId,
      versionId: file.versionId,
      sha: item.sha!,
      size: item.size,
      mtime: item.mtime,
    })
  }
  return {
    app,
    server,
    downloads,
    hydratedIdentity,
    get port() {
      return port
    },
    get state() {
      return state
    },
    get manager() {
      return manager
    },
    document: async () => JSON.parse((await state.getExternalState())!) as ExternalDocument,
    dieWhen: (at: typeof dead) => {
      dead = at
    },
    /** Another device published this file. The engine advances the head it knows. */
    remoteEdit: async (id: string, content: string, path = server.get(id)!.path) => {
      const file = { ...server.get(id)!, content, path, seq: ++seq, versionId: 'version-' + seq }
      server.set(id, file)
    },
    /** The feed as the running engine sees it: returns what stays for ordinary sync. */
    pull: async (id: string) => {
      const item = await wire(server.get(id)!)
      const feed = port.client({
        changes: async () => ({ items: [item], next_since: item.seq, head_seq: item.seq }),
      } as never)
      return (await feed.changes(0)).items
    },
    restart: async (recover = true) => {
      close()
      dead = null
      await open()
      if (recover) await port.recover()
    },
    close,
  }
}
