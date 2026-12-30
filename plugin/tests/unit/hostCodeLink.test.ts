import { expect, it } from 'vitest'
import { hostCodeLink, resolveHostCodeLink } from '@/node/hostCodeLink'

it.each([
  '/sample/folder/file #1.txt',
  'C:\\sample folder\\file #1.txt',
  '\\\\sample-server\\share\\file #1.txt',
])('round trips a host citation for %s with its immutable node and line range', (path) => {
  const destination = {
    node: 'sample-node',
    path,
    line: 2,
    endLine: 4,
  }
  const link = hostCodeLink(destination)
  expect(resolveHostCodeLink(link)).toEqual(destination)
  expect(resolveHostCodeLink(link.replace('sample-node', ''))).toBeUndefined()
})

it('rejects malformed or relative host destinations', () => {
  const link = (data: unknown) => 'abele-node-code:' + encodeURIComponent(JSON.stringify(data))
  expect(
    resolveHostCodeLink(link({ scope: ['sample-node', 'host'], path: '../file' }))
  ).toBeUndefined()
  expect(
    resolveHostCodeLink(
      link({ scope: ['sample-node', 'host'], path: '/sample/file', line: 9, endLine: 1 })
    )
  ).toBeUndefined()
  expect(
    resolveHostCodeLink(
      link({ scope: ['sample-node', 'project', 'workspace', 'id'], path: '/sample/file' })
    )
  ).toBeUndefined()
})
