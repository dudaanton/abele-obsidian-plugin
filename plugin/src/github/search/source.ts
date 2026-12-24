import { UiError, uiMessage, uiFields } from '@/i18n/streamBErrors'

import { agentText } from '@/i18n/streamBText'
/**
 * Where searchable code comes from: the commit a tab stands on, the file list at that commit, the
 * whole repository at it as an in-memory index, and — for a repository too big to download —
 * GitHub's own code search, which only knows the default branch.
 */
import { type GithubClient, GithubError } from '../client'

import { commitSha } from '../api'
import { gunzip } from './tar'
import { IndexCache, RepoIndex, indexKey, type SearchResult } from './repoIndex'
import type { LineMatch } from './textSearch'

export interface RepoRef {
  host: string
  owner: string
  repo: string
}

const repoPath = (r: RepoRef) =>
  `/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`

/** The branch a repository opens on, for a tab — an issue, a discussion — that names no commit. */
export async function defaultBranch(client: GithubClient, repo: RepoRef): Promise<string> {
  const data = await client.get<{ default_branch?: string }>(
    repoPath(repo),
    uiFields(
      {
        what: agentText('streamB.theRepository.60b3b0'),
      },
      { what: uiMessage('streamB.theRepository.60b3b0') }
    )
  )
  return data.default_branch ?? 'main'
}

/** The full SHA of a ref, or of the default branch when there is none. */
export async function resolveSha(
  client: GithubClient,
  repo: RepoRef,
  ref?: string
): Promise<string> {
  return commitSha(client, repo, ref || (await defaultBranch(client, repo)))
}

export interface TreeFile {
  path: string
  size: number
}

export interface TreeListing {
  files: TreeFile[]
  /** GitHub stopped listing — past 100,000 entries or 7 MB of answer. */
  truncated: boolean
  /** The files' sizes added up, uncompressed. */
  totalBytes: number
}

/** Every file at a commit, with its size, in one request. */
export async function loadTree(
  client: GithubClient,
  repo: RepoRef,
  sha: string
): Promise<TreeListing> {
  const data = await client.get<{
    tree?: Array<{ path: string; type: string; size?: number }>
    truncated?: boolean
  }>(
    `${repoPath(repo)}/git/trees/${encodeURIComponent(sha)}?recursive=1`,
    uiFields(
      {
        what: agentText('streamB.theRepositorySFileList.9791ab'),
      },
      { what: uiMessage('streamB.theRepositorySFileList.9791ab') }
    )
  )
  const files = (data.tree ?? [])
    .filter((e) => e.type === 'blob')
    .map((e) => ({ path: e.path, size: e.size ?? 0 }))
  return {
    files,
    truncated: !!data.truncated,
    totalBytes: files.reduce((n, f) => n + f.size, 0),
  }
}

