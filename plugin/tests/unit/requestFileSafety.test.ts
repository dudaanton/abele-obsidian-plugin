import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { NodeClient, MemoryClientStore } from '@abele/node-client'
import { NodeClientStore } from '@/node/NodeClientStore'
import { NodeDocumentSource } from '@/node/NodeFilesModel'
import { NodeRequestFiles } from '@/requests/nodeFiles'

const identity = {
  nodeId: 'sample-node',
  registrationId: 'sample-registration',
  projectId: 'sample-project',
}
const path = 'http-client.env.json'
const base = {
  contentId: 'a'.repeat(64),
  text: '{"dev":{"token":"sample-token","password":"sample-password"}}',
}
const next = '{"dev":{"token":"${abele_key:sample-key}","password":"sample-password"}}'

it('keeps the complete previous snapshot when refresh fails after reading a moved secret', async () => {
  const { FileCollections } = await import('@/requests/FileCollections')
  let current = { ...base }
  let failPrivate = false
  const writeSensitive = vi.fn(async (_path, _base, text: string) => {
    current = { text, contentId: 'b'.repeat(64) }
    failPrivate = true
  })
  const files = new FileCollections({
    list: async () => ['sample.http', path, 'http-client.private.env.json'],
    read: async (file) => {
      if (file === path) return { ...current }
      if (file === 'http-client.private.env.json') {
        if (failPrivate)
          throw Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
        return { text: '{"dev":{"base":"https://example.test"}}', contentId: 'private-base' }
      }
      return {
        text: failPrivate ? 'GET https://example.test/changed' : 'GET https://example.test',
        contentId: failPrivate ? 'request-changed' : 'request-base',
      }
    },
    write: async () => {},
    writeSensitive,
    watch: async () => () => {},
  })
  await files.refresh()
  const environment = files.environments[0]
  const collections = files.collections
  const request = collections[0].requests[0]
  const put = vi.fn(async () => 'sample-key')
  await expect(files.moveSecret(environment.id, 'token', put)).rejects.toThrow(/refresh failed/)
  expect(files.text(path)).toBe(base.text)
  expect(files.text('sample.http')).toBe('GET https://example.test')
  expect(files.collections).toBe(collections)
  expect(files.get(request.id)).toBe(request)
  expect(files.environments[0]).toBe(environment)
  await expect(files.moveSecret(environment.id, 'token', put)).rejects.toThrow(/file changed/)
  expect(put).toHaveBeenCalledExactlyOnceWith('token', 'sample-token')
  expect(writeSensitive).toHaveBeenCalledOnce()
  failPrivate = false
  await files.refresh()
  expect(files.text(path)).toBe(current.text)
  expect(files.environments[0].exposed.some((entry) => entry.key === 'token')).toBe(false)
})

it('refreshes each discovery query independently after a stale revision', async () => {
  const attempts = new Map<string, number>()
  const search = vi.fn(async ({ query }: { query: string }) => {
    const attempt = attempts.get(query) ?? 0
    attempts.set(query, attempt + 1)
    if (!attempt) throw Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
    return { entries: [], cursor: null }
  })
  const client = {
    connected: true,
    repository: {
      worktrees: async () => ({ entries: [{ kind: 'root', worktree_id: 'sample-copy' }] }),
      observe: async () => ({ revision: 'sample-revision' }),
      search,
    },
  } as unknown as NodeClient
  await expect(new NodeRequestFiles(client, identity, async () => {}).list()).resolves.toEqual([])
  expect(search).toHaveBeenCalledTimes(10)
})

it('preserves a sensitive save failure when the following refresh also fails', async () => {
  const { FileCollections } = await import('@/requests/FileCollections')
  const failure = Object.assign(new Error('write outcome unknown'), { code: 'disconnected' })
  const writeSensitive = vi.fn(async () => {
    throw failure
  })
  const files = new FileCollections({
    list: async () => ['sample.http', path],
    read: async (file) =>
      file === path ? base : { text: 'GET https://example.test', contentId: 'b'.repeat(64) },
    write: async () => {},
    writeSensitive,
    watch: async () => () => {},
  })
  await files.refresh()
  vi.spyOn(files, 'refresh').mockRejectedValue(new Error('stale_revision'))
  await expect(
    files.moveSecret(files.environments[0].id, 'token', async () => 'sample-key')
  ).rejects.toBe(failure)
  expect(writeSensitive).toHaveBeenCalledOnce()
})

it('identifies the failed repository read RPC and revision without including file contents', async () => {
  const client = {
    repository: {
      observe: async () => ({ revision: 'sample-revision' }),
      blob: async () => {
        throw Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
      },
    },
  } as unknown as NodeClient
  await expect(
    new NodeDocumentSource(client, 'sample-copy', true).read(path)
  ).rejects.toMatchObject({
    code: 'stale_revision',
    message: expect.stringMatching(/repository\.v1\.blob.*sample-revision.*stale_revision/),
  })
})

