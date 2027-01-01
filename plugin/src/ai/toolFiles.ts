import { webAddress } from './toolWebPage'
import type { ChatMessage } from './types'

/** The path in a known file tool's structured result line. */
export function extractResultPath(result?: string): string {
  if (!result) return ''
  const match = result.match(/^(?:Created|Saved|Edited):\s*(.+)$/m)
  return match?.[1]?.trim() || ''
}

/** Fields with a file-list contract, including the legacy JSON-encoded image argument. */
function pathArgumentEntries(
  name: string | undefined,
  key: string,
  value: unknown
): unknown[] | undefined {
  const imageSource = /(^|__)edit_image$/.test(name ?? '') && key === 'source'
  if (key !== 'paths' && key !== 'file_paths' && !imageSource) return
  if (typeof value === 'string' && value.trimStart().startsWith('[')) {
    try {
      value = JSON.parse(value)
    } catch {
      return []
    }
  }
  if (imageSource && typeof value === 'string') return [value]
  return Array.isArray(value) ? value : undefined
}

function isLinkablePath(path: unknown): path is string {
  return (
    typeof path === 'string' && !!path.trim() && (!/^https?:\/\//i.test(path) || !!webAddress(path))
  )
}

export function toolPathArgument(name: string | undefined, key: string, value: unknown) {
  return pathArgumentEntries(name, key, value)?.filter(isLinkablePath)
}

/** Links may replace the argument only when they account for every entry. */
export function completeToolPathArgument(name: string | undefined, key: string, value: unknown) {
  if (typeof value === 'string' && !value.trimStart().startsWith('[')) return
  const entries = pathArgumentEntries(name, key, value)
  const paths = entries?.filter(isLinkablePath)
  if (paths?.length && paths.length === entries?.length && new Set(paths).size === paths.length)
    return paths
}

/** Explicit file arguments and provider locations only; never infer files from prose. */
export function toolFilePaths(
  message: Pick<ChatMessage, 'toolName' | 'toolParams' | 'toolResult' | 'toolPath' | 'toolPaths'>
): string[] {
  const paths = (values: unknown[]) => [
    ...new Set(values.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)),
  ]
  if (message.toolPaths?.length) return paths(message.toolPaths)
  if (message.toolPath) return paths([message.toolPath])
  const name = message.toolName ?? ''
  const p = message.toolParams ?? {}
  const argumentsPaths = Object.entries(p).flatMap(
    ([key, value]) => toolPathArgument(name, key, value) ?? []
  )
  if (argumentsPaths.length) return paths(argumentsPaths)
  if (name === 'apply_template') return paths([extractResultPath(message.toolResult) || p.path])
  if (['mv', 'cp', 'node_mv', 'node_cp'].includes(name)) return paths([p.to])
  if (
    !['rm', 'node_rm', 'read_image', 'look_at_drawing', 'node_replace'].includes(name) &&
    !/(^|[_-])(write|edit|create|read|append|patch|update|multiedit)([_-]|$)/i.test(name)
  )
    return []
  return paths([p.path ?? p.file_path ?? p.filePath ?? p.note_path ?? p.notePath])
}
