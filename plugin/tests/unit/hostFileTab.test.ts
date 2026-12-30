import { expect, it, vi } from 'vitest'
import { readHostFileTab } from '@/node/hostFileTab'

it('reads a distant citation directly without fetching intervening pages', async () => {
  const first = { path: '/sample.txt', cwd: '/', offset: 1, next: 2, version: 'v', text: 'first\n' }
  const cited = { ...first, offset: 9000, next: undefined, text: 'cited\n' }
  const read = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(cited)
  expect(await readHostFileTab(read, 9000)).toEqual(cited)
  expect(read.mock.calls).toEqual([[], [9000]])
})