it('reports an exhausted discovery read with its RPC and revision', async () => {
  const search = vi.fn(async () => {
    throw Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
  })
  const client = {
    connected: true,
    repository: {
      worktrees: async () => ({ entries: [{ kind: 'root', worktree_id: 'sample-copy' }] }),
      observe: async () => ({ revision: 'sample-revision' }),
      search,
    },
  } as unknown as NodeClient
  await expect(new NodeRequestFiles(client, identity, async () => {}).list()).rejects.toMatchObject(
    {
      code: 'stale_revision',
      message: expect.stringMatching(/repository\.v1\.search.*sample-revision.*stale_revision/),
    }
  )
  expect(search).toHaveBeenCalledTimes(3)
})

it.each(['write', 'mutation_result'])(
  'retains the sensitive operation identity after a stale %s RPC',
  async (method) => {
    const target = {
      url: 'ws://127.0.0.1:7777/channel',
      profile: 'local-token-v1' as const,
      token: 'a'.repeat(64),
    }
    const durable = new NodeClient(target, new MemoryClientStore())
    durable.repository.worktrees = vi.fn(async () => ({
      entries: [{ kind: 'root', worktree_id: 'sample-copy' }],
      cursor: null,
    })) as typeof durable.repository.worktrees
    const transient = new NodeClient(target, new MemoryClientStore())
    transient.connect = vi.fn(async () => {})
    transient.disconnect = vi.fn(async () => {})
    const stale = () => {
      throw Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
    }
    const operationIds: string[] = []
    transient.repository.write = vi.fn(async (_params, operationId) => {
      operationIds.push(operationId!)
      if (method === 'write') stale()
      return { operation_id: operationId! }
    })
    transient.repository.mutationResult = vi.fn(async () => stale())
    const files = new NodeRequestFiles(
      durable,
      identity,
      async () => {},
      undefined,
      () => transient
    )
    const source = new NodeDocumentSource(transient, 'sample-copy', true)
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(files.writeSensitive(path, base, next)).rejects.toMatchObject({
        code: 'stale_revision',
        message: expect.stringContaining(`repository.v1.${method}`),
      })
      expect((await source.draft(path))?.pending?.operationId).toBe(operationIds[0])
    }
    expect(new Set(operationIds).size).toBe(1)
    expect(transient.disconnect).toHaveBeenCalledTimes(2)
    expect(await durable.store.transaction((state) => JSON.stringify(state))).not.toContain(
      'sample-token'
    )
  }
)

it.each(['pending', 'conflict', 'saved'])(
  'keeps every secret out of IndexedDB for a %s sensitive write',
  async (outcome) => {
    const store = new NodeClientStore('sensitive-' + crypto.randomUUID(), new IDBFactory())
    const target = {
      url: 'ws://127.0.0.1:7777/channel',
      profile: 'local-token-v1' as const,
      token: 'a'.repeat(64),
    }
    const durable = new NodeClient(target, store)
    durable.repository.worktrees = vi.fn(async () => ({
      entries: [{ kind: 'root', worktree_id: 'sample-copy' }],
      cursor: null,
    })) as typeof durable.repository.worktrees
    await store.transaction((state) => {
      state.node_id = 'sample-node'
      state.installation_id = 'sample-installation'
    })
    const memory = new MemoryClientStore()
    await memory.transaction((state) => {
      state.node_id = 'sample-node'
      state.installation_id = 'sample-installation'
    })
    const transient = new NodeClient(target, memory)
    transient.connect = vi.fn(async () => {})
    transient.disconnect = vi.fn(async () => {})
    if (outcome !== 'pending') {
      Object.defineProperty(transient, 'connected', { get: () => true })
      transient.repository.write = vi.fn(async (params, operation_id) => {
        await memory.transaction((state) => {
          state.results[operation_id!] = {
            result: {
              operation_id,
              worktree_id: 'sample-copy',
              path,
              state: outcome,
              expected_content_id: params.expected_content_id,
              predecessor_content_id: base.contentId,
              content_id: 'b'.repeat(64),
              recovery_path: null,
            },
          }
        })
        return { operation_id: operation_id! }
      })
    }
    const files = new NodeRequestFiles(
      durable,
      identity,
      async () => {},
      undefined,
      () => transient
    )
    try {
      const write = files.write(path, base, next)
      if (outcome === 'saved') await write
      else await expect(write).rejects.toThrow(/conflicted|pending/)
      const persisted = await store.transaction((state) => JSON.stringify(state))
      expect(persisted).not.toContain('sample-token')
      expect(persisted).not.toContain('sample-password')
      expect(await new NodeDocumentSource(durable, 'sample-copy', true).draft(path)).toBeUndefined()
      expect(transient.disconnect).toHaveBeenCalledOnce()
      if (outcome === 'pending') {
        expect(await files.resolved(path)).toBe(false)
        const operation = (await transient.pending())[0]
        expect(operation.params).toMatchObject({ text: next, expected_content_id: base.contentId })
        await expect(files.writeSensitive(path, base, next)).rejects.toThrow(/previous secret move/)
        expect((await transient.pending()).map((entry) => entry.operation_id)).toEqual([
          operation.operation_id,
        ])
        expect(transient.disconnect).toHaveBeenCalledTimes(2)
      }
    } finally {
      store.close()
    }
  }
)

