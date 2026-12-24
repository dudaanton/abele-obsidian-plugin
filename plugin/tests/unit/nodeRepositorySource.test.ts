import { describe, expect, it, vi } from 'vitest'
import { ChannelError } from '@abele/channel-protocol'
import { NodeRepositorySource, WORKING_TREE } from '@/repository/node'
import { parseNodeRepositoryLink } from '@/repository/nodeLinks'
import { nodeRepositoryFixture, identity, BASE, HEAD } from '../helpers/nodeRepositoryFixture'

const fixture = () => {
  const f = nodeRepositoryFixture()
  return {
    ...f,
    source: new NodeRepositorySource(f.client, identity, {
      node: 'Sample node',
      project: 'Sample project',
    }),
  }
}
const blamePage = (commits: (string | null)[]) => ({
  cursor: null,
  incomplete: false,
  omissions: [],
  content_id: 'sample-content',
  entries: commits.map((commit, index) => ({
    line: index + 1,
    original_line: index + 1,
    commit,
    author: 'Sample author',
    text: 'sample',
  })),
})
const commitDetails = (commit: string) => ({
  commit,
  parents: [],
  email: 'sample@example.invalid',
  author: 'Sample author',
  authored_at: '2026-01-08T12:00:00Z',
  subject: 'Sample change',
  message: 'Sample change',
})
describe('node repository source through the validated client contract', () => {
  const matchPage = (from: number, count: number, cursor: string | null) => ({
    entries: Array.from({ length: count }, (_, index) => ({
      path: 'app.ts',
      line: from + index,
      text: 'sample',
      content_id: null as string | null,
    })),
    cursor,
    incomplete: false,
    omissions: [] as string[],
  })
  it('shows the first thousand matches of a common word and says there are more', async () => {
    const { client, source } = fixture()
    const search = vi
      .spyOn(client.repository, 'search')
      .mockResolvedValueOnce(matchPage(1, 600, 'next') as never)
      .mockResolvedValueOnce(matchPage(601, 600, 'more') as never)
    const request = {
      ref: WORKING_TREE,
      scope: 'repo' as const,
      query: { text: 'sample' },
      glob: '',
      limitBytes: 0,
    }
    const found = await source.search(request)
    expect(found).toMatchObject({ total: 1000, capped: true })
    expect(found.files[0].lines).toHaveLength(1000)
    expect(search).toHaveBeenCalledTimes(2)
    search.mockResolvedValue(matchPage(1, 1, 'same') as never)
    await expect(source.search(request)).rejects.toThrow()
    source.dispose()
  })
  it.each([
    ['$store', 'const $store = make()', 'const store = make()'],
    ['items$', 'const items$ = make()', 'const items$x = make()'],
    ['render', 'function render() {}', 'function rendered() {}'],
  ])('looks up the definition of %s', async (name, declared, other) => {
    const { client, source } = fixture()
    const search = vi
      .spyOn(client.repository, 'search')
      .mockResolvedValue(matchPage(1, 0, null) as never)
    await source.definitions(WORKING_TREE, name, 'app.ts', 0)
    const pattern = new RegExp(search.mock.calls[0][0].query, 'i')
    expect(pattern.test(declared)).toBe(true)
    expect(pattern.test(other)).toBe(false)
    source.dispose()
  })
  it('re-observes a stale folder read after a watch-driven reread so its file opens at the newest revision', async () => {
    let stale = true
    const f = nodeRepositoryFixture({
      changes: true,
      hold: (method) => {
        if (method === 'repository.v1.tree' && stale) {
          stale = false
          return Promise.reject(new ChannelError('stale_revision'))
        }
      },
    })
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    try {
      await source.startWatching()
      f.change()
      f.batch(2, { complete: true, entries: [], git: null })
      const folder = await source.folder(WORKING_TREE, '')
      const opened = await source.blob(WORKING_TREE, 'app.ts')
      expect(folder.entries.map((entry) => entry.path)).toContain('app.ts')
      expect(opened.text).toContain('84')
      expect(folder.ref).toBe(opened.ref)
      expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(2)
      expect(f.calls.filter((call) => call.method.endsWith('.tree'))).toHaveLength(2)
      expect(f.calls.every((call) => !/\.(editing|save|write)$/.test(call.method))).toBe(true)
    } finally {
      source.dispose()
    }
  })
  it('re-observes a stale live tree read once and keeps the resulting tree on the stream', async () => {
    let stale = true
    const f = nodeRepositoryFixture({
      changes: true,
      hold: (method) => {
        if (method === 'repository.v1.tree' && stale) {
          stale = false
          return Promise.reject(new ChannelError('stale_revision'))
        }
      },
    })
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    try {
      await source.startWatching()
      const tree = await source.tree(WORKING_TREE)
      expect(tree.root.children?.map((entry) => entry.path)).toContain('app.ts')
      expect(tree.live).toBe(true)
      expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(2)
      expect(f.calls.filter((call) => call.method.endsWith('.tree'))).toHaveLength(2)
    } finally {
      source.dispose()
    }
  })
  it('bounds stale folder recovery and leaves retained revisions fixed', async () => {
    const f = nodeRepositoryFixture({
      hold: (method) =>
        method === 'repository.v1.tree'
          ? Promise.reject(new ChannelError('stale_revision'))
          : undefined,
    })
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    try {
      const frozen = await source.resolve(WORKING_TREE)
      await expect(source.folder(frozen, '')).rejects.toMatchObject({ code: 'stale_revision' })
      expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(1)
      await expect(source.folder(WORKING_TREE, '')).rejects.toMatchObject({
        code: 'stale_revision',
      })
      expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(2)
      expect(f.calls.filter((call) => call.method.endsWith('.tree'))).toHaveLength(3)
    } finally {
      source.dispose()
    }
  })
  it('rereads a live file with a fresh observation when its cached observation expires', async () => {
    let rejectBlob = false
    const f = nodeRepositoryFixture({
      hold: (method) => {
        if (method === 'repository.v1.blob' && rejectBlob) {
          rejectBlob = false
          return Promise.reject(new ChannelError('stale_revision'))
        }
      },
    })
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    try {
      const before = await source.blob(WORKING_TREE, 'app.ts')
      f.change()
      // The observation can expire before the watch delivers the next batch.
      rejectBlob = true
      const after = await source.blob(WORKING_TREE, 'app.ts')
      expect(after.ref).not.toBe(before.ref)
      expect(after.text).toContain('84')
      expect(f.calls.filter((c) => c.method.endsWith('.observe'))).toHaveLength(2)
    } finally {
      source.dispose()
    }
  })
  it('bounds stale live-file recovery and never retargets an explicit revision', async () => {
    const f = nodeRepositoryFixture({
      hold: (method) =>
        method === 'repository.v1.blob'
          ? Promise.reject(new ChannelError('stale_revision'))
          : undefined,
    })
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    const blob = vi.spyOn(f.client.repository, 'blob')
    try {
      const frozen = await source.resolve(WORKING_TREE)
      await expect(source.blob(frozen, 'app.ts')).rejects.toMatchObject({ code: 'stale_revision' })
      expect(f.calls.filter((c) => c.method.endsWith('.observe'))).toHaveLength(1)
      await expect(source.blob(WORKING_TREE, 'app.ts')).rejects.toMatchObject({
        code: 'stale_revision',
      })
      expect(f.calls.filter((c) => c.method.endsWith('.observe'))).toHaveLength(2)
      expect(blob).toHaveBeenCalledTimes(3)
    } finally {
      source.dispose()
    }
  })
  it('shares at most two blame commit lookups across tabs of the same client', async () => {
    const { source, client } = fixture()
    const other = new NodeRepositorySource(client, identity, { node: 'Sample node', project: '' })
    vi.spyOn(client.repository, 'blame').mockResolvedValue(
      blamePage(Array.from({ length: 6 }, (_, index) => String(index + 1).repeat(40)))
    )
    let active = 0,
      peak = 0
    vi.spyOn(client.repository, 'commit').mockImplementation(async ({ revision }) => {
      if (revision.kind !== 'commit') throw new Error('Expected an immutable commit')
      peak = Math.max(peak, ++active)
      try {
        await new Promise((resolve) => setTimeout(resolve, 1))
        return commitDetails(revision.commit)
      } finally {
        --active
      }
    })
    try {
      const results = await Promise.all([
        source.blame(WORKING_TREE, 'sample.ts'),
        other.blame(WORKING_TREE, 'sample.ts'),
      ])
      expect(results.map((ranges) => ranges.length)).toEqual([6, 6])
      expect(peak).toBeLessThanOrEqual(2)
    } finally {
      source.dispose()
      other.dispose()
    }
  })
  it('retries busy blame metadata with a bounded short backoff', async () => {
    vi.useFakeTimers()
    const { source, client } = fixture()
    vi.spyOn(client.repository, 'blame').mockResolvedValue(blamePage([HEAD]))
    const attempts: number[] = []
    const commit = vi.spyOn(client.repository, 'commit').mockImplementation(async () => {
      attempts.push(Date.now())
      if (attempts.length < 3) throw new ChannelError('resource_busy')
      return commitDetails(HEAD)
    })
    try {
      const result = expect(source.blame(WORKING_TREE, 'sample.ts')).resolves.toMatchObject([
        { commit: { sha: HEAD, date: '2026-01-08T12:00:00Z', message: 'Sample change' } },
      ])
      await Promise.all([result, vi.runAllTimersAsync()])
      expect(commit).toHaveBeenCalledTimes(3)
      expect(attempts.slice(1).map((at, index) => at - attempts[index])).toEqual([50, 100])
    } finally {
      source.dispose()
      vi.useRealTimers()
    }
  })
  it('keeps attribution without metadata after busy retries or another lookup failure', async () => {
    vi.useFakeTimers()
    const { source, client } = fixture()
    vi.spyOn(client.repository, 'blame').mockResolvedValue(blamePage([BASE, HEAD, null]))
    const commit = vi
      .spyOn(client.repository, 'commit')
      .mockImplementation(async ({ revision }) => {
        if (revision.kind === 'commit' && revision.commit === BASE)
          throw new ChannelError('resource_busy')
        throw new Error('Commit metadata unavailable')
      })
    try {
      const result = expect(source.blame(WORKING_TREE, 'sample.ts')).resolves.toMatchObject([
        { start: 1, end: 1, commit: { sha: BASE, author: 'Sample author', date: '', message: '' } },
        { start: 2, end: 2, commit: { sha: HEAD, author: 'Sample author', date: '', message: '' } },
        {
          start: 3,
          end: 3,
          commit: { sha: '', author: 'Uncommitted', date: '', message: WORKING_TREE },
        },
      ])
      await Promise.all([result, vi.runAllTimersAsync()])
      expect(commit).toHaveBeenCalledTimes(4)
    } finally {
      source.dispose()
      vi.useRealTimers()
    }
  })
  it('invalidates mutable observations when a same-repository batch cannot be decoded', async () => {
    const { source, event } = fixture()
    await source.startWatching()
    const first = await source.resolve(WORKING_TREE),
      listener = vi.fn()
    source.subscribe(listener)
    const invalid = {
      project_id: identity.project,
      worktree_id: identity.workspace,
      complete: true,
      entries: [{ change: 'unknown' }],
    }
    event('repository.changed', { ...invalid, worktree_id: 'another-worktree' })
    expect(listener).not.toHaveBeenCalled()
    event('repository.changed', invalid)
    expect(listener).toHaveBeenCalledWith({ kind: 'workspace' })
    expect(await source.resolve(WORKING_TREE)).not.toBe(first)
    source.dispose()
  })
  it('collects blame across pages for files longer than one response', async () => {
    const { source, client } = fixture()
    const blame = vi
      .spyOn(client.repository, 'blame')
      .mockImplementation(async ({ start = 1 }) => ({
        cursor: null,
        incomplete: false,
        omissions: [],
        content_id: 'sample-content',
        entries: Array.from({ length: start === 1 ? 1500 : 1 }, (_, index) => ({
          line: start + index,
          original_line: start + index,
          commit: null,
          author: 'Sample author',
          text: 'sample',
        })),
      }))
    await expect(source.blame(WORKING_TREE, 'sample.ts')).resolves.toMatchObject([
      { start: 1, end: 1501, commit: { author: 'Uncommitted' } },
    ])
    expect(blame).toHaveBeenCalledTimes(2)
    expect(blame).toHaveBeenLastCalledWith(expect.objectContaining({ start: 1501 }))
    source.dispose()
  })
  it('fills committed blame dates and full messages once per distinct commit', async () => {
    const { source, client } = fixture()
    vi.spyOn(client.repository, 'blame').mockResolvedValue({
      cursor: null,
      incomplete: false,
      omissions: [],
      content_id: 'sample-content',
      entries: [HEAD, HEAD, BASE, null].map((commit, index) => ({
        line: index + 1,
        original_line: index + 1,
        commit,
        author: 'Sample author',
        text: 'sample',
      })),
    })
    const commit = vi
      .spyOn(client.repository, 'commit')
      .mockImplementation(async ({ revision }) => {
        if (revision.kind !== 'commit') throw new Error('Expected an immutable commit')
        return {
          commit: revision.commit,
          parents: [],
          email: 'sample@example.invalid',
          author: revision.commit === HEAD ? 'Noah' : 'Ivy',
          authored_at: revision.commit === HEAD ? '2026-01-08T12:00:00Z' : '2026-01-02T12:00:00Z',
          subject: 'Sample change',
          message: 'Sample change\n\nFull fixture details.',
        }
      })
    const ranges = await source.blame(WORKING_TREE, 'sample.ts')
    expect(ranges[0]).toMatchObject({
      start: 1,
      end: 2,
      commit: {
        sha: HEAD,
        author: 'Noah',
        date: '2026-01-08T12:00:00Z',
        message: 'Sample change\n\nFull fixture details.',
      },
    })
    expect(ranges[1].commit).toMatchObject({
      sha: BASE,
      author: 'Ivy',
      date: '2026-01-02T12:00:00Z',
    })
    expect(ranges[2].commit).toMatchObject({ sha: '', author: 'Uncommitted', date: '' })
    expect(commit).toHaveBeenCalledTimes(2)
    source.dispose()
  })
  it('uses authoritative divergence rather than counting a truncated history page', async () => {
    const f = nodeRepositoryFixture()
    const { NodePathClient } = await import('@abele/node-client')
    const nodePath = new NodePathClient(
      async () => ({
        base_ref: 'trunk',
        base_commit: BASE,
        head_commit: HEAD,
        ahead: 42,
        behind: 9,
        reason: 'ok',
      }),
      async () => {
        throw new Error('read only')
      }
    )
    const source = new NodeRepositorySource({ ...f.client, nodePath }, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    const compared = await source.compare(BASE, WORKING_TREE)
    expect(compared.aheadBy).toBe(42)
    expect(compared.behindBy).toBe(9)
    source.dispose()
  })
  it('does not invent divergence when the legacy node has no divergence endpoint', async () => {
    const { source } = fixture()
    const compared = await source.compare(BASE, WORKING_TREE)
    expect(compared.aheadBy).toBeNull()
    expect(compared.behindBy).toBeNull()
    source.dispose()
  })
  it('refreshes all mutable consumers after a redacted catalogue event replaces a missed invalidation', async () => {
    const f = nodeRepositoryFixture()
    const source = new NodeRepositorySource(
      {
        ...f.client,
        onEvent: (listener) =>
          f.client.onEvent((event) => {
            if (event.type !== 'repository.invalidated') listener(event)
          }),
      },
      identity,
      { node: 'Sample', project: 'Sample' }
    )
    await source.startWatching()
    const first = await source.resolve(WORKING_TREE),
      changed = vi.fn()
    source.subscribe(changed)
    f.change()
    expect(await source.resolve(WORKING_TREE)).toBe(first)
    f.event('stream.redacted', { refresh_required: false })
    expect(changed).not.toHaveBeenCalled()
    f.event('stream.redacted', { refresh_required: true })
    expect(changed).toHaveBeenCalledWith({ kind: 'workspace' })
    expect(await source.resolve(WORKING_TREE)).not.toBe(first)
    expect((await source.blob(WORKING_TREE, 'app.ts')).text).toContain('84')
    source.dispose()
  })
  it('fences pending reads across a catalogue redaction that may hide a permission change', async () => {
    const f = nodeRepositoryFixture()
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    await source.startWatching()
    let release!: (value: Awaited<ReturnType<typeof f.client.repository.refs>>) => void
    f.client.repository.refs = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const pending = source.refs()
    f.event('stream.redacted', { refresh_required: true })
    release({ entries: [], cursor: null, incomplete: false, omissions: [], default_branch: 'main' })
    await expect(pending).rejects.toThrow('authorization changed')
    source.dispose()
  })
  it('keeps authority subscriptions without a mutable lease in frozen views, then watches and releases live views', async () => {
    const { source, calls } = fixture()
    await source.startWatching(false)
    expect(calls.filter((c) => c.method.endsWith('.watch'))).toHaveLength(0)
    await source.startWatching()
    expect(calls.filter((c) => c.method.endsWith('.watch'))).toHaveLength(1)
    source.stopWatching()
    expect(calls.filter((c) => c.method.endsWith('.unwatch'))).toHaveLength(1)
    await source.startWatching()
    expect(calls.filter((c) => c.method.endsWith('.watch'))).toHaveLength(2)
    source.dispose()
  })
  it('retains immutable content-cache hits across working invalidations while dropping mutable aliases', async () => {
    const { source, calls, change } = fixture()
    await source.startWatching()
    await source.blob(HEAD, 'app.ts')
    const transports = calls.filter((c) => c.method.endsWith('.content')).length
    change()
    await source.blob(HEAD, 'app.ts')
    expect(calls.filter((c) => c.method.endsWith('.content'))).toHaveLength(transports)
    expect((await source.blob(WORKING_TREE, 'app.ts')).text).toContain('84')
    source.dispose()
  })
  it('discovers original and external workspaces with branch, HEAD and dirty state', async () => {
    const { source } = fixture()
    const rows = await source.workspaces()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      id: identity.workspace,
      dirty: true,
      branch: 'refs/heads/main',
      head: HEAD,
    })
    expect(rows[1]).toMatchObject({ kind: 'external', readOnly: true })
  })
  it('loads a larger file only after an explicit larger request', async () => {
    const f = nodeRepositoryFixture()
    const original = f.client.repository.blob.bind(f.client.repository)
    f.client.repository.blob = async (params) =>
      params.larger
        ? original(params)
        : {
            content_id: null,
            size: 2 * 1024 * 1024,
            binary: false,
            requires_larger_load: true,
            too_large: false,
          }
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    const ordinary = await source.blob(WORKING_TREE, 'app.ts')
    expect(ordinary.canLoadLarge).toBe(true)
    expect(ordinary.text).toBe('')
    const larger = await source.largeBlob(ordinary.ref, ordinary.path)
    expect(larger.text).toContain('42')
    expect(f.calls.find((c) => c.method.endsWith('.blob'))?.params.larger).toBe(true)
    source.dispose()
  })
  it('captures Working tree once, transports retained bytes and freezes branch reads', async () => {
    const { source, calls } = fixture()
    const a = await source.blob(WORKING_TREE, 'app.ts')
    const b = await source.blob(WORKING_TREE, 'app.ts')
    expect(a.text).toContain('42')
    expect(a.ref).toBe(b.ref)
    expect(a.contentId).toBeTruthy()
    expect(source.revision(a.ref)).toMatchObject({ kind: 'working-tree', head: HEAD })
    expect(calls.filter((c) => c.method.endsWith('.observe'))).toHaveLength(1)
    const frozen = await source.blob('main', 'app.ts')
    expect(frozen.ref).toBe(HEAD)
    expect(frozen.text).toContain('1')
    expect(
      calls.find((c) => c.method.endsWith('.blob') && c.params.revision.kind === 'commit')?.params
        .revision
    ).toEqual({ kind: 'commit', commit: HEAD })
  })
  it('links to retained working bytes and seeds a comparison in a new source lifetime', async () => {
    const { source, client, change } = fixture()
    const blob = await source.blob(WORKING_TREE, 'app.ts')
    const link = parseNodeRepositoryLink(source.navigation.file(blob.ref, blob.path))!
    expect(link.location).toMatchObject({ contentId: blob.contentId })
    change()
    const fresh = new NodeRepositorySource(
      client,
      identity,
      { node: 'Sample', project: 'Sample' },
      link.revision
    )
    expect((await fresh.blob(blob.ref, blob.path, blob.contentId!)).text).toContain('42')
    const comparisonLink = parseNodeRepositoryLink(source.navigation.comparison(BASE, blob.ref))!
    expect(comparisonLink.revision).toMatchObject({ kind: 'working-tree' })
    fresh.dispose()
  })
  it('keeps staged and unstaged states independent, including deletion and untracked', async () => {
    const { source } = fixture()
    expect((await source.status()).files).toEqual([
      expect.objectContaining({ path: 'app.ts', staged: true, unstaged: true, untracked: false }),
      expect.objectContaining({ path: 'new.txt', staged: false, unstaged: true, untracked: true }),
      expect.objectContaining({
        path: 'gone.txt',
        staged: false,
        unstaged: true,
        status: 'deleted',
      }),
    ])
  })
  it('compares the files as they are now when they changed after they were observed', async () => {
    let stale = 0
    const f = nodeRepositoryFixture({
      hold: (method) =>
        method === 'repository.v1.compare' && stale-- > 0
          ? Promise.reject(new ChannelError('stale_revision'))
          : undefined,
    })
    const source = new NodeRepositorySource(f.client, identity, { node: 'S', project: 'S' })
    const shown = await source.resolve(WORKING_TREE)
    stale = 1
    const compared = await source.compare(BASE, shown, true)
    expect(compared.files.map((file) => file.path)).toEqual(['app.ts'])
    expect(compared.headSha).not.toBe(shown)
    expect(f.calls.filter((c) => c.method.endsWith('.observe'))).toHaveLength(2)
    stale = 1
    const index = await source.comparison(BASE, compared.headSha)
    expect(index.targetSha).not.toBe(compared.headSha)
    stale = 2
    await expect(source.compare(BASE, WORKING_TREE, true)).rejects.toThrow(
      'The current files changed while they were compared. Retry to compare them again.'
    )
    source.dispose()
  })
  it('reads comparison history at immutable HEAD even if working observations become stale', async () => {
    const f = nodeRepositoryFixture({
      hold: (method) => {
        if (
          method === 'repository.v1.history' &&
          f.calls.at(-1)?.params.revision.kind === 'working'
        )
          return Promise.reject(new ChannelError('stale_revision'))
      },
    })
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
    })
    try {
      const compared = await source.compare(BASE, WORKING_TREE, true, 'staged')
      expect(compared.files.map((file) => file.path)).toEqual(['app.ts'])
      expect(compared.commits).toHaveLength(1)
      expect(
        f.calls
          .filter((call) => call.method.endsWith('.history'))
          .map((call) => call.params.revision)
      ).toEqual([
        { kind: 'commit', commit: HEAD },
        { kind: 'commit', commit: BASE },
      ])
    } finally {
      source.dispose()
    }
  })
  it('leaves line counts unknown until the diff of a file loads, then counts every added and removed line', async () => {
    const { source } = fixture()
    const compared = await source.compare(BASE, WORKING_TREE, true)
    const [file] = compared.files
    expect(file.countsPending).toBe(true)
    await file.loadPatch!()
    expect(file).toMatchObject({ countsPending: false, additions: 1, deletions: 1 })
    source.dispose()
  })
  it('keeps the name a version was chosen by beside the commit it is compared at', async () => {
    const { source } = fixture()
    const url = source.navigation.comparison(BASE, WORKING_TREE, true, undefined, 'main')
    const at = parseNodeRepositoryLink(url)!.location
    expect(at).toMatchObject({ kind: 'comparison', base: BASE, baseName: 'main' })
    const compared = await source.compare(BASE, WORKING_TREE, true, undefined, 'main')
    expect(compared.base).toBe(BASE)
    expect(compared.baseName).toBe('main')
    expect(parseNodeRepositoryLink(compared.url)!.location).toMatchObject({ baseName: 'main' })
    expect(() =>
      source.navigation.comparison(BASE, WORKING_TREE, true, undefined, 'bad\nname')
    ).toThrow('Invalid node repository location')
    source.dispose()
  })
  it('never retries a comparison of two commits with a fresh observation', async () => {
    let stale = 1
    const f = nodeRepositoryFixture({
      hold: (method) =>
        method === 'repository.v1.compare' && stale-- > 0
          ? Promise.reject(new ChannelError('stale_revision'))
          : undefined,
    })
    const source = new NodeRepositorySource(f.client, identity, { node: 'S', project: 'S' })
    await expect(source.compare(BASE, HEAD, true)).rejects.toThrow(/changed/)
    expect(f.calls.filter((c) => c.method.endsWith('.observe'))).toHaveLength(0)
    source.dispose()
  })
  it('uses node endpoint comparison and loads per-file patches only on demand', async () => {
    const { source, calls } = fixture()
    const compare = await source.compare(BASE, WORKING_TREE, true)
    expect(compare.files[0].patch).toBeUndefined()
    expect(compare.note).toBe('Files can change while you look. Refresh to update.')
    await compare.files[0].loadPatch!()
    expect(compare.files[0].patch).toContain('+export const answer = 42')
    expect(calls.filter((c) => c.method.endsWith('.patch'))).toHaveLength(1)
    expect(calls.find((c) => c.method.endsWith('.compare'))?.params.mode).toBe('endpoint')
    const index = await source.comparison(BASE, WORKING_TREE)
    const pinned = await source.comparisonFile(index, 'app.ts')
    expect(pinned.after?.text).toContain('42')
    expect(pinned.text?.additions).toBe(1)
  })
  it('opens a commit on its changed files alone, without reading any history', async () => {
    const { source, calls } = fixture()
    const commit = await source.commit(HEAD)
    expect(commit.parentSha).toBe(BASE)
    expect(commit.files.map((file) => file.path)).toContain('app.ts')
    expect(calls.map((c) => c.method.replace(/^.*\./, ''))).toEqual([
      'resolve',
      'commit',
      'compare',
    ])
    await commit.files.find((file) => file.path === 'app.ts')!.loadPatch!()
    expect(commit.files.find((file) => file.path === 'app.ts')!.patch).toContain(
      '+export const answer = 42'
    )
  })
  it('shows additions in a root commit without inventing a parent', async () => {
    const { source } = fixture()
    const commit = await source.commit(BASE)
    expect(commit.parentSha).toBeUndefined()
    expect(commit.files.map((file) => file.path)).toContain('app.ts')
    await commit.files.find((file) => file.path === 'app.ts')!.loadPatch!()
    expect(commit.files.find((file) => file.path === 'app.ts')!.patch).toContain(
      '+export const answer = 1'
    )
  })
  it('separates staged and unstaged comparisons and returns comparison commits', async () => {
    const { source, calls } = fixture()
    const staged = await source.compare(BASE, WORKING_TREE, true, 'staged')
    expect(calls.find((c) => c.method.endsWith('.compare'))?.params.mode).toBe('staged')
    expect(staged.files[0]).toMatchObject({ staged: true, unstaged: true })
    expect(staged.mergeBaseSha).toBe(BASE)
    const commits = await source.compare(BASE, HEAD, true)
    expect(commits.commits.map((c) => c.sha)).toEqual([HEAD])
  })
  it('highlights a returned match in an ordinary file tab code search', async () => {
    const { source, client } = fixture()
    vi.spyOn(client.repository, 'search').mockResolvedValue({
      entries: [{ path: 'sample.ts', line: 9, text: 'the Needle here', content_id: null }],
      cursor: null,
      incomplete: false,
      omissions: [],
    })
    const result = await source.search({
      ref: WORKING_TREE,
      scope: 'repo',
      query: { text: 'needle' },
      glob: '',
      limitBytes: 1024,
    })
    expect(result.files[0].lines[0]).toMatchObject({
      label: '9',
      text: 'the Needle here',
      column: 4,
      length: 6,
    })
  })
  it('runs regex/changed search on the node and reports incomplete coverage', async () => {
    const { source, calls } = fixture()
    const results = await source.search({
      ref: WORKING_TREE,
      scope: 'changes',
      query: { text: 'ans.*', regex: true, caseSensitive: true },
      glob: '*.ts',
      limitBytes: 1024,
    })
    expect(results.total).toBe(1)
    expect(results.capped).toBe(true)
    expect(results.note).toContain('binary files skipped')
    expect(calls.find((c) => c.method.endsWith('.search'))?.params).toMatchObject({
      mode: 'regex',
      scope: 'changed',
      path_glob: '*.ts',
    })
    expect(calls.some((c) => c.method.endsWith('.blob'))).toBe(false)
  })
  it('refreshes mutable observations, leaves frozen objects fixed and releases its watch', async () => {
    const { source, change, calls } = fixture()
    const first = await source.blob(WORKING_TREE, 'app.ts')
    const listener = vi.fn()
    const stop = source.subscribe(listener)
    await source.startWatching()
    change()
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ kind: 'workspace' }))
    expect((await source.blob(WORKING_TREE, 'app.ts')).text).toContain('84')
    expect(source.revision(first.ref)).toMatchObject({ kind: 'working-tree' })
    stop()
    source.dispose()
    await Promise.resolve()
    expect(calls.some((c) => c.method.endsWith('.unwatch'))).toBe(true)
  })
  it('retires an external source and clears retained caches when browsing is revoked', async () => {
    const f = nodeRepositoryFixture()
    const source = new NodeRepositorySource(
      f.client,
      { ...identity, workspace: 'external-fixture' },
      { node: 'Sample', project: 'Sample' }
    )
    await source.workspaces()
    const blob = await source.blob(WORKING_TREE, 'app.ts')
    const listener = vi.fn()
    source.subscribe(listener)
    await source.startWatching()
    f.event('project.repository_settings.changed', {
      project_id: identity.project,
      external_read: false,
    })
    expect(listener).toHaveBeenCalledWith({ kind: 'authority' })
    await expect(source.blob(blob.ref, blob.path, blob.contentId!)).rejects.toThrow(
      'no longer available'
    )
    source.dispose()
  })
  it('copies its identity so later input mutation cannot retarget reads or links', async () => {
    const f = nodeRepositoryFixture(),
      input = { ...identity }
    const source = new NodeRepositorySource(f.client, input, { node: 'Sample', project: 'Sample' })
    input.workspace = 'other-worktree'
    await source.blob(WORKING_TREE, 'app.ts')
    expect(f.calls.find((c) => c.method.endsWith('.blob'))?.params.worktree_id).toBe(
      identity.workspace
    )
    expect(parseNodeRepositoryLink(source.navigation.home())?.source).toEqual(identity)
    source.dispose()
  })
  it('bounds mutable ref aliases within one tab lifetime', async () => {
    const { source } = fixture()
    for (let i = 0; i < 80; i++) await source.resolve(`refs/heads/sample-${i}`)
    expect(
      (source as unknown as { aliases: Map<string, unknown> }).aliases.size
    ).toBeLessThanOrEqual(64)
    source.dispose()
  })
  it('checks authority both before requests and before publishing late results', async () => {
    const f = nodeRepositoryFixture()
    let current = true
    const source = new NodeRepositorySource(f.client, identity, {
      node: 'Sample',
      project: 'Sample',
      isCurrent: () => current,
    })
    const pending = source.blob(WORKING_TREE, 'app.ts')
    current = false
    await expect(pending).rejects.toThrow('no longer available')
    await expect(source.workspaces()).rejects.toThrow('no longer available')
  })
})
