import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { responseSchema } from '@abele/channel-protocol'
import type { NodeClient } from '@abele/node-client'
import { RepositoryBlobSchema, type RepositoryRevision } from '@abele/node-protocol'
import type { CommitSummary, FileChange } from '@/components/nodeWork/types'
import { readWithIgnoredFallback } from './ignoredRead'
import { readNodeText } from './NodeFilesModel'
import { isNodeImagePath, NODE_IMAGE_MAX_BYTES, readNodeImage } from './nodeImagePreview'
import type {
  KnownPathRead,
  PathChange,
  PathDocument,
  PathFileStage,
  PathTarget,
} from './NodePathPort'
import { changeKind, incompleteRead, pathPages, pathStatus, type PathNode } from './nodePathWire'

/** How many lines a unified patch adds and removes, its file headers aside. */
const diffLines = (diff: string): { added: number; removed: number } => {
  const lines = diff.split('\n')
  return {
    added: lines.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
    removed: lines.filter((line) => line.startsWith('-') && !line.startsWith('---')).length,
  }
}

type StatusEntries = Awaited<ReturnType<NodeClient['repository']['status']>>['entries']

/**
 * A file's bytes and both sides of its change, pinned to one observation: from the working tree,
 * the index, a commit or a branch against its base. Keeps nothing between reads.
 */
