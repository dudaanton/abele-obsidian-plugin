import { describe, it, expect, vi } from 'vitest'
import {
  ContentChunkSchema,
  RepositoryComparisonSchema,
  RepositoryHistoryPageSchema,
  RepositoryBlameSchema,
  FilePageSchema,
  RepositoryMutationResultSchema,
  RepositorySearchPageSchema,
} from '@abele/node-protocol'
import * as protocol from '@abele/node-protocol'
import { NodeClient, MemoryClientStore } from '@abele/node-client'
import { createNodeAgentTools } from '@/ai/tools/node/agent'
import { nodeMutationKey } from '@/ai/tools/node/mutations'
import { digest, hash, project, workspace, setup, setupGit } from '../helpers/nodeAgentFixture'

describe('Obsidian chat node tools', () => {
  it.each([false, true])('counts folder read and edit RPCs with exact files %s', async (exact) => {
    const { call, client, repository } = setupGit()
    Object.assign(client, {
      describe: vi.fn(async () => ({
        capabilities: {
          capabilities: exact
            ? {
                repository_exact_file_v1: {
                  status: 'supported',
                  evidence: 'sample node capability',
                },
              }
            : {},
        },
      })),
    })
    const worktree = vi.fn(async () => ({
      project_id: project.project_id,
      worktree_id: 'sample-tree',
      identity: { canonical_path: '/sample' },
    }))
    const currentFile = vi.fn(async () => ({
      path: 'sample.txt',
      size: 3,
      content_id: hash,
      base64: 'b2xk',
    }))
    const write = vi.fn(async () => ({ operation_id: 'sample-git-write' }))
    const mutationResult = vi.fn(async () =>
      RepositoryMutationResultSchema.parse({
        operation_id: 'sample-git-write',
        worktree_id: 'sample-tree',
        path: 'sample.txt',
        expected_content_id: hash,
        predecessor_content_id: hash,
        content_id: digest('new'),
        state: 'saved',
        recovery_path: null,
      })
    )
    Object.assign(repository, { worktree, currentFile, write, mutationResult })
    const rpc = {
      project: client.getProject,
      worktrees: repository.worktrees,
      observe: repository.observe,
      blob: repository.blob,
      content: repository.content,
      worktree,
      currentFile,
      write,
      mutationResult,
    }
    const trace = () =>
      Object.entries(rpc)
        .flatMap(([name, mock]) => mock.mock.invocationCallOrder.map((order) => ({ name, order })))
        .sort((a, b) => a.order - b.order)
        .map(({ name }) => name)
    await call('node_read', { path: '/sample/sample.txt' })
    if (exact)
      expect(worktree).toHaveBeenCalledExactlyOnceWith({
        project_id: project.project_id,
        worktree_id: 'sample-tree',
      })
    expect(trace()).toEqual(
      exact
        ? ['worktree', 'currentFile']
        : [
            'project',
            'worktrees',
            'project',
            'worktrees',
            'worktrees',
            'observe',
            'blob',
            'content',
          ]
    )
    Object.values(rpc).forEach((mock) => mock.mockClear())
    const edited = await call('node_edit', {
      path: 'sample.txt',
      expected_content_id: hash,
      old_text: 'old',
      new_text: 'new',
    })
    expect(edited.details).toMatchObject({ state: 'saved' })
    expect(trace()).toEqual(
      exact
        ? ['worktree', 'write', 'mutationResult']
        : [
            'project',
            'worktrees',
            'project',
            'worktrees',
            'observe',
            'blob',
            'content',
            'write',
            'mutationResult',
          ]
    )
  })
  it.each(['node_ls', 'node_search'])(
    '%s discards partial pages and reobserves once after an invalidation',
    async (name) => {
      const { call, repository, revision } = setupGit()
      const next = { ...revision, observation_id: 'sample-next-observation' }
      repository.observe
        .mockResolvedValueOnce({ revision, atomic: false })
        .mockResolvedValue({ revision: next, atomic: false })
      const readPage = vi
        .fn()
        .mockResolvedValueOnce({
          entries: [{ path: 'old.txt' }],
          cursor: 'sample-cursor',
          incomplete: false,
          omissions: [],
        })
        .mockRejectedValueOnce(
          Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
        )
        .mockResolvedValueOnce({
          entries: [{ path: 'current.txt' }],
          cursor: null,
          incomplete: false,
          omissions: [],
        })
      Object.assign(repository, { [name === 'node_ls' ? 'tree' : 'search']: readPage })
      const result = await call(name, { query: 'sample' })
      expect(JSON.parse(result.content[0].text).entries).toEqual([{ path: 'current.txt' }])
      expect(readPage.mock.calls.map(([p]) => [p.revision, p.cursor])).toEqual([
        [revision, undefined],
        [revision, 'sample-cursor'],
        [next, undefined],
      ])
    }
  )
  it.each(['node_ls', 'node_search'])(
    '%s bounds recovery and never recaptures an explicit ref',
    async (name) => {
      const { call, repository } = setupGit()
      const stale = Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
      const readPage = vi.fn().mockRejectedValue(stale)
      Object.assign(repository, { [name === 'node_ls' ? 'tree' : 'search']: readPage })
      await expect(call(name, { query: 'sample' })).rejects.toBe(stale)
      expect(readPage).toHaveBeenCalledTimes(2)
      readPage.mockClear()
      await expect(call(name, { query: 'sample', ref: 'sample-branch' })).rejects.toBe(stale)
      expect(readPage).toHaveBeenCalledOnce()
    }
  )
  it('reobserves a current file once when invalidation races its blob read', async () => {
    const { call, repository, revision } = setupGit()
    const next = { ...revision, observation_id: 'sample-next-observation' }
    repository.observe
      .mockResolvedValueOnce({ revision, atomic: false })
      .mockResolvedValue({ revision: next, atomic: false })
    repository.blob.mockRejectedValueOnce(
      Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
    )
    expect((await call('node_read', { path: 'sample.txt' })).content[0].text).toContain(hash)
    expect(repository.blob).toHaveBeenNthCalledWith(1, {
      worktree_id: 'sample-tree',
      revision,
      path: 'sample.txt',
    })
    expect(repository.blob).toHaveBeenNthCalledWith(2, {
      worktree_id: 'sample-tree',
      revision: next,
      path: 'sample.txt',
    })
  })
  it.each([undefined, 'sample-branch'])('bounds stale file recovery for ref %s', async (ref) => {
    const { call, repository } = setupGit()
    const stale = Object.assign(new Error('stale_revision'), { code: 'stale_revision' })
    repository.blob.mockRejectedValue(stale)
    await expect(call('node_read', { path: 'sample.txt', ref })).rejects.toBe(stale)
    expect(repository.blob).toHaveBeenCalledTimes(ref ? 1 : 2)
  })
  it.each([
    ['0.4.69', 'unsafe_path'],
    ['0.4.70', 'unsafe_path'],
    ['0.4.71', 'not_found'],
    ['0.4.72', 'not_found'],
  ])('reads an explicit ignored path on node %s', async (_version, code) => {
    const f = setupGit()
    const observe = f.repository.observe.getMockImplementation()!
    let expanded = false
    f.repository.observe.mockImplementation(async (params) => {
      expanded = params.include_ignored === true
      return observe(params)
    })
    const blob = f.repository.blob.getMockImplementation()!
    f.repository.blob.mockImplementation(async (params) => {
      if (!expanded) throw Object.assign(new Error('Path excluded by folder policy'), { code })
      return blob(params)
    })
    await f.call('node_read', { path: 'generated/sample.ts' })
    expect(f.repository.observe.mock.calls.map(([p]) => p.include_ignored)).toEqual([
      undefined,
      true,
    ])
  })
  it.each(['unsafe_path', 'not_found'])(
    'lists an explicit ignored directory after %s',
    async (code) => {
      const f = setupGit()
      const page = { entries: [], cursor: null, incomplete: false, omissions: [] }
      const tree = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('Path excluded by folder policy'), { code }))
        .mockResolvedValue(page)
      Object.assign(f.repository, { tree })
      await f.call('node_ls', { path: 'generated' })
      expect(tree).toHaveBeenCalledTimes(2)
      expect(f.repository.observe.mock.calls.map(([p]) => p.include_ignored)).toEqual([
        undefined,
        true,
      ])
    }
  )
  it.each(['node_read', 'node_ls'])(
    '%s retries a missing explicit path once and preserves not_found',
    async (name) => {
      const f = setupGit()
      const missing = Object.assign(new Error('Missing path'), { code: 'not_found' })
      f.repository.blob.mockRejectedValue(missing)
      Object.assign(f.repository, { tree: vi.fn().mockRejectedValue(missing) })
      await expect(f.call(name, { path: 'missing/sample.ts' })).rejects.toBe(missing)
      expect(f.repository.observe.mock.calls.map(([p]) => p.include_ignored)).toEqual([
        undefined,
        true,
      ])
    }
  )
  it('does not expand a search after a visibility failure', async () => {
    const f = setupGit()
    const missing = Object.assign(new Error('Missing path'), { code: 'not_found' })
    Object.assign(f.repository, { search: vi.fn().mockRejectedValue(missing) })
    await expect(f.call('node_search', { query: 'sample' })).rejects.toBe(missing)
    expect(f.repository.observe).toHaveBeenCalledOnce()
    expect(f.repository.observe).toHaveBeenCalledWith({ worktree_id: 'sample-tree' })
  })
  it.each(['node_read', 'node_ls', 'node_search'])(
    '%s falls back when an explicit ignored scan exceeds the limit',
    async (name) => {
      const f = setupGit()
      const observe = f.repository.observe.getMockImplementation()!
      f.repository.observe.mockImplementation(async (params) => {
        if (params.include_ignored)
          throw Object.assign(new Error('scan_limit'), { code: 'scan_limit' })
        return observe(params)
      })
      Object.assign(f.repository, {
        tree: vi.fn(async () => ({ entries: [], cursor: null, incomplete: false, omissions: [] })),
        search: vi.fn(async () => ({
          entries: [],
          cursor: null,
          incomplete: false,
          omissions: [],
        })),
      })
      await f.call(name, { path: 'sample.txt', query: 'sample', include_ignored: true })
      expect(f.repository.observe.mock.calls.map(([p]) => p.include_ignored)).toEqual([
        true,
        undefined,
      ])
    }
  )
  it('names the ignored path when its expanded scan cannot finish', async () => {
    const f = setupGit()
    f.repository.blob.mockRejectedValue(
      Object.assign(new Error('Path is ignored'), { code: 'not_found' })
    )
    const observe = f.repository.observe.getMockImplementation()!
    f.repository.observe.mockImplementation(async (params) => {
      if (params.include_ignored)
        throw Object.assign(new Error('scan_limit'), { code: 'scan_limit' })
      return observe(params)
    })
    await expect(f.call('node_read', { path: 'generated/sample.ts' })).rejects.toThrow(
      /generated\/sample.ts.*ignored.*too big/
    )
  })
  it.each(['node_read', 'node_ls', 'node_search'])(
    '%s avoids ignored scans by default',
    async (name) => {
      const f = setupGit()
      const observe = f.repository.observe.getMockImplementation()!
      f.repository.observe.mockImplementation(async (params) => {
        if (params.include_ignored)
          throw Object.assign(new Error('scan_limit'), { code: 'scan_limit' })
        return observe(params)
      })
      const page = { entries: [], cursor: null, incomplete: false, omissions: [] }
      Object.assign(f.repository, {
        tree: vi.fn(async () => page),
        search: vi.fn(async () => page),
      })
      await f.call(name, { path: 'generated/sample.ts', query: 'sample' })
      expect(f.repository.observe).toHaveBeenCalledWith({
        worktree_id: 'sample-tree',
      })
    }
  )
  it('retries without the flag when an older node rejects observation parameters', async () => {
    const f = setupGit()
    f.repository.observe.mockRejectedValueOnce(
      Object.assign(new Error('Unknown field'), { code: 'invalid_params' })
    )
    await f.call('node_read', { path: 'sample.txt', include_ignored: true })
    expect(f.repository.observe.mock.calls).toEqual([
      [{ worktree_id: 'sample-tree', include_ignored: true }],
      [{ worktree_id: 'sample-tree' }],
    ])
  })
  it('does not retry permission failures or include ignored files in Git status', async () => {
    const f = setupGit()
    f.repository.observe.mockRejectedValueOnce(
      Object.assign(new Error('Denied'), { code: 'forbidden' })
    )
    await expect(f.call('node_read', { path: 'generated/sample.ts' })).rejects.toThrow('Denied')
    expect(f.repository.observe).toHaveBeenCalledOnce()
    f.repository.observe.mockClear()
    await f.call('node_git_status')
    expect(f.repository.observe).toHaveBeenCalledWith({ worktree_id: 'sample-tree' })
  })
  it('recovers a settled legacy removal receipt without resolving the deleted worktree', async () => {
    const f = setupGit()
    const remove = vi.fn()
    const retained = {
      request: {
        method: 'repository.v1.worktree.delete',
        params: {
          worktree_id: 'sample-tree',
          expected_head: '1'.repeat(40),
          expected_observation_id: 'sample-observation',
        },
      },
      result: {
        operation_id: 'sample-legacy-remove',
        state: 'deleted',
        worktree_id: 'sample-tree',
      },
    }
    Object.assign(f.client, {
      nodePath: { deleteWorktree: remove },
      operationResult: vi.fn(async (id: string) =>
        id === 'sample-legacy-remove' ? retained : undefined
      ),
    })
    f.repository.worktrees.mockResolvedValue({
      entries: [],
      cursor: null,
      incomplete: false,
      omissions: [],
    })
    const result = await f.call(
      'node_worktree_remove',
      {
        expected_head: '1'.repeat(40),
        expected_observation_id: 'sample-observation',
        operation_id: 'sample-legacy-remove',
      },
      true
    )
    expect(result.content[0].text).toContain('deleted')
    expect(f.repository.worktrees).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    await expect(
      f.call(
        'node_worktree_remove',
        {
          expected_head: '2'.repeat(40),
          expected_observation_id: 'sample-observation',
          operation_id: 'sample-legacy-remove',
        },
        true
      )
    ).rejects.toThrow(/not in folder/)
    expect(remove).not.toHaveBeenCalled()
  })
  it('never replaces an unresolved legacy commit with a newly scoped operation', async () => {
    const f = setupGit()
    f.session.permissionMode.value = 'allow-all'
    const commit = vi.fn()
    Object.assign(f.repository, { git: { commit } })
    await f.client.store.transaction((s) => {
      s.outbox.push({
        operation_id: 'sample-legacy',
        method: 'repository.v1.git.commit',
        params: {
          worktree_id: 'sample-tree',
          expected_head: '1'.repeat(40),
          message: 'Sample change',
        },
      })
    })
    await expect(
      f.call('node_git_commit', {
        operation_id: 'sample-legacy',
        expected_head: '1'.repeat(40),
        message: 'Sample change',
      })
    ).rejects.toThrow(/earlier request.*unresolved/i)
    expect(commit).not.toHaveBeenCalled()
  })
  it('commits without a preliminary approval in bypass while retaining folder trust checks', async () => {
    const f = setupGit()
    f.session.permissionMode.value = 'allow-all'
    const configuredProject = await f.client.getProject()
    Object.assign(f.client, {
      getProject: vi.fn(async () => ({ ...configuredProject, trust: 'trusted' })),
    })
    const commit = vi.fn(async () => ({ state: 'committed', commit: '2'.repeat(40) }))
    Object.assign(f.repository, { git: { commit } })
    await f.call('node_git_commit', {
      message: 'Fix sample parser',
      expected_head: '1'.repeat(40),
      operation_id: 'sample-bypass-commit',
    })
    expect(commit).toHaveBeenCalledOnce()
  })
  it('requires folder trust before a manager commit can execute project hooks', async () => {
    const f = setupGit()
    const commit = vi.fn(async () => ({ state: 'committed', commit: '2'.repeat(40) }))
    Object.assign(f.repository, { git: { commit } })
    await expect(
      f.call(
        'node_git_commit',
        {
          message: 'Fix sample parser',
          expected_head: '1'.repeat(40),
          operation_id: 'sample-commit',
        },
        true
      )
    ).rejects.toThrow(/trust/i)
    expect(commit).not.toHaveBeenCalled()
  })
  it('rechecks node approval after awaiting inherited read authority before issuing a request', async () => {
    const f = setupGit()
    f.session.overrides.value.nodeScope = [
      {
        kind: 'target',
        node_id: 'sample-node',
        project_id: project.project_id,
        target: { kind: 'worktree', worktree_id: 'other-tree' },
        access: 'read',
      },
    ]
    f.ledger.approve(f.session, { 'sample-node': 'sample-pin:0' })
    Object.assign(f.host, {
      childReadGuard: async () => async () => {
        f.session.overrides.value.nodeScope = []
      },
    })
    await expect(f.call('node_read', { path: 'sample.txt' })).rejects.toThrow(/revoked|approval/)
    expect(f.client.getProject).not.toHaveBeenCalled()
  })
  it('returns a retained removal receipt after the worktree disappeared without repeating deletion', async () => {
    const f = setupGit()
    const remove = vi.fn()
    Object.assign(f.client, {
      nodePath: { deleteWorktree: remove },
      operationResult: async () => ({
        request: {
          method: 'repository.v1.worktree.delete',
          params: {
            worktree_id: 'sample-tree',
            expected_head: '1'.repeat(40),
            expected_observation_id: 'sample-observation',
          },
        },
        result: { state: 'deleted', worktree_id: 'sample-tree' },
      }),
    })
    f.repository.worktrees.mockResolvedValue({
      entries: [],
      cursor: null,
      incomplete: false,
      omissions: [],
    })
    const result = await f.call(
      'node_worktree_remove',
      {
        expected_head: '1'.repeat(40),
        expected_observation_id: 'sample-observation',
        operation_id: 'sample-remove',
      },
      true
    )
    expect(result.content[0].text).toContain('deleted')
    expect(remove).not.toHaveBeenCalled()
  })
  it('reviews an inherited child target read-only and fences its retained bytes on revocation', async () => {
    const f = setupGit()
    f.session.overrides.value.nodeScope = [
      {
        kind: 'target',
        node_id: 'sample-node',
        project_id: project.project_id,
        target: { kind: 'worktree', worktree_id: 'other-tree' },
        access: 'run',
      },
    ]
    f.ledger.approve(f.session, { 'sample-node': 'sample-pin:0' })
    let revoked = false
    const childReadGuard = vi.fn(async () => async () => {
      if (revoked) throw new Error('Child read grant revoked')
    })
    Object.assign(f.host, { childReadGuard })
    expect((await f.call('node_read', { path: 'sample.txt' })).content[0].text).toContain('old')
    await expect(
      f.call('node_write', { path: 'sample.txt', text: 'new', expected_content_id: hash }, true)
    ).rejects.toThrow()
    f.repository.content.mockImplementationOnce(async () => {
      revoked = true
      return ContentChunkSchema.parse({ offset: 0, total: 3, base64: btoa('old') })
    })
    await expect(f.call('node_read', { path: 'sample.txt' })).rejects.toThrow(/revoked/)
  })
  it('withholds the rest of a long history page once inherited read access is revoked', async () => {
    const f = setupGit()
    f.session.overrides.value.nodeScope = [
      {
        kind: 'target',
        node_id: 'sample-node',
        project_id: project.project_id,
        target: { kind: 'worktree', worktree_id: 'other-tree' },
        access: 'read',
      },
    ]
    f.ledger.approve(f.session, { 'sample-node': 'sample-pin:0' })
    let revoked = false
    Object.assign(f.host, {
      childReadGuard: async () => async () => {
        if (revoked) throw new Error('Child read grant revoked')
      },
    })
    Object.assign(f.repository, {
      history: vi.fn(async () =>
        RepositoryHistoryPageSchema.parse({
          entries: Array.from({ length: 50 }, () => ({
            commit: '1'.repeat(40),
            parents: [],
            author: 'Example author',
            email: 'sample@example.invalid',
            authored_at: '2026-01-01T00:00:00Z',
            subject: 'Sample change',
            message: 'Sample change '.repeat(100),
          })),
          cursor: null,
          incomplete: false,
          omissions: [],
        })
      ),
    })
    const first = await f.call('node_git_log')
    const { cursor } = first.details as { cursor: string }
    expect(cursor).toBeTruthy()
    revoked = true
    await expect(f.call('node_git_log', { cursor })).rejects.toThrow(/revoked/)
  })
  it('removes only a clean managed developer worktree after approval with exact preconditions', async () => {
    const f = setupGit()
    const remove = vi.fn(async () => ({ state: 'deleted', worktree_id: 'sample-tree' }))
    Object.assign(f.client, { nodePath: { deleteWorktree: remove } })
    const args = {
      expected_head: '1'.repeat(40),
      expected_observation_id: 'sample-observation',
      operation_id: 'sample-remove',
    }
    await expect(f.call('node_worktree_remove', args, true)).rejects.toThrow(/managed|clean/)
    expect(remove).not.toHaveBeenCalled()
    const catalogue = await f.repository.worktrees()
    f.repository.worktrees.mockResolvedValue({
      ...catalogue,
      entries: [{ ...catalogue.entries[0], kind: 'managed', dirty: false }],
    })
    await expect(f.call('node_worktree_remove', args)).rejects.toThrow(/no node access|approval/)
    await f.call('node_worktree_remove', args, true)
    expect(remove).toHaveBeenCalledWith(
      {
        worktree_id: 'sample-tree',
        expected_head: '1'.repeat(40),
        expected_observation_id: 'sample-observation',
      },
      nodeMutationKey(
        'sample-chat',
        'node_worktree_remove',
        {
          target: {
            node_id: 'sample-node',
            project_id: project.project_id,
            target: { kind: 'worktree', worktree_id: 'sample-tree' },
          },
          alias: args.operation_id,
        },
        {
          node: 'sample-node',
          project: project.project_id,
          workspace: 'sample-tree',
          target_kind: 'worktree',
          expected_head: args.expected_head,
          expected_observation_id: args.expected_observation_id,
        }
      )
    )
  })
  it('commits staged work only after explicit owner approval, preserving the operation and head', async () => {
    const f = setupGit()
    f.client.getProject.mockResolvedValue({ ...(await f.client.getProject()), trust: 'trusted' })
    const commit = vi.fn(async () => ({ state: 'committed', commit: '2'.repeat(40) }))
    Object.assign(f.repository, { git: { commit } })
    const args = {
      message: 'Fix sample parser',
      expected_head: '1'.repeat(40),
      operation_id: 'sample-commit',
    }
    expect(JSON.parse((await f.call('node_git_status')).content[0].text).revision).toMatchObject({
      head: '1'.repeat(40),
      observation_id: 'sample-observation',
    })
    await expect(f.call('node_git_commit', args)).rejects.toThrow(/no node access|approval/)
    expect(commit).not.toHaveBeenCalled()
    await f.call('node_git_commit', args, true)
    expect(commit).toHaveBeenCalledWith(
      { worktree_id: 'sample-tree', expected_head: '1'.repeat(40), message: 'Fix sample parser' },
      nodeMutationKey(
        'sample-chat',
        'node_git_commit',
        {
          target: {
            node_id: 'sample-node',
            project_id: project.project_id,
            target: { kind: 'worktree', worktree_id: 'sample-tree' },
          },
          alias: args.operation_id,
        },
        {
          node: 'sample-node',
          project: project.project_id,
          workspace: 'sample-tree',
          target_kind: 'worktree',
          expected_head: args.expected_head,
          message: args.message,
        }
      )
    )
    f.session.overrides.value.nodeScope![0].access = 'read'
    f.ledger.approve(f.session, { 'sample-node': 'sample-pin:0' })
    await expect(f.call('node_git_commit', args, true)).rejects.toThrow()
    expect(commit).toHaveBeenCalledTimes(1)
  })
  it('reads exact plain-folder content without an open human tab', async () => {
    const { call } = setup()
    const result = await call('node_read', { path: 'sample.txt' })
    expect(result.content[0].text).toContain('old')
    expect(result.content[0].text).toContain(hash)
  })
  it('preserves a UTF-8 BOM when retaining exact file content identities', async () => {
    const { call, client } = setup()
    const value = '\ufeffold',
      bytes = new TextEncoder().encode(value)
    client.readFile.mockResolvedValue({
      ...(await client.readFile()),
      size: bytes.length,
      content_id: digest(value),
    })
    client.readContent.mockResolvedValue({
      offset: 0,
      total: bytes.length,
      base64: btoa(String.fromCharCode(...bytes)),
    })
    expect(JSON.parse((await call('node_read', { path: 'sample.txt' })).content[0].text).text).toBe(
      value
    )
  })
  it('requires an explicit node_write text argument and never treats omission as an empty edit', async () => {
    const { call, client, factory } = setup()
    await expect(
      call('node_write', { path: 'sample.txt', expected_content_id: hash })
    ).rejects.toThrow()
    expect(client.writeFile).not.toHaveBeenCalled()
    expect(
      createNodeAgentTools(factory).find((tool) => tool.name === 'node_write')!.parameters.required
    ).toContain('text')
  })
  it('accepts an explicit empty node_write string as an intentional empty-file edit', async () => {
    const { call, client } = setup()
    client.fileMutationResult.mockResolvedValueOnce({
      ...(await client.fileMutationResult()),
      content_id: digest(''),
    })
    expect(
      (await call('node_write', { path: 'sample.txt', expected_content_id: hash, text: '' }))
        .details
    ).toMatchObject({ diff: { old: 'old', new: '' }, state: 'saved' })
  })
  it('writes immediately with exact preconditions and a retained chat Diff', async () => {
    const { call, client } = setup()
    const result = await call('node_edit', {
      path: 'sample.txt',
      expected_content_id: hash,
      old_text: 'old',
      new_text: 'new',
    })
    expect(client.writeFile).toHaveBeenCalledWith(
      {
        workspace_id: workspace.workspace_id,
        path: 'sample.txt',
        expected_content_id: hash,
        text: 'new',
      },
      'sample-write'
    )
    expect(result.details).toMatchObject({
      operation_id: 'sample-write',
      diff: { old: 'old', new: 'new' },
      state: 'saved',
    })
  })
  it('asks in confirm-all, rejects stale text and never labels an operation ID as saved', async () => {
    const { call, client } = setup('confirm-all')
    const params = { path: 'sample.txt', expected_content_id: hash, text: 'new' }
    await expect(call('node_write', params)).rejects.toThrow(/no node access|approval/)
    await expect(
      call('node_write', { ...params, expected_content_id: 'c'.repeat(64) }, true)
    ).rejects.toThrow(/content|changed/)
    expect(client.writeFile).not.toHaveBeenCalled()
    client.fileMutationResult.mockResolvedValueOnce(undefined!)
    const result = await call('node_write', params, true)
    expect(result.details).not.toHaveProperty('diff')
    expect(result.content[0].text).toMatch(/pending|unknown/)
  })
  it('fences bytes and writes after revocation or principal replacement during a read', async () => {
    const { call, client, session, ledger } = setup()
    client.readContent.mockImplementationOnce(async () => {
      session.overrides.value.nodeScope = []
      return { offset: 0, total: 3, base64: btoa('old') }
    })
    await expect(call('node_read', { path: 'sample.txt' })).rejects.toThrow(/revoked|approval/)
    expect(client.writeFile).not.toHaveBeenCalled()
  })
  it('does not admit offline writes, traversal, or expansion by switching selection', async () => {
    const { call, client } = setup()
    await expect(call('node_read', { path: '../sample.txt' })).rejects.toThrow()
    client.connected = false
    await expect(
      call('node_write', { path: 'sample.txt', text: 'new', expected_content_id: hash })
    ).rejects.toThrow(/offline/i)
    expect(client.writeFile).not.toHaveBeenCalled()
  })
  it('lists plain-folder entries and replaces all exact matches without changing the target', async () => {
    const { call, client } = setup()
    Object.assign(client, {
      listFiles: vi.fn(async () =>
        FilePageSchema.parse({
          entries: [{ name: 'sample.txt', path: 'sample.txt', kind: 'file', size: 7 }],
          next: null,
        })
      ),
    })
    expect((await call('node_ls')).content[0].text).toContain('sample.txt')
    const value = 'old old',
      expected = digest(value)
    client.readFile.mockResolvedValue({
      ...(await client.readFile()),
      size: value.length,
      content_id: expected,
    })
    client.readContent.mockResolvedValue({ offset: 0, total: value.length, base64: btoa(value) })
    client.fileMutationResult.mockResolvedValue({
      ...(await client.fileMutationResult()),
      expected_content_id: expected,
      predecessor_content_id: expected,
      content_id: digest('new new'),
    })
    const result = await call('node_replace', {
      path: 'sample.txt',
      expected_content_id: expected,
      old_text: 'old',
      new_text: 'new',
    })
    expect(result.details).toMatchObject({ diff: { old: value, new: 'new new' } })
    expect(client.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: workspace.workspace_id,
        text: 'new new',
        expected_content_id: expected,
      }),
      'sample-write'
    )
  })
  it('reads Git history and blame and writes Git text through exact typed receipts', async () => {
    const { call, repository } = setupGit()
    const tip = '1'.repeat(40)
    Object.assign(repository, {
      history: vi.fn(async () =>
        RepositoryHistoryPageSchema.parse({
          entries: [
            {
              commit: tip,
              parents: [],
              author: 'Example author',
              email: 'sample@example.invalid',
              authored_at: '2026-01-01T00:00:00Z',
              subject: 'Sample change',
              message: 'Sample change',
            },
          ],
          cursor: null,
          incomplete: false,
          omissions: [],
        })
      ),
      blame: vi.fn(async () =>
        RepositoryBlameSchema.parse({
          content_id: hash,
          entries: [
            { line: 1, original_line: 1, commit: tip, author: 'Example author', text: 'old' },
          ],
          cursor: null,
          incomplete: false,
          omissions: [],
        })
      ),
      write: vi.fn(async () => ({ operation_id: 'sample-git-write' })),
      mutationResult: vi.fn(async () =>
        RepositoryMutationResultSchema.parse({
          operation_id: 'sample-git-write',
          worktree_id: 'sample-tree',
          path: 'sample.txt',
          expected_content_id: hash,
          predecessor_content_id: hash,
          content_id: digest('new'),
          state: 'saved',
          recovery_path: null,
        })
      ),
    })
    expect((await call('node_git_log')).content[0].text).toContain('Sample change')
    expect(
      (await call('node_git_blame', { path: 'sample.txt', start: 1, count: 10 })).content[0].text
    ).toContain('Example author')
    expect(
      (await call('node_write', { path: 'sample.txt', expected_content_id: hash, text: 'new' }))
        .details
    ).toMatchObject({ state: 'saved', diff: { old: 'old', new: 'new' } })
  })
  it('reads one bounded history page and continues only when asked', async () => {
    const { call, repository } = setupGit()
    const batch = { entries: [], cursor: 'history-next', incomplete: false, omissions: [] }
    Object.assign(repository, {
      history: vi
        .fn()
        .mockResolvedValueOnce(batch)
        .mockResolvedValueOnce({ ...batch, cursor: null }),
    })
    const first = await call('node_git_log')
    expect(repository.history).toHaveBeenCalledTimes(1)
    expect(repository.history).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 50 }))
    expect(first.details?.cursor).toEqual(expect.any(String))
    await call('node_git_log', { cursor: first.details!.cursor })
    expect(repository.history).toHaveBeenCalledTimes(2)
    expect(repository.history).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 50, cursor: 'history-next' })
    )
  })
  it('enumerates Git worktrees without selection or a tab and filters target-only scope', async () => {
    const { session, ledger, call } = setupGit()
    session.overrides.value.nodeScope = [
      {
        kind: 'target',
        node_id: 'sample-node',
        project_id: project.project_id,
        target: { kind: 'worktree', worktree_id: 'sample-tree' },
        access: 'read',
      },
    ]
    ledger.approve(session, { 'sample-node': 'sample-pin:0' })
    const result = await call('list_node_worktrees', { workspace: '' })
    expect(
      JSON.parse(result.content[0].text).entries.map(
        (entry: { worktree_id: string }) => entry.worktree_id
      )
    ).toEqual(['sample-tree'])
    await expect(call('node_worktree_switch', { workspace: 'other-tree' })).rejects.toThrow(
      /scope|approval/
    )
    expect(session.noteNodeWorktreeSwitch).not.toHaveBeenCalled()
  })
  it('pins Git file reads, status and diff to one observed revision', async () => {
    const { call, repository, revision } = setupGit()
    expect((await call('node_read', { path: 'sample.txt' })).content[0].text).toContain(hash)
    await call('node_git_status')
    expect(repository.status).toHaveBeenCalledWith(
      expect.objectContaining({ revision, worktree_id: 'sample-tree' })
    )
    const diff = await call('node_git_diff', { path: 'sample.txt', mode: 'unstaged' })
    expect(repository.patch).toHaveBeenCalledWith({
      worktree_id: 'sample-tree',
      comparison_id: 'sample-comparison',
      path: 'sample.txt',
    })
    expect(JSON.parse(diff.content[0].text).patch).toBe('old')
  })
  it('uses a protocol-gated empty base for unborn Git instead of inventing a commit', async () => {
    const { call, client, repository, revision } = setupGit()
    const unborn = { ...revision, head: null }
    repository.observe.mockResolvedValue({ revision: unborn, atomic: false })
    client.describe.mockResolvedValue({
      node_id: 'sample-node',
      capabilities: {
        capabilities: { node_path_v2: { status: 'supported', evidence: 'sample schema fixture' } },
      },
    } as never)
    const comparison = {
      comparison_id: 'sample-unborn',
      base: { kind: 'empty' },
      head: unborn,
      mode: 'unstaged',
      entries: [{ path: 'sample.txt', status: 'A' }],
      cursor: null,
      incomplete: false,
      omissions: [],
    }
    const parsed = RepositoryComparisonSchema.safeParse(comparison)
    if (!parsed.success) await expect(call('node_git_diff')).rejects.toThrow(/unborn|update/)
    else {
      repository.compare.mockResolvedValue(parsed.data)
      const result = JSON.parse((await call('node_git_diff')).content[0].text)
      expect(result.base).toEqual({ kind: 'empty' })
      expect(repository.compare).toHaveBeenCalledWith(
        expect.objectContaining({ base: { kind: 'empty' }, head: unborn })
      )
    }
    expect(repository.resolve).not.toHaveBeenCalled()
  })
  it('fully paginates branch reads and preserves catalogue metadata', async () => {
    const { call, repository } = setupGit()
    const first = await repository.refs()
    repository.refs
      .mockResolvedValueOnce({ ...first, cursor: 'sample-next' })
      .mockResolvedValueOnce({ ...first, entries: [{ ...first.entries[0], name: 'other-branch' }] })
    const result = JSON.parse((await call('node_git_branches')).content[0].text)
    expect(result.entries).toHaveLength(2)
    expect(result.default_branch).toBe('sample-branch')
    expect(repository.refs).toHaveBeenLastCalledWith({
      worktree_id: 'sample-tree',
      cursor: 'sample-next',
    })
  })
  it('switches only this Obsidian chat within one scoped folder and records a line', async () => {
    const { call, session } = setupGit()
    await call('node_worktree_switch', { workspace: 'other-tree' })
    expect(session.overrides.value.nodeTarget).toMatchObject({
      target: { kind: 'worktree', worktree_id: 'other-tree' },
    })
    expect(session.noteNodeWorktreeSwitch).toHaveBeenCalledWith('other-branch')
    expect(session.saveForRelease).toHaveBeenCalled()
    await expect(call('node_worktree_switch', { project: 'other-project' })).rejects.toThrow()
  })
  it.each(['stale_resource', 'repository_unavailable'])(
    'isolates a missing project in node_folders (%s)',
    async (code) => {
      const { call, session, ledger, client } = setup()
      session.overrides.value.nodeScope = [{ kind: 'node', node_id: 'sample-node', access: 'read' }]
      ledger.approve(session, { 'sample-node': 'sample-pin:0' })
      client.listProjects.mockResolvedValue([
        { ...project, project_id: 'missing-project', root_path: '/missing' },
        project,
      ])
      client.listWorkspaces.mockImplementation(async (...args: unknown[]) => {
        if (args[0] === 'missing-project') throw Object.assign(new Error(code), { code })
        return [workspace]
      })
      const result = await call('node_folders')
      expect(result.content[0].text).toContain('sample-project')
      expect(result.content[0].text).toContain('missing-project')
      expect(result.content[0].text).toContain('"missing": true')
    }
  )
  it('never grants scope from an approved generic call or leaks unrelated catalogue entries', async () => {
    const { call, session, ledger, client } = setup()
    client.listProjects.mockResolvedValue([
      project,
      { ...project, project_id: 'private-project', root_path: '/private-sample' },
    ])
    const result = await call('node_folders')
    expect(result.content[0].text).not.toContain('private-project')
    session.overrides.value.nodeScope = []
    await expect(call('node_read', { path: 'sample.txt', approved: true }, true)).rejects.toThrow(
      /no node access/
    )
  })
  it('fences retained read continuations after scope revocation, replacement and branch switches', async () => {
    const { call, client, session, ledger, principal } = setup()
    const value = 'sample '.repeat(8000),
      bytes = new TextEncoder().encode(value)
    client.readFile.mockResolvedValue({
      ...(await client.readFile()),
      content_id: digest(value),
      size: bytes.length,
    })
    client.readContent.mockResolvedValue(
      ContentChunkSchema.parse({ offset: 0, total: bytes.length, base64: btoa(value) })
    )
    const first = await call('node_read', { path: 'sample.txt' })
    const cursor = (first.details as { cursor: string }).cursor
    expect(cursor).toBeTruthy()
    session.branchSelectionVersion++
    await expect(call('node_read', { cursor })).rejects.toThrow()
    session.branchSelectionVersion--
    session.overrides.value.nodeScope = []
    ledger.approve(session, { 'sample-node': 'sample-pin:0' })
    await expect(call('node_read', { cursor })).rejects.toThrow()
    principal('replacement-pin:0')
    await expect(call('node_read', { path: 'sample.txt' })).rejects.toThrow()
  })
  it('fences retained read continuations on reauthorization without changing the durable principal', async () => {
    const { call, client, advanceGeneration } = setup()
    vi.mocked(client.listProjects).mockImplementation(async () =>
      Array.from({ length: 99 }, (_, index) => ({
        ...project,
        root_path: `sample-${index}-${'x'.repeat(512)}`,
      }))
    )
    const first = await call('node_folders')
    const cursor = (first.details as { cursor: string }).cursor
    expect(cursor).toBeTruthy()
    advanceGeneration()
    await expect(call('node_folders', { cursor })).rejects.toThrow(/approval|identity/)
  })

  it('fences node enumeration when reauthorization occurs during describe', async () => {
    const { call, client, advanceGeneration } = setup()
    vi.mocked(client.describe).mockImplementation(async () => {
      advanceGeneration()
      return { node_id: 'sample-node', capabilities: { capabilities: {} } }
    })
    await expect(call('node_nodes')).rejects.toThrow(/approval|identity/)
  })

  it('can resume a retained read after the chat rebuilds its toolset for the next turn', async () => {
    const { call, client, session, factory } = setup()
    const value = 'sample '.repeat(8000),
      bytes = new TextEncoder().encode(value)
    client.readFile.mockResolvedValue({
      ...(await client.readFile()),
      content_id: digest(value),
      size: bytes.length,
    })
    client.readContent.mockResolvedValue({ offset: 0, total: bytes.length, base64: btoa(value) })
    const result = await call('node_read', { path: 'sample.txt' })
    const cursor = (result.details as { cursor: string }).cursor
    const next = createNodeAgentTools(factory).find((tool) => tool.name === 'node_read')!
    expect(
      (await next.execute('sample-next-call', { cursor }, undefined, { session })).content[0].text
    ).toContain('sample')
  })
  it('rechecks a stricter permission mode before mutation admission', async () => {
    const { call, client, session } = setup()
    client.readContent.mockImplementationOnce(async () => {
      session.permissionMode.value = 'confirm-all'
      return { offset: 0, total: 3, base64: btoa('old') }
    })
    await expect(
      call('node_write', { path: 'sample.txt', expected_content_id: hash, text: 'new' })
    ).rejects.toThrow(/no node access|approval/)
    expect(client.writeFile).not.toHaveBeenCalled()
  })
  it('conflict/unknown receipts render no saved Diff and are never retried', async () => {
    const { call, client } = setup()
    const receipt = await client.fileMutationResult()
    for (const state of ['conflict', 'outcome_unknown'] as const) {
      client.fileMutationResult.mockResolvedValueOnce({ ...receipt, state })
      const result = await call('node_write', {
        path: 'sample.txt',
        expected_content_id: hash,
        text: 'new',
      })
      expect(result.details).not.toHaveProperty('diff')
      expect(result.content[0].text).toContain(state)
    }
    expect(client.writeFile).toHaveBeenCalledTimes(2)
  })
  it('dispatches supported file operations through the schema-validated NodePathClient and never widens authority', async () => {
    const { call, client } = setup('allow-all')
    const owner = new NodeClient(
      { url: 'ws://127.0.0.1:1/channel', profile: 'local-token-v1', token: 'sample-token' },
      new MemoryClientStore()
    )
    const nodePath = Reflect.get(owner, 'nodePath')
    if (!nodePath) {
      await expect(
        call('node_cp', { from: 'sample.txt', to: 'copy.txt', expected_content_id: hash })
      ).rejects.toThrow(/does not support/)
      return
    }
    const schemas = Reflect.get(protocol, 'NodePathMethodSchemas') as Record<
      string,
      { parse(value: unknown): unknown }
    >
    const calls: { method: string; params: unknown }[] = []
    vi.spyOn(
      owner as unknown as {
        mutation(method: string, params: unknown, operation?: string): Promise<unknown>
      },
      'mutation'
    ).mockImplementation(async (method, params, operation) => {
      calls.push({ method, params: schemas[method].parse(params) })
      return {
        operation_id: operation ?? 'sample-operation',
        state: 'applied',
        recovery_path: null,
      }
    })
    Object.assign(client, { nodePath })
    const capabilities = {
      node_path_file_operations: { status: 'supported', evidence: 'sample schema fixture' },
      node_path_v2: { status: 'supported', evidence: 'sample schema fixture' },
    }
    client.describe.mockResolvedValue({
      node_id: 'sample-node',
      capabilities: { capabilities },
    } as never)
    for (const name of ['node_mv', 'node_cp', 'node_rm']) {
      const result = await call(name, {
        from: 'sample.txt',
        to: 'copy.txt',
        path: 'sample.txt',
        expected_content_id: hash,
      })
      expect(result.details).toHaveProperty('diff')
    }
    expect(calls.map((call) => call.method)).toEqual([
      'workspace.file.move',
      'workspace.file.copy',
      'workspace.file.remove',
    ])
    expect(calls[0].params).toEqual({
      workspace_id: workspace.workspace_id,
      from: 'sample.txt',
      to: 'copy.txt',
      expected_content_id: hash,
    })
    let searchPage = 0
    const searches: unknown[] = []
    vi.spyOn(owner, 'request').mockImplementation(async (method, params) => {
      expect(method).toBe('workspace.search')
      searches.push(schemas[method].parse(params))
      return RepositorySearchPageSchema.parse({
        entries: [{ path: 'sample.txt', line: ++searchPage, text: 'old', content_id: hash }],
        cursor: searchPage === 1 ? 'sample-next' : null,
        incomplete: false,
        omissions: [],
      })
    })
    const search = await call('node_search', { query: 'old', mode: 'regex' })
    expect(JSON.parse(search.content[0].text).entries).toHaveLength(2)
    expect(searches[1]).toMatchObject({
      workspace_id: workspace.workspace_id,
      cursor: 'sample-next',
      mode: 'regex',
    })
    client.describe.mockResolvedValue({
      node_id: 'sample-node',
      capabilities: { capabilities: {} },
    })
    await expect(
      call('node_cp', { from: 'sample.txt', to: 'copy.txt', expected_content_id: hash })
    ).rejects.toThrow(/does not support/)
    expect(calls).toHaveLength(3)
  })
  it('fails explicitly when a new file operation is unsupported instead of using owner RPC or shell', async () => {
    const { call, client } = setup('allow-all')
    await expect(
      call('node_mv', { from: 'sample.txt', to: 'copy.txt', expected_content_id: hash })
    ).rejects.toThrow(/does not support/)
    expect(client.writeFile).not.toHaveBeenCalled()
  })
})

