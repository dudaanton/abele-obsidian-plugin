import { expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ChannelError } from '@abele/channel-protocol'
import GithubTreePanel from '@/components/github/GithubTreePanel.vue'
import { NodeRepositorySource, WORKING_TREE } from '@/repository/node'
import { parseNodeRepositoryLink } from '@/repository/nodeLinks'
import { REPOSITORY_SOURCE } from '@/repository/context'
import { nodeRepositoryFixture, identity } from '../helpers/nodeRepositoryFixture'
import { useVault } from '../helpers/testEnv'

it('recovers the live panel when its resolved observation expires before the tree read', async () => {
  useVault([])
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
    node: 'Sample node',
    project: 'Sample project',
  })
  await source.startWatching()
  const sha = await source.resolve(WORKING_TREE)
  const wrapper = mount(GithubTreePanel, {
    props: {
      repo: { host: 'node.invalid', owner: 'Sample node', repo: 'Sample project' },
      versionKey: `sample@${sha}`,
      resolve: async () => ({ ref: WORKING_TREE, sha }),
      current: null,
    },
    global: { provide: { [REPOSITORY_SOURCE as symbol]: { value: source } } },
  })
  try {
    await flushPromises()
    expect(wrapper.find('.abele-github-tree__error').exists()).toBe(false)
    expect(wrapper.find('[data-path="app.ts"]').exists()).toBe(true)
    expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(2)
    expect(f.calls.filter((call) => call.method.endsWith('.tree'))).toHaveLength(2)
  } finally {
    wrapper.unmount()
    source.dispose()
  }
})

it('re-observes when an opened folder expires without changing its live file links', async () => {
  useVault([])
  const f = nodeRepositoryFixture({ changes: true })
  const original = f.client.repository.tree.bind(f.client.repository)
  let stale = true
  vi.spyOn(f.client.repository, 'tree').mockImplementation(async (params) => {
    if (params.path === 'src' && stale) {
      stale = false
      throw new ChannelError('stale_revision')
    }
    const page = await original(params)
    return {
      ...page,
      entries:
        params.path === 'src'
          ? [
              {
                path: 'src/sample.ts',
                name: 'sample.ts',
                kind: 'file' as const,
                oid: null,
                size: 12,
              },
            ]
          : [
              ...page.entries,
              { path: 'src', name: 'src', kind: 'directory' as const, oid: null, size: null },
            ],
    }
  })
  const source = new NodeRepositorySource(f.client, identity, {
    node: 'Sample node',
    project: 'Sample project',
  })
  await source.startWatching()
  const sha = await source.resolve(WORKING_TREE)
  const wrapper = mount(GithubTreePanel, {
    props: {
      repo: { host: 'node.invalid', owner: 'Sample node', repo: 'Sample project' },
      versionKey: `sample@${sha}`,
      resolve: async () => ({ ref: WORKING_TREE, sha }),
      current: null,
    },
    global: { provide: { [REPOSITORY_SOURCE as symbol]: { value: source } } },
  })
  try {
    await flushPromises()
    await wrapper.find('[data-path="src"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-path="src/sample.ts"]').exists()).toBe(true)
    expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(2)
    await wrapper.find('[data-path="src/sample.ts"]').trigger('click')
    expect(
      parseNodeRepositoryLink(wrapper.emitted('open')?.[0]?.[0] as string)?.location
    ).toMatchObject({ kind: 'file', ref: WORKING_TREE, path: 'src/sample.ts' })
  } finally {
    wrapper.unmount()
    source.dispose()
  }
})

it('refreshes a non-following live panel in place after a stale watch-driven reread', async () => {
  useVault([])
  let stale = false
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
    node: 'Sample node',
    project: 'Sample project',
  })
  const first = await source.resolve(WORKING_TREE)
  const wrapper = mount(GithubTreePanel, {
    props: {
      repo: { host: 'node.invalid', owner: 'Sample node', repo: 'Sample project' },
      versionKey: `sample@${first}`,
      resolve: async () => ({ ref: WORKING_TREE, sha: await source.resolve(WORKING_TREE) }),
      current: null,
    },
    global: { provide: { [REPOSITORY_SOURCE as symbol]: { value: source } } },
  })
  try {
    await flushPromises()
    expect(wrapper.find('[data-path="app.ts"]').exists()).toBe(true)
    await source.startWatching()
    f.change()
    f.batch(2, { complete: true, entries: [], git: null })
    stale = true
    await wrapper.setProps({ versionKey: 'sample@working-observation-next' })
    await flushPromises()
    expect(wrapper.find('.abele-github-tree__error').exists()).toBe(false)
    expect(wrapper.find('[data-path="app.ts"]').exists()).toBe(true)
    expect(f.calls.filter((call) => call.method.endsWith('.tree'))).toHaveLength(3)
    expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(3)
  } finally {
    wrapper.unmount()
    source.dispose()
  }
})

it('leaves a pinned observation fixed when its tree read expires', async () => {
  useVault([])
  const f = nodeRepositoryFixture({
    hold: (method) =>
      method === 'repository.v1.tree'
        ? Promise.reject(new ChannelError('stale_revision'))
        : undefined,
  })
  const source = new NodeRepositorySource(f.client, identity, {
    node: 'Sample node',
    project: 'Sample project',
  })
  const sha = await source.resolve(WORKING_TREE)
  const wrapper = mount(GithubTreePanel, {
    props: {
      repo: { host: 'node.invalid', owner: 'Sample node', repo: 'Sample project' },
      versionKey: `sample@${sha}`,
      resolve: async () => ({ ref: sha, sha }),
      current: null,
    },
    global: { provide: { [REPOSITORY_SOURCE as symbol]: { value: source } } },
  })
  try {
    await flushPromises()
    expect(wrapper.find('.abele-github-tree__error').exists()).toBe(true)
    expect(f.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(1)
    expect(f.calls.filter((call) => call.method.endsWith('.tree'))).toHaveLength(1)
  } finally {
    wrapper.unmount()
    source.dispose()
  }
})
