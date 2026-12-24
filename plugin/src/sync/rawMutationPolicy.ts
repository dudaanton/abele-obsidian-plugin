import { EngineError } from '@abele/sync-sdk/core'

/** Check before host submission; a foreign callable's late acknowledgement requires repair. */
export function issueMutation<T>(check: () => void, invoke: () => T, method: string): T {
  check()
  const result = invoke()
  if (result && typeof Reflect.get(Object(result), 'then') === 'function') {
    const settled = () => {
      try {
        check()
      } catch (error) {
        if (Reflect.get(Object(error), 'leaseExpired') === true)
          console.debug(
            '[abele-sync] mutation outlived checked lease; possible slow wrapper',
            method
          )
      }
    }
    // Preserve the underlying acknowledgement (including failures) for effect
    // tracking and repair. Expiry cannot cancel an already captured callable.
    return Promise.resolve(result).then(
      (answer) => {
        settled()
        return answer
      },
      (error: unknown) => {
        settled()
        throw error
      }
    ) as T
  }
  return result
}

/** Which raw mutations a checked port may submit: only those that stay in, move into, or
 * exclusively publish out of its private roots. Owns every known name of the vault root. */
export function rawMutationPolicy(root: string | undefined, privateRoots: readonly string[]) {
  const roots = new Set<string>(
    root === undefined ? [] : [root.replace(/\\/g, '/').replace(/\/+$/, '')]
  )
  const isPrivate = (value: unknown, nativePath = false) => {
    if (typeof value !== 'string') return false
    let path = value.replace(/\\/g, '/')
    if (path.split('/').some((part) => part === '..' || part === '.')) return false
    if (nativePath) {
      const root = [...roots].find((root) => path.startsWith(root + '/'))
      if (root === undefined) return false
      path = path.slice(root.length + 1)
    }
    return privateRoots.some((root) => path === root || path.startsWith(root + '/'))
  }
  const authorize = (method: string, args: unknown[], nativePath = false) => {
    if (method === 'mkdir' || method === 'sync' || method === 'datasync') return
    const sourcePrivate = isPrivate(args[0], nativePath)
    const targetPrivate = isPrivate(args[1], nativePath)
    if (method === 'rename') {
      // Capture to private evidence, or mobile no-overwrite publication from it.
      if (targetPrivate || (!nativePath && sourcePrivate)) return
    } else if (method === 'link') {
      // Native link is exclusive even when the public destination was recreated.
      if (sourcePrivate) return
    } else if (sourcePrivate && (!/^(copy.*|symlink)$/.test(method) || targetPrivate)) return
    throw Object.assign(
      new EngineError('conflict', 'Raw public mutation refused by checked port'),
      { rawPublicMutation: true }
    )
  }
  /** The vault root may be named by its real path afterwards. */
  const resolvedRoot = (requested: unknown, resolved: unknown) => {
    if (
      typeof requested === 'string' &&
      roots.has(requested.replace(/\\/g, '/').replace(/\/+$/, '')) &&
      typeof resolved === 'string'
    )
      roots.add(resolved.replace(/\\/g, '/').replace(/\/+$/, ''))
  }
  return { authorize, resolvedRoot }
}
