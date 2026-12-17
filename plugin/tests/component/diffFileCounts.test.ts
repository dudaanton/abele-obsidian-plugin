import { mount, flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import GithubFiles from '@/components/github/GithubFiles.vue'
import type { DiffFile } from '@/repository/model'
import { useVault } from '../helpers/testEnv'

const pending = (path: string, patch: string, counts: [number, number]) => {
  let release!: () => void
  const ready = new Promise<void>((resolve) => (release = resolve))
  const file: DiffFile = reactive({
    path,
    status: 'added',
    additions: 0,
    deletions: 0,
    countsPending: true,
    hash: path,
    reviewComments: [],
    loadPatch: async () => {
      await ready
      file.patch = patch
      file.additions = counts[0]
      file.deletions = counts[1]
      file.countsPending = false
    },
  })
  return { file, release }
}
describe('line counts of a changed file', () => {
  it.each(['resolve', 'reject'])(
    'loads a replacement comparison while the old patch can still %s',
    async (settle) => {
      useVault([])
      const old = pending('sample.ts', '@@ -0,0 +1 @@\n+old\n', [1, 0])
      let reject!: (error: Error) => void
      if (settle === 'reject')
        old.file.loadPatch = () =>
          new Promise((_resolve, fail) => {
            reject = fail
          })
      const current = pending('sample.ts', '@@ -0,0 +1,2 @@\n+current\n+version\n', [2, 0])
      const load = vi.spyOn(current.file, 'loadPatch')
      const wrapper = mount(GithubFiles, { props: { files: [old.file] } })
      try {
        await flushPromises()
        await wrapper.setProps({ files: [current.file] })
        await flushPromises()
        expect(load).toHaveBeenCalledOnce()
        current.release()
        await flushPromises()
        if (settle === 'reject') reject(new Error('Previous comparison expired'))
        else old.release()
        await flushPromises()
        expect(wrapper.text()).not.toContain('Previous comparison expired')
        expect(wrapper.find('.abele-github-file__stats').text().replace(/\s+/g, '')).toBe('+2−0')
        expect(wrapper.find('.cm-content').text()).toContain('current')
        expect(wrapper.find('.cm-content').text()).not.toContain('old')
      } finally {
        old.release()
        current.release()
        wrapper.unmount()
      }
    }
  )
  it('shows no count until the diff that carries it has loaded, never a made-up zero', async () => {
    useVault([])
    const added = pending('sample-added.txt', '@@ -0,0 +1,2 @@\n+one\n+two\n', [2, 0]),
      removed = pending('sample-removed.txt', '@@ -1 +0,0 @@\n-gone\n', [0, 1])
    const wrapper = mount(GithubFiles, { props: { files: [added.file, removed.file] } })
    try {
      await flushPromises()
      const counts = () =>
        wrapper
          .findAll('.abele-github-file__stats')
          .map((stats) => stats.text().replace(/\s+/g, ''))
      const total = () => wrapper.find('.abele-github-files__summary').text().replace(/\s+/g, '')
      expect(counts()).toEqual(['', ''])
      expect(total()).toBe('2fileschanged')
      added.release()
      await flushPromises()
      expect(counts()).toEqual(['+2−0', ''])
      expect(total()).toBe('2fileschanged')
      removed.release()
      await flushPromises()
      expect(counts()).toEqual(['+2−0', '+0−1'])
      expect(total()).toBe('2fileschanged+2−1')
    } finally {
      wrapper.unmount()
    }
  })
})
