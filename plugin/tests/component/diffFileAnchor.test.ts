import { mount, flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import GithubFiles from '@/components/github/GithubFiles.vue'
import type { DiffFile } from '@/repository/model'
import { useVault } from '../helpers/testEnv'

const probe = vi.hoisted(() => ({
  locate: undefined as undefined | (() => unknown),
  viewers: [] as { destroyed: boolean; top: number }[],
}))
vi.mock('@/github/scrollTo', () => ({
  LINE_CONTEXT: {},
  elementTop: () => () => null,
  pinIntoView: (_root: Element, locate: () => unknown) => {
    probe.locate = locate
    return () => {}
  },
}))
vi.mock('@/github/codeViewer', () => ({
  mountDiff: () => {
    const state = { destroyed: false, top: probe.viewers.length + 100 }
    probe.viewers.push(state)
    return {
      destroy: () => {
        state.destroyed = true
      },
      targetTop: () => (state.destroyed ? null : state.top),
    }
  },
}))
const file = (): DiffFile => ({
  path: 'sample.ts',
  hash: 'sample',
  status: 'added',
  additions: 1,
  deletions: 0,
  reviewComments: [],
  patch: '@@ -0,0 +1 @@\n+sample\n',
})

describe('diff line navigation', () => {
  it('locates the current viewer after a file row is reused', async () => {
    useVault([])
    probe.viewers = []
    const wrapper = mount(GithubFiles, {
      props: { files: [file()], anchor: { hash: 'sample', side: 'R', line: 1 } },
    })
    try {
      await flushPromises()
      expect(probe.locate?.()).toBe(probe.viewers.at(-1)?.top)
      await wrapper.setProps({ files: [file()] })
      await flushPromises()
      expect(probe.viewers[0].destroyed).toBe(true)
      expect(probe.locate?.()).toBe(probe.viewers.at(-1)?.top)
    } finally {
      wrapper.unmount()
    }
  })
})
