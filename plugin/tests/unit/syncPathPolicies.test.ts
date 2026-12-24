import { expect, it } from 'vitest'
import { connectionPathPolicy } from '@/sync/connectionPathPolicy'
import { rawMutationPolicy } from '@/sync/rawMutationPolicy'

const refused = expect.objectContaining({ rawPublicMutation: true })

it('knows the vault root by its real path only after that path was resolved from it', () => {
  const { authorize, resolvedRoot } = rawMutationPolicy('/sample/vault/', ['.private/run'])
  const remove = (path: string) => () => authorize('unlink', [path], true)
  expect(remove('/sample/vault/.private/run/stage')).not.toThrow()
  expect(remove('/real/vault/.private/run/stage')).toThrow(refused)
  resolvedRoot('/elsewhere', '/real/vault')
  expect(remove('/real/vault/.private/run/stage')).toThrow(refused)
  resolvedRoot('/sample/vault', '/real/vault/')
  expect(remove('/real/vault/.private/run/stage')).not.toThrow()
  expect(remove('/real/vault/note.md')).toThrow(refused)
})

it('refuses every native path when the host names no vault root', () => {
  const { authorize } = rawMutationPolicy(undefined, ['.private/run'])
  expect(() => authorize('unlink', ['/.private/run/stage'], true)).toThrow(refused)
  expect(() => authorize('remove', ['.private/run/stage'])).not.toThrow()
})

it('lets bytes be captured into private storage but not copied out of it', () => {
  const { authorize } = rawMutationPolicy('/sample/vault', ['.private/run'])
  const inside = '/sample/vault/.private/run/stage'
  const outside = '/sample/vault/note.md'
  expect(() => authorize('rename', [outside, inside], true)).not.toThrow()
  expect(() => authorize('rename', [inside, outside], true)).toThrow(refused)
  expect(() => authorize('link', [inside, outside], true)).not.toThrow()
  expect(() => authorize('copyFile', [inside, outside], true)).toThrow(refused)
  expect(() => authorize('unlink', ['/sample/vault/.private/run/../../note.md'], true)).toThrow(
    refused
  )
})

it('checks both paths of a two-path operation and refuses one without a policy', () => {
  const { pathCount } = connectionPathPolicy(() => 'Shared', '.private/connections/one')
  expect(pathCount('rename', 'Adapter')).toBe(2)
  expect(pathCount('writeBinary', 'Adapter')).toBe(1)
  expect(() => pathCount('symlink', 'Native')).toThrow(/^Native operation has no scope policy/)
})

it('follows the current connection root and opens parents of private storage to metadata only', () => {
  let root = 'Shared'
  const { check } = connectionPathPolicy(() => root, '.private/connections/one')
  expect(() => check('Shared/note.md', 'write')).not.toThrow()
  expect(() => check('Shared-other/note.md', 'write')).toThrow(/outside this connection/)
  expect(() => check('Shared/../note.md', 'write')).toThrow(/Invalid connection path/)
  expect(() => check('.private/connections', 'stat')).not.toThrow()
  expect(() => check('.private/connections', 'list')).toThrow(/outside this connection/)
  expect(() => check('.private/connections/two/file', 'read')).toThrow(/outside this connection/)
  root = 'Moved'
  expect(() => check('Shared/note.md', 'write')).toThrow(/outside this connection/)
})