/** File names that match: every word of the query somewhere in the path, or a glob. */
export function matchFileNames(files: TreeFile[], query: string, limit = 200): TreeFile[] {
  const q = query.trim().toLowerCase()
  if (!q) return files.slice(0, limit)
  const words = q.split(/\s+/)
  const scored: Array<{ file: TreeFile; score: number }> = []
  for (const file of files) {
    const path = file.path.toLowerCase()
    if (!words.every((w) => path.includes(w))) continue
    const name = path.slice(path.lastIndexOf('/') + 1)
    // The name itself matching beats a folder that happens to contain the word.
    const score = (words.every((w) => name.includes(w)) ? 0 : 1) * 1e6 + path.length
    scored.push({ file, score })
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((s) => s.file)
}

export class TooLargeError extends UiError {
  constructor(
    readonly totalBytes: number,
    readonly limitBytes: number,
    readonly truncated: boolean
  ) {
    super(
      truncated
        ? uiMessage('streamBError.bcb47435bb')
        : uiMessage('streamBError.52ab21f79c', { v0: mb(totalBytes), v1: mb(limitBytes) })
    )
    this.name = 'TooLargeError'
  }
}

export const mb = (bytes: number) =>
  `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`

import type { Stage } from '@/repository/search'
export type { Stage } from '@/repository/search'

export interface IndexRequest {
  limitBytes: number
  signal?: AbortSignal
  onStage?: (stage: Stage) => void
}

/** Every repository index built this session, shared by the tabs and the agent. */
export const indexes = new IndexCache()
const building = new Map<string, Promise<RepoIndex>>()
let generation = 0

/** Drop private source and invalidate archives still being unpacked after a token change. */
export function forgetCodeIndexes(): void {
  generation++
  indexes.clear()
  building.clear()
}

/**
 * The whole repository at a commit, searchable. Built once a session per commit — the archive is
 * downloaded, unpacked and kept as text — and refused, before anything is downloaded, when the
 * files at that commit add up to more than the limit.
 */
export async function repoIndex(
  client: GithubClient,
  repo: RepoRef,
  sha: string,
  request: IndexRequest
): Promise<RepoIndex> {
  client.assertCurrent?.()
  const startedIn = generation
  const key = `${client.cacheNamespace}:${indexKey(repo.host, repo.owner, repo.repo, sha)}`
  const cached = indexes.get(key)
  if (cached) return cached
  // Two asks for the same commit — a search and a definition lookup — share one download.
  let pending = building.get(key)
  if (pending === undefined) {
    pending = build(client, repo, sha, request)
    building.set(key, pending)
    void pending.then(
      (index) => {
        if (building.get(key) === pending) building.delete(key)
        if (startedIn !== generation) return
        // A guarded client can revoke capability while the archive is being unpacked. The
        // awaiting caller below reports that refusal; this independent callback must not reject.
        let current = false
        try {
          current = client.isCurrent !== false
        } catch {
          return
        }
        if (current) indexes.set(key, index)
      },
      () => {
        if (building.get(key) === pending) building.delete(key)
      }
    )
  }
  const index = await pending
  if (startedIn !== generation) throw new UiError(uiMessage('streamBError.908ff82a4d'))
  if (client.isCurrent === false) client.assertCurrent()
  if (request.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  return index
}

async function build(
  client: GithubClient,
  repo: RepoRef,
  sha: string,
  { limitBytes, onStage }: IndexRequest
): Promise<RepoIndex> {
  onStage?.('listing')
  const tree = await loadTree(client, repo, sha)
  if (tree.truncated || tree.totalBytes > limitBytes) {
    throw new TooLargeError(tree.totalBytes, limitBytes, tree.truncated)
  }
  onStage?.('downloading')
  const t0 = performance.now()
  const { bytes: archive } = await client.bytes(
    `${repoPath(repo)}/tarball/${encodeURIComponent(sha)}`,
    uiFields(
      { what: agentText('streamB.theRepositorySArchive.3dc412') },
      { what: uiMessage('streamB.theRepositorySArchive.3dc412') }
    )
  )
  const t1 = performance.now()
  onStage?.('unpacking')
  const tar = await gunzip(new Uint8Array(archive))
  const t2 = performance.now()
  onStage?.('indexing')
  const index = await RepoIndex.fromTarAsync(tar)
  console.debug(
    '[Abele] GitHub code index built',
    `${repo.owner}/${repo.repo}@${sha.slice(0, 7)}`,
    {
      files: index.files.length,
      binary: index.binary,
      oversized: index.oversized,
      archiveMB: +(archive.byteLength / 1048576).toFixed(1),
      tarMB: +(tar.length / 1048576).toFixed(1),
      textMB: +(index.bytes / 1048576).toFixed(1),
      downloadMs: Math.round(t1 - t0),
      unpackMs: Math.round(t2 - t1),
      indexMs: Math.round(performance.now() - t2),
    }
  )
  return index
}

/** An index already built for this commit, if there is one; never downloads. */
export const cachedIndex = (
  client: GithubClient,
  repo: RepoRef,
  sha: string
): RepoIndex | undefined => {
  if (client.isCurrent === false) return undefined
  client.assertCurrent?.()
  return indexes.get(`${client.cacheNamespace}:${indexKey(repo.host, repo.owner, repo.repo, sha)}`)
}

/**
 * GitHub's own code search, for a repository too big to download. It searches only the default
 * branch, takes no regular expressions, needs a token and gives fragments rather than line
 * numbers — so each result is the file, with the fragment GitHub matched in it.
 */
export async function githubCodeSearch(
  client: GithubClient,
  repo: RepoRef,
  query: string,
  limit = 50
): Promise<SearchResult & { fragments: Record<string, string[]> }> {
  if (!client.hasToken) {
    throw new GithubError(
      'auth',
      "GitHub's code search needs a token. Add one in Abele settings → GitHub."
    )
  }
  const q = `${query} repo:${repo.owner}/${repo.repo}`
  const data = await client.get<{
    total_count?: number
    items?: Array<{ path: string; text_matches?: Array<{ fragment?: string }> }>
  }>(
    `/search/code?q=${encodeURIComponent(q)}&per_page=${Math.min(100, limit)}`,
    uiFields(
      {
        accept: 'application/vnd.github.text-match+json',
        what: agentText('streamB.codeSearch.999710'),
      },
      { what: uiMessage('streamB.codeSearch.999710') }
    )
  )
  const items = data.items ?? []
  const fragments: Record<string, string[]> = {}
  for (const item of items) {
    fragments[item.path] = (item.text_matches ?? []).map((m) => m.fragment ?? '').filter(Boolean)
  }
  return {
    files: items.map((i) => ({ path: i.path, matches: [] as LineMatch[] })),
    total: data.total_count ?? items.length,
    capped: (data.total_count ?? 0) > items.length,
    searched: 0,
    fragments,
  }
}
