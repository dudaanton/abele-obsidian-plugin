import { EngineError } from '@abele/sync-sdk/core'

// Pure lexical values only: never retain a link/stat answer across operations.
const ancestorPrefixes = new Map<string, { values: readonly string[]; bytes: number }>()
let ancestorPrefixBytes = 0
export function lexicalAncestors(path: string): readonly string[] {
  const cached = ancestorPrefixes.get(path)
  if (cached) {
    ancestorPrefixes.delete(path)
    ancestorPrefixes.set(path, cached)
    return cached.values
  }
  const parts = path.split('/').filter(Boolean)
  if (parts.some((part) => part === '..' || part === '.'))
    throw new EngineError('io', 'Invalid vault path')
  const values: string[] = []
  let prefix = '',
    bytes = path.length * 2
  for (const part of parts) {
    prefix = prefix ? prefix + '/' + part : part
    values.push(prefix)
    bytes += prefix.length * 2
  }
  if (bytes <= 256 * 1024) {
    while (ancestorPrefixes.size >= 512 || ancestorPrefixBytes + bytes > 256 * 1024) {
      const first = ancestorPrefixes.keys().next().value!
      ancestorPrefixBytes -= ancestorPrefixes.get(first).bytes
      ancestorPrefixes.delete(first)
    }
    ancestorPrefixes.set(path, { values, bytes })
    ancestorPrefixBytes += bytes
  }
  return values
}

/** Probe from the vault boundary: lstat of a leaf alone follows linked parents. */
export async function assertNoLinkedAncestors(
  path: string,
  isLink: (path: string) => Promise<boolean>
): Promise<void> {
  for (const ancestor of lexicalAncestors(path))
    if (await isLink(ancestor))
      throw new EngineError('io', 'Vault path contains a symbolic link; sync remains stopped')
}
