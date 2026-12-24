/** The folder holding `target`; `/` for a file at the root, which is what `list` takes. */
export function folderOf(target: string): string {
  const cut = target.lastIndexOf('/')
  return cut === -1 ? '/' : target.slice(0, cut)
}

/** The wire has no time before 1970; a file that claims one is dated at the epoch. */
export function stamp(mtime: number): number {
  return Math.max(0, Math.round(mtime))
}

/** Adapter null and explicit missing-path errors mean absent; access and I/O errors do not. */
export function notFound(cause: unknown): boolean {
  const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : null
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** Whether a name can stand on disk under a second Unicode spelling. */
export const normalizationPossible = (path: string) =>
  path !== path.normalize('NFC') || path.normalize('NFD') !== path
