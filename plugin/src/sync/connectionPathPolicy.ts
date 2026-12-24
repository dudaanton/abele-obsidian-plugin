import { FolderScopeError } from './scopedFileSystem'
import { IGNORE_FILE } from './scope'
import { withinRoot } from './connectionPaths'

/** Control inputs only: no directory discovery or filesystem mutation capability. */
export function connectionSetting(path: string): boolean {
  return path === IGNORE_FILE
}
const SETTINGS_READS = new Set(['exists', 'stat', 'read', 'readBinary', 'readBinaryPrefix'])

/** Which operations a connection may name, and which paths each may touch. Lexical only:
 * symbolic links are checked by the vault guard underneath. */
export function connectionPathPolicy(currentRoot: () => string, privateRoot: string) {
  const pathArgument = (value: unknown): string => {
    if (typeof value !== 'string')
      throw new FolderScopeError('Invalid connection path; sync stopped')
    return value
  }
  const metadata = new Set(['stat', 'exists', 'mkdir', 'access', 'lstat'])
  const singles = new Set([
    'list',
    'stat',
    'exists',
    'read',
    'readBinary',
    'readBinaryPrefix',
    'write',
    'writeBinary',
    'append',
    'appendBinary',
    'process',
    'mkdir',
    'remove',
    'rmdir',
    'trashSystem',
    'trashLocal',
    'getFullPath',
    'getResourcePath',
    'readFile',
    'writeFile',
    'appendFile',
    'unlink',
    'open',
    'access',
    'lstat',
    'realpath',
    'readlink',
    'queue',
    'reconcileInternalFile',
    'chmod',
    'utimes',
    'readdir',
  ])
  const pairs = new Set(['rename', 'copy', 'copyFile', 'link'])
  /** How many leading arguments are paths; an operation without a policy is refused. */
  const pathCount = (method: string, port: 'Adapter' | 'Native'): number => {
    if (!singles.has(method) && !pairs.has(method))
      throw new FolderScopeError(`${port} operation has no scope policy: ${method}`)
    return pairs.has(method) ? 2 : 1
  }
  const ancestor = (path: string, target: string) => target.startsWith(path + '/')
  const scaffoldingProbe = (method: string, path: string, target: string) =>
    metadata.has(method) && ancestor(path, target)
  const check = (
    path: string,
    method: string,
    physicalRoot = currentRoot(),
    privateArea = privateRoot,
    native = false
  ) => {
    if (native) {
      path = path.replace(/\\/g, '/')
      physicalRoot = physicalRoot.replace(/\\/g, '/')
      privateArea = privateArea.replace(/\\/g, '/')
    } else if (path.includes('\\'))
      throw new FolderScopeError('Invalid connection path; sync stopped')
    const scaffolding = privateArea.includes('/connections/')
      ? privateArea.slice(0, privateArea.indexOf('/connections/'))
      : privateArea
    const parts = path.split('/')
    if (
      parts.some(
        (part, index) => part.trim() === '..' || part.trim() === '.' || (part === '' && index !== 0)
      )
    )
      throw new FolderScopeError('Invalid connection path; sync stopped')
    if (
      (!native && connectionSetting(path) && SETTINGS_READS.has(method)) ||
      withinRoot(path, physicalRoot) ||
      withinRoot(path, privateArea) ||
      (metadata.has(method) && withinRoot(path, scaffolding) && ancestor(path, privateArea))
    )
      return
    throw new FolderScopeError('The local path is outside this connection; sync stopped: ' + path)
  }
  return { pathArgument, pathCount, scaffoldingProbe, check }
}
