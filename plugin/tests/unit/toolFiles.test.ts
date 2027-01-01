import { expect, it } from 'vitest'
import { completeToolPathArgument } from '@/ai/toolFiles'

it('preserves the original paths and their order', () => {
  const paths = ['First/report.md', 'Second/report.md', 'https://example.test/sample.png']
  expect(completeToolPathArgument('mcp__sample__read', 'file_paths', paths)).toEqual(paths)
  expect(completeToolPathArgument('edit_image', 'source', JSON.stringify(paths))).toEqual(paths)
  expect(completeToolPathArgument('read', 'description', paths)).toBeUndefined()
})

it.each([
  { value: [] },
  { value: ['Sample/report.md', 'Sample/report.md'] },
  { value: ['Sample/report.md', null] },
  { value: ['Sample/report.md', ' '] },
  { value: ['https://example.test/<sample>'] },
  { value: '["Sample/report.md"' },
  { value: 'Sample/report.md' },
])('requires a raw fallback for $value', ({ value }) => {
  expect(completeToolPathArgument('edit_image', 'source', value)).toBeUndefined()
})
