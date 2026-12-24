import type { FileChange } from '@/github/comparison/trees'
import { fullDiff } from '@/github/comparison/text'
import type { DiffFile } from '@/github/api'
import { parsePatch } from '@/github/patch'
import { copyUiField, uiField, UiError, uiFields, uiMessage } from '@/i18n/streamBErrors'
import type { CompareData, ComparisonIndex, PinnedFile, TreeNode } from './model'
import {
  type Commit,
  EMPTY_TREE,
  isStale,
  type NodeReads,
  type NodeRepositoryClient,
  staleComparison,
  summary,
  WORKING_TREE,
} from './nodeReads'
import type { RepositoryComparisonMode } from './source'

// What changed between two states of a worktree. The node pins both sides when it lists the
// files; every patch and count is then read from that one comparison.

const changedStatus = (s: string): FileChange['status'] =>
  s.startsWith('A') || s === '??'
    ? 'added'
    : s.startsWith('D')
      ? 'removed'
      : s.startsWith('R')
        ? 'renamed'
        : s.startsWith('T')
          ? 'type changed'
          : 'modified'

/** The files one commit changed; those of a first commit are all of them. */
export async function commitFiles(reads: NodeReads, c: Commit): Promise<DiffFile[]> {
  // The page shows the files alone: no commit lists, and no lookups of ids the node just named.
  return c.parents.length
    ? await diffFiles(
        reads,
        await listChanges(
          reads,
          reads.remember({ kind: 'commit', commit: c.parents[0] }),
          reads.remember({ kind: 'commit', commit: c.commit })
        )
      )
    : await rootCommitFiles(reads, c.commit)
}
async function rootCommitFiles(reads: NodeReads, ref: string): Promise<DiffFile[]> {
  const tree = await reads.tree(ref),
    files: DiffFile[] = []
  const walk = async (node: TreeNode): Promise<void> => {
    if (node.kind === 'dir') {
      await tree.expand(node)
      for (const child of node.children ?? []) await walk(child)
      return
    }
    if (files.length >= 4096) throw new UiError(uiMessage('streamBError.88e5c20cd0'))
    const file: DiffFile = {
      path: node.path,
      status: 'added',
      additions: 0,
      deletions: 0,
      hash: node.path,
      reviewComments: [],
      blobUrl: reads.navigation.file(ref, node.path),
    }
    file.loadPatch = async () => {
      const blob = await reads.blob(ref, node.path)
      if (blob.note) {
        copyUiField(blob, 'note', file, 'diffNote')
        return
      }
      const lines = blob.text.match(/[^\n]*\n|[^\n]+$/g) ?? []
      if (lines.length > 100000) throw new UiError(uiMessage('streamBError.b0f4afdb21'))
      file.patch = `--- /dev/null\n+++ b/${node.path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => '+' + line.replace(/\n$/, '')).join('\n')}`
      file.additions = lines.length
    }
    files.push(file)
  }
  await walk(tree.root)
  return files
}
async function listChanges(
  reads: NodeReads,
  base: string,
  head: string,
  mode: RepositoryComparisonMode = 'endpoint'
) {
  const from = base === EMPTY_TREE ? { kind: 'empty' as const } : await reads.at(base)
  let to = await reads.at(head)
  console.debug('[Abele] node comparison: manifest requested', { base, head, mode, from, to })
  const ask = () =>
    reads.read(() =>
      reads.client.repository.compare({ ...reads.target, base: from, head: to, mode })
    )
  let first: Awaited<ReturnType<typeof ask>>
  try {
    first = await ask()
  } catch (error) {
    if (!isStale(error)) throw error
    if (to.kind !== 'working') throw staleComparison()
    // The current files moved on since they were observed: compare them as they are now.
    console.debug('[Abele] node comparison: the current files changed, observing them again')
    reads.observeAgain()
    to = await reads.at(WORKING_TREE)
    first = await ask().catch((again) => {
      throw isStale(again) ? staleComparison() : again
    })
  }
  const rest = first.cursor
    ? await reads
        .pages((cursor) =>
          reads.client.repository.compare({
            ...reads.target,
            base: from,
            head: to,
            mode,
            cursor: cursor ?? first.cursor!,
          })
        )
        .catch((error) => {
          throw isStale(error) ? staleComparison() : error
        })
    : { entries: [], incomplete: false, omissions: [] }
  console.debug('[Abele] node comparison: manifest answered', {
    comparison: first.comparison_id,
    base: first.base,
    head: first.head,
    mode: first.mode,
    files: first.entries.length + rest.entries.length,
  })
  if (first.incomplete || rest.incomplete)
    throw new Error([...first.omissions, ...rest.omissions].join(' · ') || 'Incomplete comparison')
  return { ...first, entries: [...first.entries, ...rest.entries] }
}
type Manifest = Awaited<ReturnType<typeof listChanges>>
async function diffFiles(reads: NodeReads, manifest: Manifest): Promise<DiffFile[]> {
  const ref = reads.remember(manifest.head)
  return manifest.entries.map((e) => {
    const file: DiffFile = {
      path: e.path,
      status: changedStatus(e.status),
      ...(e.index !== undefined
        ? {
            staged: ![' ', '?'].includes(e.index),
            unstaged: ![' ', '!'].includes(e.worktree ?? ' '),
            untracked: e.index === '?',
          }
        : {}),
      additions: 0,
      deletions: 0,
      countsPending: true,
      hash: e.path,
      blobUrl: reads.navigation.file(
        e.status.startsWith('D') && manifest.base.kind !== 'empty'
          ? reads.remember(manifest.base)
          : ref,
        e.path
      ),
      reviewComments: [],
    }
    let pending: Promise<void> | undefined
    file.loadPatch = () =>
      (pending ??= reads
        .read(async () => {
          const blob = await reads.client.repository.patch({
            ...reads.target,
            comparison_id: manifest.comparison_id,
            path: e.path,
          })
          const patch = blob.content_id
            ? await reads.content(blob.content_id, 8 * 1024 * 1024)
            : undefined
          reads.assertCurrent()
          file.patch = patch
          uiField(file, 'diffNote', !patch ? uiMessage('streamBError.d2999e7b21') : undefined)
          const lines = patch ? parsePatch(patch) : []
          file.additions = lines.filter((l) => l.type === 'add').length
          file.deletions = lines.filter((l) => l.type === 'del').length
          // A file with no text patch has no lines to count: its counts stay unknown, never 0.
          file.countsPending = !patch
        })
        .catch((error) => {
          pending = undefined
          console.debug('[Abele] node comparison: patch unavailable', {
            comparison: manifest.comparison_id,
            head: manifest.head,
            mode: manifest.mode,
            path: e.path,
            error,
          })
          throw isStale(error) ? staleComparison() : error
        }))
    return file
  })
}
export async function compare(
  reads: NodeReads,
  base: string | undefined,
  head: string,
  direct = true,
  mode?: RepositoryComparisonMode,
  baseName?: string
): Promise<CompareData> {
  const from = base ?? (await reads.defaultBranch()),
    manifest = await listChanges(reads, from, head, mode ?? (direct ? 'endpoint' : 'merge-base'))
  const baseSha = manifest.base.kind === 'empty' ? EMPTY_TREE : reads.remember(manifest.base),
    headSha = reads.remember(manifest.head)
  // History belongs to the commit graph, not the lifetime of a working-file observation.
  // A concurrent index refresh must not invalidate an otherwise complete comparison.
  const historyRevision =
    manifest.head.kind === 'working'
      ? manifest.head.head
        ? { kind: 'commit' as const, commit: manifest.head.head }
        : undefined
      : manifest.head
  const headHistory = !historyRevision
    ? { entries: [] as Commit[], cursor: null as string | null, incomplete: false }
    : await reads.read(() =>
        reads.client.repository.history({ ...reads.target, revision: historyRevision, limit: 100 })
      )
  const baseRevision = manifest.base
  const baseHistory =
    baseRevision.kind === 'empty'
      ? { entries: [] as Commit[], cursor: null as string | null, incomplete: false }
      : await reads.read(() =>
          reads.client.repository.history({ ...reads.target, revision: baseRevision, limit: 100 })
        )
  const baseCommits = new Set(baseHistory.entries.map((c) => c.commit))
  const commits = headHistory.entries.filter((c) => !baseCommits.has(c.commit)).map(summary)
  let divergence:
    | Awaited<ReturnType<NonNullable<NodeRepositoryClient['nodePath']>['divergence']>>
    | undefined
  if (manifest.head.kind === 'working' && reads.client.nodePath) {
    const supported =
      !reads.client.describe ||
      (await import('@/node/NodePathClientPort'))
        .supportedNodePathCapabilities(await reads.read(() => reads.client.describe!()))
        .includes('node_path_v2')
    if (supported)
      divergence = await reads.read(() =>
        reads.client.nodePath!.divergence({
          ...reads.target,
          ...(base && base !== EMPTY_TREE ? { base_ref: base } : {}),
        })
      )
  }
  return uiFields(
    {
      base: baseSha,
      ...(baseName && baseName !== baseSha ? { baseName } : {}),
      head: headSha,
      direct: manifest.mode !== 'merge-base',
      mode: manifest.mode,
      status: manifest.entries.length ? 'changed' : 'identical',
      aheadBy: divergence?.ahead ?? null,
      behindBy: divergence?.behind ?? null,
      totalCommits: commits.length,
      commits,
      commitsComplete:
        !headHistory.cursor &&
        !baseHistory.cursor &&
        !headHistory.incomplete &&
        !baseHistory.incomplete,
      files: await diffFiles(reads, manifest),
      filesComplete: true,
      additions: 0,
      deletions: 0,
      headSha,
      mergeBaseSha: baseSha,
      url: reads.navigation.comparison(baseSha, headSha, direct, manifest.mode, baseName),
      note:
        manifest.head.kind === 'working'
          ? 'Files can change while you look. Refresh to update.'
          : manifest.mode === 'merge-base'
            ? 'Changes since the common ancestor.'
            : undefined,
    },
    {
      note:
        manifest.head.kind === 'working'
          ? uiMessage('streamBError.b2d5677c39')
          : manifest.mode === 'merge-base'
            ? uiMessage('streamBError.f3d48d14b9')
            : undefined,
    }
  )
}
export async function comparison(
  reads: NodeReads,
  base: string,
  head: string,
  signal?: AbortSignal
): Promise<ComparisonIndex> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const manifest = await listChanges(reads, base, head),
    baseSha = manifest.base.kind === 'empty' ? EMPTY_TREE : reads.remember(manifest.base),
    targetSha = reads.remember(manifest.head)
  const before = await reads.tree(baseSha),
    after = await reads.tree(targetSha)
  const changes: FileChange[] = manifest.entries.map((e) => ({
    path: e.path,
    status: changedStatus(e.status),
    ...(e.status.startsWith('A') || e.status === '??'
      ? {}
      : { base: { name: e.path.split('/').pop()!, path: e.path, kind: 'file' as const } }),
    ...(e.status.startsWith('D')
      ? {}
      : { target: { name: e.path.split('/').pop()!, path: e.path, kind: 'file' as const } }),
  }))
  const index: ComparisonIndex = {
    baseSha,
    targetSha,
    base: before,
    target: after,
    changes,
    counts: new Map(),
  }
  return index
}
export async function comparisonFile(
  reads: NodeReads,
  index: ComparisonIndex,
  path: string,
  large = false,
  signal?: AbortSignal
): Promise<PinnedFile> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const change = index.changes.find((e) => e.path === path) ?? {
    path,
    status: 'unchanged' as const,
    base: { name: path.split('/').pop()!, path, kind: 'file' as const },
    target: { name: path.split('/').pop()!, path, kind: 'file' as const },
  }
  const readSide = async (ref: string) => {
    const revision = await reads.at(ref),
      blob = await reads.read(() =>
        reads.client.repository.blob({ ...reads.target, revision, path, larger: large })
      )
    if (blob.content_id) reads.rememberContent(ref, path, blob.content_id)
    return blob.binary
      ? { kind: 'binary' as const }
      : !blob.content_id
        ? { kind: 'unsupported' as const }
        : {
            kind: 'text' as const,
            text: await reads.content(blob.content_id, large ? 16 * 1024 * 1024 : 1024 * 1024),
          }
  }
  const before = change.base ? await readSide(index.baseSha) : { kind: 'text' as const, text: '' },
    after = change.target ? await readSide(index.targetSha) : { kind: 'text' as const, text: '' }
  const text =
    before.text !== undefined && after.text !== undefined
      ? fullDiff(before.text, after.text)
      : undefined
  if (text)
    index.counts.set(path, {
      state: 'ready',
      additions: text.additions,
      deletions: text.deletions,
    })
  reads.assertCurrent()
  return uiFields(
    {
      baseSha: index.baseSha,
      targetSha: index.targetSha,
      path,
      index,
      change,
      before,
      after,
      text,
      note: !text ? 'Binary or large file · open each side separately.' : undefined,
      canLoadLarge: !text && !large,
    },
    { note: !text ? uiMessage('streamBError.9da9b97d87') : undefined }
  )
}
