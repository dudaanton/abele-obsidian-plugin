import { expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed } from 'vue'
import { Menu } from 'obsidian'
import GithubCompare from '@/components/github/GithubCompare.vue'
import { REPOSITORY_SOURCE } from '@/repository/context'
import { NodeRepositorySource, WORKING_TREE } from '@/repository/node'
import { parseNodeRepositoryLink } from '@/repository/nodeLinks'
import { nodeRepositoryFixture, identity, BASE } from '../helpers/nodeRepositoryFixture'
import { useVault } from '../helpers/testEnv'

it('observes current files again when choosing another working comparison mode', async () => {
  useVault([])
  const fixture = nodeRepositoryFixture()
  const source = new NodeRepositorySource(fixture.client, identity, {
    node: 'Sample',
    project: 'Sample',
  })
  const data = await source.compare(BASE, WORKING_TREE)
  fixture.change()
  const shown = vi.spyOn(Menu.prototype, 'showAtPosition')
  const wrapper = mount(GithubCompare, {
    props: { data, repo: { host: '', owner: '', repo: '' }, tab: 'files' },
    global: { provide: { [REPOSITORY_SOURCE as symbol]: computed(() => source) } },
  })
  try {
    await wrapper.find('[aria-label="Choose changes to review"]').trigger('click')
    const menu = shown.mock.contexts[0]
    menu.items.find((item) => item.title === 'Ready for commit')!.handler!()
    const url = wrapper.emitted('open')![0][0] as string
    const target = parseNodeRepositoryLink(url)!
    expect(target.location).toMatchObject({
      kind: 'comparison',
      head: WORKING_TREE,
      mode: 'staged',
    })
    const current = await source.compare(BASE, WORKING_TREE, true, 'staged')
    expect(current.headSha).not.toBe(data.headSha)
    expect(fixture.calls.filter((call) => call.method.endsWith('.observe'))).toHaveLength(2)
  } finally {
    wrapper.unmount()
    shown.mockRestore()
    source.dispose()
  }
})