export class NodePathContentReader {
  constructor(
    private readonly node: PathNode,
    /** The changes at a revision, shared with whoever else reads them. */
    private readonly status: (
      target: PathTarget,
      revision: RepositoryRevision
    ) => Promise<StatusEntries>
  ) {}
  async readFile(
    target: PathTarget,
    path: string,
    stage?: PathFileStage,
    frozen?: RepositoryRevision,
    known?: KnownPathRead
  ): Promise<PathDocument> {
    if (typeof stage === 'object') return this.readCommittedFile(target, path, stage.base)
    if (target.kind === 'workspace') {
      const blob = await this.node.client.readFile(target.id, path)
      if (blob.binary)
        return {
          target,
          path,
          text: '',
          contentId: blob.content_id,
          image: await readNodeImage(path, blob, (offset) =>
            this.node.client.readContent(target.id, blob.content_id!, offset)
          ),
        }
      if (!blob.content_id || blob.large || blob.too_large)
        throw new UiError(uiMessage('streamBError.23d06ee9cc'))
      return {
        target,
        path,
        contentId: blob.content_id,
        text: await readNodeText(
          (offset) => this.node.client.readContent(target.id, blob.content_id!, offset),
          1024 * 1024
        ),
      }
    }
    await this.node.describe()
    const revision =
      frozen ??
      known?.revision ??
      (await this.node.client.repository.observe({ worktree_id: target.id })).revision
    // Both reads are pinned to the same observation. Status must not delay the blob/content
    // round trips; a missing blob is expected only for an authoritatively deleted file.
    const changes = frozen
      ? Promise.resolve([])
      : known?.changes
        ? Promise.resolve(known.changes)
        : this.status(target, revision).then((entries) => entries.map(pathStatus))
    const params = { worktree_id: target.id, revision, path }
    const blob = readWithIgnoredFallback(
      path,
      async (ignored) => {
        if (!ignored || revision.kind !== 'working' || !this.node.client.request)
          return this.node.client.repository.blob(params)
        const value = await this.node.client.request('repository.v1.blob', {
          ...params,
          include_ignored: true,
        })
        const blob = responseSchema(RepositoryBlobSchema).parse(value)
        return { ...blob, content_id: blob.content_id ?? null }
      },
      false,
      false
    )
    const comparison = changes.then(async (entries) => {
      const observedChange = entries.find((entry) => entry.path === path)
      if (!observedChange) return undefined
      const change = { ...observedChange }
      if (change.kind === 'conflict') {
        // An unmerged index has several sides, not a reversible two-way patch. Citations
        // still open the working file verbatim, including any conflict markers.
        if (stage === 'staged') throw new UiError(uiMessage('streamBError.6e57d7786b'))
        return undefined
      }
      const mode = stage ?? (change.stage === 'staged' ? 'staged' : 'unstaged')
      if (
        change.kind === 'deleted' &&
        mode === 'staged' &&
        revision.kind === 'working' &&
        revision.head &&
        isNodeImagePath(path)
      ) {
        const base = await this.gitPreview(target, { kind: 'commit', commit: revision.head }, path)
        if (base.image) return { change, mode, unstaged: '', diff: '', base }
      }
      const metadata = await blob.catch((): undefined => undefined)
      if (metadata?.binary || (metadata?.requires_larger_load && isNodeImagePath(path)))
        return { change, mode, unstaged: '', diff: '' }
      const [unstaged, staged] = await Promise.all([
        change.stage !== 'staged' ? this.patch(target, revision, path, 'unstaged') : '',
        mode === 'staged' ? this.patch(target, revision, path, 'staged') : '',
      ])
      return { change, mode, unstaged, diff: mode === 'unstaged' ? unstaged : staged }
    })
    const [compared, bytes] = await Promise.all([
      comparison,
      blob
        .then((value) => this.previewBlob(target, revision, path, value))
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error })
        ),
    ])
    let loaded: Pick<PathDocument, 'text' | 'contentId' | 'image'>
    const base = compared && 'base' in compared ? compared.base : undefined
    if (base) loaded = base
    else if (compared?.change.kind === 'deleted') loaded = { text: '', contentId: null }
    else if ('error' in bytes) throw bytes.error
    else loaded = bytes.value
    if (loaded.image && compared?.mode === 'staged' && compared.change.stage === 'partly')
      throw new UiError(uiMessage('streamBError.a3b91e1549'))
    if (loaded.image)
      return {
        ...loaded,
        target,
        path,
        revision,
        ...(compared ? { change: { ...compared.change, stage: compared.mode, binary: true } } : {}),
      }
    if (!compared) return { ...loaded, target, path, revision }
    const { change, mode, unstaged, diff } = compared
    const indexText = unstaged ? reverseNodePatch(loaded.text, unstaged) : loaded.text
    const after = mode === 'unstaged' ? loaded.text : indexText
    const before = diff ? reverseNodePatch(after, diff) : after
    change.before = before
    change.after = after
    Object.assign(change, diffLines(diff))
    change.stage = mode
    return {
      ...loaded,
      text: change.kind === 'deleted' ? before : loaded.text,
      target,
      path,
      revision,
      change,
    }
  }
  private async readCommittedFile(
    target: PathTarget,
    path: string,
    base: string
  ): Promise<PathDocument> {
    if (target.kind !== 'worktree' || !base)
      throw new Error('A committed diff requires a repository base.')
    const repository = this.node.client.repository
    const [from, observed] = await Promise.all([
      repository.resolve({ worktree_id: target.id, ref: base }),
      repository.observe({ worktree_id: target.id }),
    ])
    const at = observed.revision
    const head = at.kind === 'commit' ? at.commit : at.head
    if (!head) throw new Error('The branch has no commits to compare.')
    const revision = { kind: 'commit' as const, commit: head }
    let comparisonId = ''
    const entries = await pathPages(async (cursor) => {
      const page = await repository.compare({
        worktree_id: target.id,
        base: from,
        head: revision,
        mode: 'merge-base',
        cursor,
      })
      comparisonId = page.comparison_id
      return page
    })
    const entry = entries.find((entry) => entry.path === path)
    if (!entry)
      throw new Error(
        'This file is no longer changed against the selected base. Refresh the changes.'
      )
    const kind = changeKind(entry.status)
    const loaded =
      kind === 'deleted'
        ? { text: '', contentId: null }
        : await this.gitPreview(target, revision, path)
    const patch = await repository.patch({
      worktree_id: target.id,
      comparison_id: comparisonId,
      path,
    })
    const change: PathChange = { path, kind, before: '', after: '', added: 0, removed: 0 }
    if (patch.binary || loaded.image) {
      change.binary = true
    } else {
      if (!patch.content_id) throw new UiError(uiMessage('streamBError.8647963b04'))
      const diff = await readNodeText(
        (offset) =>
          repository.content({ worktree_id: target.id, content_id: patch.content_id!, offset }),
        8 * 1024 * 1024
      )
      change.after = loaded.text
      change.before = reverseNodePatch(loaded.text, diff)
      Object.assign(change, diffLines(diff))
    }
    return {
      ...loaded,
      text: kind === 'deleted' ? change.before : loaded.text,
      target,
      path,
      revision,
      change,
    }
  }
  private async textBlob(
    target: PathTarget,
    blob: Awaited<ReturnType<NodeClient['repository']['blob']>>
  ) {
    if (!blob.content_id || blob.binary || blob.requires_larger_load || blob.too_large)
      throw new UiError(
        blob.binary ? uiMessage('streamBError.3cdea71657') : uiMessage('streamBError.9ba095fdb1')
      )
    return {
      text: await readNodeText(
        (offset) =>
          this.node.client.repository.content({
            worktree_id: target.id,
            content_id: blob.content_id!,
            offset,
          }),
        1024 * 1024
      ),
      contentId: blob.content_id,
    }
  }
  private async commitText(
    target: PathTarget,
    revision: RepositoryRevision,
    path: string
  ): Promise<{ text: string; binary: boolean; previewNote?: string }> {
    const blob = await this.node.client.repository.blob({ worktree_id: target.id, revision, path })
    if (blob.binary) return { text: '', binary: true }
    if (blob.requires_larger_load || blob.too_large)
      return {
        text: '',
        binary: false,
        previewNote: 'This file needs an explicit larger load in the repository browser.',
      }
    return { ...(await this.textBlob(target, blob)), binary: false }
  }
  private async gitPreview(
    target: PathTarget,
    revision: RepositoryRevision,
    path: string
  ): Promise<Pick<PathDocument, 'text' | 'contentId' | 'image'>> {
    const blob = await this.node.client.repository.blob({ worktree_id: target.id, revision, path })
    return this.previewBlob(target, revision, path, blob)
  }
  private async previewBlob(
    target: PathTarget,
    revision: RepositoryRevision,
    path: string,
    blob: Awaited<ReturnType<NodeClient['repository']['blob']>>
  ): Promise<Pick<PathDocument, 'text' | 'contentId' | 'image'>> {
    if (isNodeImagePath(path)) {
      if (blob.size > NODE_IMAGE_MAX_BYTES || blob.too_large)
        throw new UiError(uiMessage('streamBError.b98a7f8f5f'))
      if (blob.requires_larger_load)
        blob = await this.node.client.repository.blob({
          worktree_id: target.id,
          revision,
          path,
          larger: true,
        })
    }
    if (!blob.binary) return this.textBlob(target, blob)
    return {
      text: '',
      contentId: blob.content_id,
      image: await readNodeImage(path, blob, (offset) =>
        this.node.client.repository.content({
          worktree_id: target.id,
          content_id: blob.content_id!,
          offset,
        })
      ),
    }
  }
  private async patch(
    target: PathTarget,
    revision: RepositoryRevision,
    path: string,
    mode: 'staged' | 'unstaged'
  ): Promise<string> {
    if (revision.kind !== 'working') throw new UiError(uiMessage('streamBError.9bc23eb575'))
    if (!revision.head && !this.node.capabilities().includes('node_path_v2'))
      throw new UiError(uiMessage('streamBError.aecd43ae62'))
    const manifest = await this.node.client.repository.compare({
      worktree_id: target.id,
      base: revision.head ? { kind: 'commit', commit: revision.head } : { kind: 'empty' },
      head: revision,
      mode,
    })
    if (manifest.incomplete)
      throw incompleteRead(manifest.omissions, uiMessage('streamBMeta.fdaefbc963'))
    const blob = await this.node.client.repository.patch({
      worktree_id: target.id,
      comparison_id: manifest.comparison_id,
      path,
    })
    if (!blob.content_id || blob.binary) throw new UiError(uiMessage('streamBError.8647963b04'))
    return readNodeText(
      (offset) =>
        this.node.client.repository.content({
          worktree_id: target.id,
          content_id: blob.content_id!,
          offset,
        }),
      8 * 1024 * 1024
    )
  }
  async readCommitFile(
    target: PathTarget,
    commit: CommitSummary,
    file: FileChange
  ): Promise<FileChange> {
    const empty: { text: string; binary: boolean; previewNote?: string } = {
      text: '',
      binary: false,
    }
    const before =
      file.kind === 'added' || !commit.parent
        ? empty
        : await this.commitText(target, { kind: 'commit', commit: commit.parent }, file.path)
    const after =
      file.kind === 'deleted'
        ? empty
        : await this.commitText(target, { kind: 'commit', commit: commit.hash }, file.path)
    const binary = before.binary || after.binary
    const previewNote = before.previewNote ?? after.previewNote
    return {
      path: file.path,
      kind: file.kind,
      before: binary || previewNote ? '' : before.text,
      after: binary || previewNote ? '' : after.text,
      ...(binary ? { binary: true } : {}),
      ...(previewNote ? { previewNote } : {}),
      added: 0,
      removed: 0,
    }
  }
}