describe('what the node file tools tell a model that cannot reach a file yet', () => {
  const none = { node: undefined, project: undefined, workspace: undefined, target_kind: undefined }
  it('says how the person gives this chat node access when it has none', async () => {
    const { call, session } = setup()
    session.overrides.value = {}
    const nodes = await call('node_nodes')
    expect(nodes.content[0].text).toMatch(/no node access/i)
    expect(nodes.content[0].text).toContain('Give a chat access')
    await expect(call('node_read', { path: 'sample.txt' })).rejects.toThrow(/Give a chat access/)
    await expect(call('node_folders', { node: 'sample-node' })).rejects.toThrow(
      /Give a chat access/
    )
  })
  // Synced scope now works without an installation-local approval.
  it('uses access that arrived with the chat without asking for device approval', async () => {
    const { call } = setup()
    const result = await call('node_nodes')
    expect(result.content[0].text).not.toMatch(/Approve on this device/)
    expect(result.content[0].text).toContain('sample-node')
  })
  it('reads from the one target this chat was given when the call names none', async () => {
    const { call, session, ledger } = setup()
    session.overrides.value = {
      nodeScope: [
        {
          kind: 'target',
          node_id: 'sample-node',
          project_id: project.project_id,
          target: { kind: 'workspace', workspace_id: workspace.workspace_id },
          access: 'run',
        },
      ],
    }
    ledger.approve(session, { 'sample-node': 'sample-pin:0' })
    const read = await call('node_read', { ...none, path: 'sample.txt' })
    expect(JSON.parse(read.content[0].text)).toMatchObject({ text: 'old', content_id: hash })
  })
  it('points at node_folders when the call names no target and the chat may reach several', async () => {
    const { call, session } = setup()
    session.overrides.value.nodeScope!.push({
      kind: 'project',
      node_id: 'sample-node',
      project_id: 'sample-other-project',
      access: 'read',
    })
    await expect(call('node_read', { ...none, path: 'sample.txt' })).rejects.toThrow(/node_folders/)
  })
  it('describes each tool by what it does rather than one text shared by all of them', () => {
    const tools = createNodeAgentTools(() => setup().host)
    const descriptions = new Set(tools.map((tool) => tool.description))
    expect(descriptions.size).toBe(tools.length)
    for (const tool of tools) expect(tool.description).toMatch(/node_folders|node access/i)
  })
  it("reads the worktree a Git folder's workspace ID belongs to, the ID node_folders also shows", async () => {
    const { call, repository } = setupGit()
    const read = await call('node_read', { workspace: workspace.workspace_id, path: 'sample.txt' })
    expect(JSON.parse(read.content[0].text)).toMatchObject({ text: 'old' })
    expect(repository.blob).toHaveBeenCalledWith(
      expect.objectContaining({ worktree_id: 'sample-tree' })
    )
  })
  it('reads a plain folder when the call names its workspace but keeps the default worktree kind', async () => {
    const { call } = setup()
    const read = await call('node_read', { target_kind: undefined, path: 'sample.txt' })
    expect(JSON.parse(read.content[0].text)).toMatchObject({ text: 'old' })
  })
  it('names the worktrees this chat may use when the call names one outside the folder', async () => {
    const { call } = setupGit()
    const failure = call('node_read', { workspace: 'unknown-tree', path: 'sample.txt' })
    await expect(failure).rejects.toThrow(/sample-tree/)
    await expect(call('node_read', { workspace: 'unknown-tree', path: 'x' })).rejects.toThrow(
      /node_folders/
    )
  })
  it("asks the node nothing about a folder outside this chat's node access", async () => {
    const { call, client } = setupGit()
    client.getProject.mockClear()
    await expect(
      call('node_read', { project: 'other-project', path: 'sample.txt' })
    ).rejects.toThrow(/node_folders/)
    expect(client.getProject).not.toHaveBeenCalled()
  })
})

