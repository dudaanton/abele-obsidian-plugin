/** Only native standard reference fields. Extension strings are opaque, including abele data. */
import { cloneCanvas, type CanvasGraph, type CanvasNode } from './model'
export interface CanvasReferenceRename {
  before: string
  after: string
}
/**
 * `(…)` of a Markdown link or picture: the path, bare or in angle brackets, may hold brackets of
 * its own; a title follows it. Words and the spaces between them are told apart, so that an
 * unfinished one is given up quickly.
 */
const TARGET = String.raw`\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\n]*\))+(?:[^\S\n]+(?:[^()\s]|\([^()\n]*\))+)*?)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)`
/** The words shown, then the path. */
export const MARKDOWN_PICTURE = new RegExp(String.raw`!\[([^\]]*)\]${TARGET}`, 'g')
export const MARKDOWN_LINK = new RegExp(String.raw`\[([^\]]+)\]${TARGET}`, 'g')
const LINKED_PATH = new RegExp(String.raw`\[\[([^\]|#]+)(?:[^\]]*)\]\]|\]${TARGET}`, 'g')
export function renamedCanvasPath(path: string, rename: CanvasReferenceRename): string {
  return path === rename.before || path.startsWith(`${rename.before}/`)
    ? rename.after + path.slice(rename.before.length)
    : path
}
export function renameCanvasNodeReferences(
  node: CanvasNode,
  rename: CanvasReferenceRename
): CanvasNode {
  const next = { ...node }
  for (const key of node.type === 'file' ? ['file'] : node.type === 'group' ? ['background'] : []) {
    if (typeof next[key] === 'string') next[key] = renamedCanvasPath(next[key], rename)
  }
  return next
}
export function renameCanvasReferences(
  graph: CanvasGraph,
  renames: readonly CanvasReferenceRename[]
): CanvasGraph {
  const next = cloneCanvas(graph)
  next.nodes = next.nodes.map((node) => renames.reduce(renameCanvasNodeReferences, node))
  return next
}
/** Given where the file goes, a link the move leaves working as it is written does not count. */
export function nodeReferencesPath(
  node: CanvasNode,
  path: string,
  source = '',
  after?: string
): boolean {
  const value = node.type === 'file' ? node.file : node.type === 'group' ? node.background : null
  if (typeof value === 'string' && (value === path || value.startsWith(`${path}/`))) return true
  // Text-link rewriting belongs to the host. Conservatively invalidate a matching link;
  // never rewrite prose, URLs, code or unknown extensions ourselves.
  if (node.type !== 'text' || typeof node.text !== 'string') return false
  const nameOf = (value: string) => value.split('/').pop().replace(/\.md$/, '')
  const basename = nameOf(path),
    keepsName = after !== undefined && nameOf(after) === basename
  return [...node.text.matchAll(LINKED_PATH)].some((match) => {
    // In a table the bar before an alias or a size is escaped; the backslash is not of the name.
    let link = (match[1]?.replace(/\\$/, '') ?? match[2]).split('#')[0].replace(/^<|>$/g, '')
    try {
      link = decodeURIComponent(link)
    } catch {
      /* Keep malformed legacy links opaque. */
    }
    if (link === basename) return !keepsName
    const parts = [...source.split('/').slice(0, -1)]
    for (const part of link.split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    const relative = parts.join('/')
    return [link, relative].some(
      (value) =>
        value === path || value === path.replace(/\.md$/, '') || value.startsWith(`${path}/`)
    )
  })
}