/** Reverse a retained unified patch against its exact after bytes; never guess on mismatch. */
export function reverseNodePatch(text: string, patch: string): string {
  const output = text ? text.split('\n') : []
  const afterHasNewline = text.endsWith('\n')
  if (afterHasNewline) output.pop()
  const lines = patch.split('\n')
  // An untracked empty file has a creation header and no lines to reverse.
  if (
    text === '' &&
    lines.length === 3 &&
    lines[0] === '--- /dev/null' &&
    /^\+\+\+ "b\/(?:[^"\\]|\\.)+"$/.test(lines[1]) &&
    lines[2] === ''
  )
    return text
  const hunks: { start: number; after: string[]; before: string[]; beforeNoNewline?: boolean }[] =
    []
  let current: (typeof hunks)[number] | undefined
  let beforeHasNewline = afterHasNewline || !text
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (match) {
      current = { start: Number(match[1]) === 0 ? 0 : Number(match[1]) - 1, after: [], before: [] }
      hunks.push(current)
      continue
    }
    if (!current) continue
    if (line.startsWith('\\ No newline')) {
      if (lines[i - 1]?.startsWith('-') || lines[i - 1]?.startsWith(' '))
        current.beforeNoNewline = true
      continue
    }
    if (line.startsWith(' ')) {
      current.after.push(line.slice(1))
      current.before.push(line.slice(1))
    } else if (line.startsWith('+')) current.after.push(line.slice(1))
    else if (line.startsWith('-')) current.before.push(line.slice(1))
  }
  if (
    !hunks.length &&
    /^similarity index 100%$/m.test(patch) &&
    /^rename from /m.test(patch) &&
    /^rename to /m.test(patch)
  )
    return text
  if (!hunks.length && patch.trim()) throw new UiError(uiMessage('streamBError.aa6abd6309'))
  const afterLength = output.length
  for (const hunk of hunks.reverse()) {
    if (hunk.start + hunk.after.length === afterLength && hunk.before.length)
      beforeHasNewline = !hunk.beforeNoNewline
    if (
      output.slice(hunk.start, hunk.start + hunk.after.length).join('\n') !== hunk.after.join('\n')
    )
      throw new UiError(uiMessage('streamBError.0e5dd7f8f9'))
    output.splice(hunk.start, hunk.after.length, ...hunk.before)
  }
  return output.length ? output.join('\n') + (beforeHasNewline ? '\n' : '') : ''
}
