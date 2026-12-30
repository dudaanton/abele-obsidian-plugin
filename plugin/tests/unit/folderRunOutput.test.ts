import { expect, it, vi } from 'vitest'
import { createFolderRunOutput } from '@/node/folderRunOutput'

it('preserves stream ordering across folder command status pages', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({
      run_id: 'sample-run',
      next: 2,
      chunks: [
        { stream: 'stderr', text: 'first\n' },
        { stream: 'stdout', text: 'second\n' },
      ],
    })
    .mockResolvedValueOnce({
      run_id: 'sample-run',
      next: 3,
      chunks: [{ stream: 'stderr', text: 'third\n' }],
    })
    .mockResolvedValueOnce({ run_id: 'sample-run', next: 3, chunks: [] })
  const output = createFolderRunOutput('sample-run', read)
  expect(await output()).toBe('first\nsecond\n')
  expect(await output()).toBe('first\nsecond\nthird\n')
  expect(await output()).toBe('first\nsecond\nthird\n')
  expect(read.mock.calls).toEqual([[0], [2], [3]])
})
