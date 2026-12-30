import * as protocol from '@abele/node-protocol'
import type { RepositoryRevision } from '@abele/node-client'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { z } from 'zod'
import { readWithIgnoredFallback } from '@/node/ignoredRead'
import { readNodeText } from '@/node/NodeFilesModel'
import type { AgentToolResult } from '../../client'
import { fileSchema, pathSchema } from './arguments'
import { type NodePlace, type NodeToolCall, text } from './call'
import { nodePathCall, supportsCapability } from './nodePath'

// Reading one folder of a node: files, listings, search and Git, each at one observation of the
// files and never beyond what one answer can hold.

export const contentHash = (value: string) => bytesToHex(sha256(new TextEncoder().encode(value)))
const maxReadBytes = 2 * 1024 * 1024
type VerifiedFile = { text: string; content_id: string }
const lastExactRead = new WeakMap<NodePlace['client'], { key: string; file: VerifiedFile }>()

/** The path a call names, inside the folder: an absolute one has to lie in it. */
export async function requestedPath(call: NodeToolCall, place: NodePlace): Promise<string> {
  const { name, params, safe } = call
  const { target, client, id, git } = place
  const repo = client.repository
  let requestedPath = text(params, 'path')
  if (requestedPath.startsWith('/')) {
    const root =
      place.canonicalRoot ??
      (git
        ? (
            await safe(() => repo.worktrees({ project_id: target.project_id, limit: 256 }))
          ).entries.find((entry) => entry.worktree_id === id)?.path_label
        : (await safe(() => client.getWorkspace(id))).path)
    const prefix = root?.replace(/\/+$/, '') + '/'
    if (!root || !requestedPath.startsWith(prefix))
      throw new Error(
        'Path is outside the selected node folder; use node_folders to choose a granted target'
      )
    requestedPath = requestedPath.slice(prefix.length)
  }
  return pathSchema.parse(
    (name === 'node_ls' ? requestedPath.replace(/\/+$/, '') : requestedPath).replace(/^\.\//, '')
  )
}

/** Bounded reads of one place, for the read tools and for the edits that check what they change. */
export function nodeReader(call: NodeToolCall, place: NodePlace) {
  const { name, params, safe } = call
  const { client, id, git } = place
  const repo = client.repository
  const fileKey = (file: string) =>
    JSON.stringify([
      place.target.node_id,
      place.target.project_id,
      id,
      file,
      place.connection.principal(),
      place.connection.authorizationGeneration,
    ])
  const revision = async (includeIgnored = false): Promise<RepositoryRevision> => {
    if (text(params, 'ref'))
      return safe(() => repo.resolve({ worktree_id: id, ref: text(params, 'ref') }))
    return (
      await safe(() =>
        repo.observe({
          worktree_id: id,
          ...(includeIgnored ? { include_ignored: true } : {}),
        })
      )
    ).revision
  }
  const captureCurrent = async <T>(capture: () => Promise<T>): Promise<T> => {
    try {
      return await capture()
    } catch (error) {
      // A watcher can expire a working observation between requests, including pages.
      // Restart the whole read once; never combine pages from different observations.
      if (
        text(params, 'ref') ||
        !error ||
        typeof error !== 'object' ||
        !('code' in error) ||
        error.code !== 'stale_revision'
      )
        throw error
      console.debug('[Abele node tools] Recapturing an expired working observation', name)
      return capture()
    }
  }
  const content = async (contentId: string): Promise<string> => {
    const prefix: number[] = []
    const decoded = await readNodeText(async (offset) => {
      const chunk = await safe(() =>
        git
          ? repo.content({ worktree_id: id, content_id: contentId, offset })
          : client.readContent(id, contentId, offset)
      )
      if (prefix.length < 3) {
        const bytes = atob(chunk.base64)
        for (let index = 0; index < bytes.length && prefix.length < 3; index++)
          prefix.push(bytes.charCodeAt(index))
      }
      return chunk
    }, maxReadBytes)
    // The presentation reader strips an initial BOM; exact file edits must retain it.
    return prefix[0] === 0xef && prefix[1] === 0xbb && prefix[2] === 0xbf
      ? `\ufeff${decoded}`
      : decoded
  }
  const read = async (file: string) => {
    fileSchema.parse(file)
    if (
      git &&
      !text(params, 'ref') &&
      typeof repo.currentFile === 'function' &&
      supportsCapability(await safe(() => client.describe()), 'repository_exact_file_v1')
    ) {
      const current = await readWithIgnoredFallback(
        file,
        (ignored) =>
          safe(() => repo.currentFile({ worktree_id: id, path: file, include_ignored: ignored })),
        params.include_ignored === true
      )
      if (current.base64 === null || !current.content_id || current.size > maxReadBytes)
        throw new Error('File is missing, binary or too large for bounded UTF-8 tools')
      const bytes = Uint8Array.from(atob(current.base64), (character) => character.charCodeAt(0))
      if (
        current.path !== file ||
        bytes.length !== current.size ||
        bytesToHex(sha256(bytes)) !== current.content_id
      ) {
        throw new Error('Node bytes do not match the exact file content identity')
      }
      if (bytes.includes(0)) throw new Error('File is binary')
      const verified = {
        text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
        content_id: current.content_id,
      }
      lastExactRead.set(client, { key: fileKey(file), file: { ...verified } })
      return verified
    }
    const blob = git
      ? await readWithIgnoredFallback(
          file,
          (ignored) =>
            captureCurrent(() =>
              safe(async () =>
                repo.blob({ worktree_id: id, revision: await revision(ignored), path: file })
              )
            ),
          params.include_ignored === true
        )
      : await safe(() => client.readFile(id, file))
    if (blob.binary || blob.too_large || blob.size > maxReadBytes || !blob.content_id)
      throw new Error('File is missing, binary or too large for bounded UTF-8 tools')
    const value = await content(blob.content_id)
    if (contentHash(value) !== blob.content_id)
      throw new Error('Node bytes do not match the exact file content identity')
    return { text: value, content_id: blob.content_id }
  }
  const readPredecessor = async (file: string, expected: string | null) => {
    const cached = lastExactRead.get(client)
    if (git && expected && cached?.file.content_id === expected && cached.key === fileKey(file)) {
      return safe(async () => ({ ...cached.file }))
    }
    return read(file)
  }
  const paged = async <T>(
    work: (cursor?: string) => Promise<{
      entries: T[]
      cursor: string | null
      incomplete: boolean
      omissions: string[]
    }>
  ) => {
    const entries: T[] = [],
      omissions: string[] = []
    let cursor: string | undefined,
      incomplete = false,
      metadata: Record<string, unknown> = {}
    for (let page = 0; page < 64; page++) {
      const batch = await safe(() => work(cursor))
      if (!cursor) metadata = { ...batch }
      entries.push(...batch.entries)
      omissions.push(...batch.omissions)
      incomplete ||= batch.incomplete
      if (!batch.cursor) {
        const result: Record<string, unknown> & {
          entries: T[]
          cursor: string | null
          incomplete: boolean
          omissions: string[]
        } = { ...metadata, entries, cursor: null, incomplete, omissions }
        return result
      }
      if (batch.cursor === cursor) throw new Error('Invalid node cursor')
      cursor = batch.cursor
    }
    throw new Error('Node result exceeds bounded page count; narrow the read')
  }
  return { revision, captureCurrent, content, read, readPredecessor, paged }
}
export type NodeReader = ReturnType<typeof nodeReader>

export async function readFileTool(
  call: NodeToolCall,
  { read }: NodeReader,
  path: string
): Promise<AgentToolResult> {
  const { params, retain } = call
  const result = await read(fileSchema.parse(path))
  if (
    params.start_line !== undefined ||
    params.end_line !== undefined ||
    params.offset !== undefined ||
    params.limit !== undefined
  ) {
    const start = z
      .number()
      .int()
      .min(1)
      .parse(params.start_line ?? params.offset ?? 1)
    const end =
      params.end_line === undefined
        ? params.limit === undefined
          ? undefined
          : start + z.number().int().positive().parse(params.limit) - 1
        : z.number().int().min(start).parse(params.end_line)
    result.text = result.text
      .split('\n')
      .slice(start - 1, end)
      .join('\n')
  }
  return retain(result)
}

export async function listFilesTool(
  call: NodeToolCall,
  { client, id, git }: NodePlace,
  { captureCurrent, paged, revision }: NodeReader,
  path: string
): Promise<AgentToolResult> {
  const { params, retain, safe } = call
  const repo = client.repository
  if (git) {
    return retain(
      await readWithIgnoredFallback(
        path,
        (ignored) =>
          captureCurrent(async () => {
            const ref = await revision(ignored)
            return paged((cursor) => repo.tree({ worktree_id: id, revision: ref, path, cursor }))
          }),
        params.include_ignored === true
      )
    )
  }
  const entries = []
  let after: string | undefined
  for (let page = 0; page < 64; page++) {
    const result = await safe(() => client.listFiles(id, path, after, 256))
    entries.push(...result.entries)
    if (!result.next) return retain({ entries, incomplete: false, omissions: [] })
    if (after === result.next) throw new Error('Invalid file cursor')
    after = result.next
  }
  throw new Error('Folder listing exceeds bounded page count')
}

export async function searchTool(
  call: NodeToolCall,
  { client, id, git }: NodePlace,
  { captureCurrent, paged, revision }: NodeReader,
  path: string
): Promise<AgentToolResult> {
  const { params, retain, safe } = call
  const repo = client.repository
  const mode = z.enum(['literal', 'regex', 'filename']).parse(params.mode ?? 'literal')
  const query = {
    query: text(params, 'query'),
    mode,
    case_sensitive: params.case_sensitive === true,
    ...(params.glob ? { path_glob: text(params, 'glob') } : {}),
    limit: 100,
  }
  if (!git)
    return retain(
      await paged((cursor) =>
        nodePathCall<Awaited<ReturnType<typeof repo.search>>>(
          client,
          'search',
          { workspace_id: id, ...query, cursor },
          safe
        )
      )
    )
  return retain(
    await readWithIgnoredFallback(
      path,
      (ignored) =>
        captureCurrent(async () => {
          const ref = await revision(ignored)
          return paged((cursor) =>
            repo.search({ worktree_id: id, revision: ref, ...query, cursor })
          )
        }),
      params.include_ignored === true,
      true,
      false
    )
  )
}

export async function gitTool(
  call: NodeToolCall,
  { target, client, id, git }: NodePlace,
  { content, paged, revision }: NodeReader,
  path: string
): Promise<AgentToolResult> {
  const { name, params, guard, retain, safe } = call
  const repo = client.repository
  if (!git) throw new Error('Git tools require a Git worktree')
  const ref = await revision(),
    request = { worktree_id: id, revision: ref }
  switch (name) {
    case 'node_git_status': {
      const supported = supportsCapability(await safe(() => client.describe()), 'node_path_v2')
      return retain({
        target,
        revision: ref,
        ...(await paged((cursor) => {
          const enriched = protocol.RepositoryMethodSchemas['repository.v1.status'].safeParse({
            ...request,
            cursor,
            include_change_details: true,
          })
          return repo.status(supported && enriched.success ? enriched.data : { ...request, cursor })
        })),
      })
    }
    case 'node_git_branches':
      return retain(await paged((cursor) => repo.refs({ worktree_id: id, cursor })))
    case 'node_git_log': {
      const historyPage = async (cursor?: string): Promise<AgentToolResult> => {
        const batch = await safe(() =>
          repo.history({ ...request, cursor, limit: 50, ...(path ? { path } : {}) })
        )
        if (cursor && batch.cursor === cursor) throw new Error('Invalid node cursor')
        guard()
        const nextCursor = batch.cursor
        return call.page(
          JSON.stringify({ ...batch, cursor: null }, null, 2),
          nextCursor ? () => historyPage(nextCursor) : undefined
        )
      }
      return historyPage()
    }
    case 'node_git_blame':
      return retain(
        await paged((cursor) =>
          repo.blame({
            ...request,
            cursor,
            path: fileSchema.parse(path),
            start: params.start as number | undefined,
            count: params.count as number | undefined,
          })
        )
      )
    case 'node_git_diff': {
      const mode = z
        .enum(['staged', 'unstaged', 'endpoint', 'merge-base'])
        .parse(params.mode ?? 'unstaged')
      const base =
        ref.kind === 'working' && ref.head === null && !params.base
          ? { kind: 'empty' as const }
          : await safe(() => repo.resolve({ worktree_id: id, ref: text(params, 'base', 'HEAD') }))
      if (
        base.kind === 'empty' &&
        !supportsCapability(await safe(() => client.describe()), 'node_path_v2')
      )
        throw new Error('This node does not support unborn Git comparisons; update the node')
      const parsed = protocol.RepositoryMethodSchemas['repository.v1.compare'].safeParse({
        worktree_id: id,
        base,
        head: ref,
        mode,
      })
      if (!parsed.success)
        throw new Error(
          'This node protocol does not support an unborn Git comparison; update the node and plugin'
        )
      const comparison = await paged((cursor) => repo.compare({ ...parsed.data, cursor }))
      if (!path) return retain(comparison)
      const blob = await safe(() =>
        repo.patch({
          worktree_id: id,
          comparison_id: z.string().parse(comparison.comparison_id),
          path: fileSchema.parse(path),
        })
      )
      if (!blob.content_id || blob.too_large || blob.binary)
        throw new Error('Patch unavailable or too large')
      return retain({ ...comparison, patch: await content(blob.content_id) })
    }
  }
  throw new Error('Unsupported node tool')
}