it.each(['save', 'discard'])(
  'requires an explicit source editor %s to settle a retained request conflict',
  async (action) => {
    const client = new NodeClient(
      { url: 'ws://127.0.0.1:7777/channel', profile: 'local-token-v1', token: 'a'.repeat(64) },
      new MemoryClientStore()
    )
    client.repository.worktrees = vi.fn(async () => ({
      entries: [{ kind: 'root', worktree_id: 'sample-copy' }],
      cursor: null,
    })) as typeof client.repository.worktrees
    await client.store.transaction((state) => {
      state.node_id = 'sample-node'
      state.installation_id = 'sample-installation'
    })
    const files = new NodeRequestFiles(client, identity, async () => {})
    files.open = vi.fn(async () => {})
    const doc = { contentId: base.contentId, text: 'GET https://example.test' }
    await expect(
      files.conflict('sample.http', doc, 'GET https://example.test/new')
    ).rejects.toThrow(/pending/)
    expect(await files.resolved('sample.http')).toBe(false)
    const source = new NodeDocumentSource(client, 'sample-copy', true)
    await client.store.transaction((state) => {
      const drafts = (
        state as unknown as {
          fileDrafts: Record<string, { status: string; revision: string; pending?: unknown }>
        }
      ).fileDrafts
      const draft = Object.values(drafts)[0]
      draft.status = 'draft'
      draft.revision = crypto.randomUUID()
      delete draft.pending
    })
    expect(await files.resolved('sample.http')).toBe(false)
    await source.draft('sample.http')
    if (action === 'discard') await source.discard('sample.http')
    else
      await client.store.transaction((state) => {
        const drafts = (
          state as unknown as { fileDrafts: Record<string, { status: string; revision: string }> }
        ).fileDrafts
        const draft = Object.values(drafts)[0]
        draft.status = 'saved'
        draft.revision = crypto.randomUUID()
      })
    expect(files.retained('sample.http')).toBe(true)
    expect(await files.resolved('sample.http')).toBe(true)
    expect(files.retained('sample.http')).toBe(false)
    expect(await files.resolved('sample.http')).toBe(false)
  }
)

it.each([
  ['sample.http', '@token = sample-token\nGET https://example.test'],
  ['sample.http', 'GET https://example.test\nAuthorization: Bearer sample-token'],
  [
    'sample.bru',
    'get {\n  url: https://example.test\n}\nheaders {\n  Authorization: Bearer sample-token\n}',
  ],
  ['sample.http', 'GET https://example.test\n# Authorization: Bearer sample-secret'],
])('isolates existing literal secrets in %s request files too', async (path, text) => {
  const files = new NodeRequestFiles({} as NodeClient, identity, async () => {})
  const sensitive = vi.spyOn(files, 'writeSensitive').mockRejectedValue(new Error('memory-only'))
  await expect(files.write(path, { text, contentId: base.contentId }, text + '\n')).rejects.toThrow(
    'memory-only'
  )
  expect(sensitive).toHaveBeenCalledOnce()
})