it('edits a file above 32 KiB using a short unique snippet', async () => {
  const { client, call } = setup()
  const before = 'sample line\n'.repeat(6000) + 'unique old'
  const after = before.replace('unique old', 'unique new')
  const expected = digest(before)
  client.readFile.mockResolvedValue({
    ...(await client.readFile()),
    size: before.length,
    content_id: expected,
  })
  client.readContent.mockImplementation(async () => ({
    offset: 0,
    total: before.length,
    base64: btoa(before),
  }))
  client.describe.mockResolvedValue({
    node_id: 'sample-node',
    capabilities: {
      capabilities: { node_file_snippet_v1: { status: 'supported', evidence: 'test' } },
    },
  })
  client.fileMutationResult.mockResolvedValue({
    ...(await client.fileMutationResult()),
    expected_content_id: expected,
    predecessor_content_id: expected,
    content_id: digest(after),
  })
  const result = await call('node_edit', {
    path: 'sample.txt',
    expected_content_id: expected,
    old_text: 'unique old',
    new_text: 'unique new',
  })
  expect(result.content[0].text).toContain('saved')
  expect(client.writeFile).toHaveBeenCalledWith(
    expect.objectContaining({
      text: '',
      patch: { old_text: 'unique old', new_text: 'unique new', all: false },
      expected_content_id: expected,
    }),
    'sample-write'
  )
})

it('refuses a large-file edit on an older node before sending a write', async () => {
  const { client, call } = setup()
  const before = 'x'.repeat(40000) + 'unique old'
  client.readFile.mockResolvedValue({
    ...(await client.readFile()),
    size: before.length,
    content_id: digest(before),
  })
  client.readContent.mockResolvedValue({ offset: 0, total: before.length, base64: btoa(before) })
  await expect(
    call('node_edit', {
      path: 'sample.txt',
      expected_content_id: digest(before),
      old_text: 'unique old',
      new_text: 'unique new',
    })
  ).rejects.toThrow(/update the node/)
  expect(client.writeFile).not.toHaveBeenCalled()
})
