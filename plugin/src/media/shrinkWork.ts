import type { Vault } from 'obsidian'

const operation = Symbol.for('abele.shrink-picture-work')
type VaultWithWork = Vault & { [operation]?: Promise<unknown> }

/** Keep the vault's picture operations in order even when their dialog has closed. */
export async function withPictureWork<T>(vault: Vault, work: () => Promise<T>): Promise<T> {
  const host = vault as VaultWithWork
  const prior = host[operation]
  const task = (prior ?? Promise.resolve()).catch((): void => {}).then(work)
  host[operation] = task
  try {
    return await task
  } finally {
    if (host[operation] === task) delete host[operation]
  }
}