it('retries a sensitive conflict from refreshed source without creating another stored key', async () => {
  const { FileCollections } = await import('@/requests/FileCollections')
  const target = {
    url: 'ws://127.0.0.1:7777/channel',
    profile: 'local-token-v1' as const,
    token: 'a'.repeat(64),
  }
  const durable = new NodeClient(target, new MemoryClientStore())
  durable.repository.worktrees = vi.fn(async () => ({
    entries: [{ kind: 'root', worktree_id: 'sample-copy' }],
    cursor: null,
  })) as typeof durable.repository.worktrees
  const memory = new MemoryClientStore()
  const transient = new NodeClient(target, memory)
  transient.connect = vi.fn(async () => {})
  transient.disconnect = vi.fn(async () => {})
  Object.defineProperty(transient, 'connected', { get: () => true })
  let current = { ...base }
  let first = true
  const writes: { expected_content_id: string | null; text: string }[] = []
  transient.repository.write = vi.fn(async (params, operation_id) => {
    writes.push(params)
    if (first) {
      current = {
        contentId: 'b'.repeat(64),
        text: JSON.stringify({
          dev: {
            token: 'sample-token',
            password: 'sample-password',
            base: 'https://example.test/changed',
          },
        }),
      }
      first = false
    }
    const state = params.expected_content_id === current.contentId ? 'saved' : 'conflict'
    const predecessor = current.contentId
    if (state === 'saved') current = { text: params.text, contentId: 'c'.repeat(64) }
    await memory.transaction((store) => {
      store.results[operation_id!] = {
        result: {
          operation_id,
          worktree_id: 'sample-copy',
          path,
          state,
          expected_content_id: params.expected_content_id,
          predecessor_content_id: predecessor,
          content_id: current.contentId,
          recovery_path: null,
        },
      }
    })
    return { operation_id: operation_id! }
  })
  const port = new NodeRequestFiles(
    durable,
    identity,
    async () => {},
    undefined,
    () => transient
  )
  port.list = async () => ['sample.http', path]
  port.read = async (file) =>
    file === path ? { ...current } : { contentId: 'd'.repeat(64), text: 'GET https://example.test' }
  const files = new FileCollections(port)
  const put = vi.fn(async () => 'sample-key')
  await files.refresh()
  const id = files.environments[0].id
  await expect(files.moveSecret(id, 'token', put)).rejects.toThrow(/conflicted/)
  await files.moveSecret(id, 'token', put)
  expect(put).toHaveBeenCalledOnce()
  expect(writes).toHaveLength(2)
  expect(writes[1].expected_content_id).toBe('b'.repeat(64))
  expect(JSON.parse(current.text).dev).toEqual({
    token: '${abele_key:sample-key}',
    password: 'sample-password',
    base: 'https://example.test/changed',
  })
  expect(await durable.store.transaction((state) => JSON.stringify(state))).not.toContain(
    'sample-token'
  )
  expect(transient.disconnect).toHaveBeenCalledTimes(2)
})

/** A file's last write as the plugin unloads: the shared client closes right after the call. */
async function unloading(state: 'saved' | 'conflict') {
  const target = {
    url: 'ws://127.0.0.1:7777/channel',
    profile: 'local-token-v1' as const,
    token: 'a'.repeat(64),
  }
  const durable = new NodeClient(target, new MemoryClientStore())
  durable.repository.worktrees = vi.fn(async () => ({
    entries: [{ kind: 'root', worktree_id: 'sample-copy' }],
    cursor: null,
  })) as typeof durable.repository.worktrees
  const memory = new MemoryClientStore()
  const transient = new NodeClient(target, memory)
  transient.connect = vi.fn(async () => {})
  transient.disconnect = vi.fn(async () => {})
  Object.defineProperty(transient, 'connected', { get: () => true })
  transient.repository.write = vi.fn(async (params, operation_id) => {
    await memory.transaction((store) => {
      store.results[operation_id!] = {
        result: {
          operation_id,
          worktree_id: 'sample-copy',
          path: 'sample.http',
          state,
          expected_content_id: params.expected_content_id,
          predecessor_content_id: params.expected_content_id,
          content_id: 'b'.repeat(64),
          recovery_path: null,
        },
      }
    })
    return { operation_id: operation_id! }
  })
  let open = true
  const connect = vi.fn(async () => {
    if (!open) throw new Error('A service was made after the unload')
  })
  const files = new NodeRequestFiles(durable, identity, connect, undefined, () => {
    if (!open) throw new Error('A service was made after the unload')
    return transient
  })
  await files.ready()
  const before = { contentId: base.contentId, text: 'GET https://example.test/first' }
  const written = files.writeLast('sample.http', before, 'GET https://example.test/last')
  open = false
  return { written, transient, connect }
}

it('writes a last edit over a connection of its own, opened before the shared one closes', async () => {
  const { written, transient, connect } = await unloading('saved')
  await written
  expect(transient.repository.write).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      path: 'sample.http',
      expected_content_id: base.contentId,
      text: 'GET https://example.test/last',
    }),
    expect.any(String)
  )
  expect(connect).toHaveBeenCalledOnce()
  expect(transient.disconnect).toHaveBeenCalledOnce()
})

it('leaves a file changed meanwhile as it is when the last edit reaches it', async () => {
  const { written, transient } = await unloading('conflict')
  await expect(written).rejects.toThrow()
  expect(transient.repository.write).toHaveBeenCalledOnce()
  expect(transient.disconnect).toHaveBeenCalledOnce()
})
