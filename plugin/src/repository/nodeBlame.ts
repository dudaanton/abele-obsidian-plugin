import type { BlameRange, CommitSummary } from './model'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { type NodeReads, type NodeRepositoryClient, summary, WORKING_TREE } from './nodeReads'

// Tabs share the node's read capacity. Keep room for file and tree reads as well.
const blameCommitQueues = new WeakMap<
  NodeRepositoryClient,
  { active: number; waiting: (() => void)[] }
>()
async function withBlameCommitSlot<T>(client: NodeRepositoryClient, read: () => Promise<T>) {
  let queue = blameCommitQueues.get(client)
  if (!queue) blameCommitQueues.set(client, (queue = { active: 0, waiting: [] }))
  if (queue.active >= 2) await new Promise<void>((resolve) => queue.waiting.push(resolve))
  else ++queue.active
  try {
    return await read()
  } finally {
    const next = queue.waiting.shift()
    if (next) next()
    else --queue.active
  }
}

/** Who last changed each line, as ranges of one commit. */
export async function blame(reads: NodeReads, ref: string, path: string): Promise<BlameRange[]> {
  const revision = await reads.at(ref)
  const load = (start: number) =>
    reads.pages(
      (cursor) =>
        reads.client.repository.blame({
          ...reads.target,
          revision,
          path,
          start,
          count: 1500,
          cursor,
        }),
      1500
    )
  const page = await load(1)
  let batch = page,
    bytes = JSON.stringify(page.entries).length
  // Count selects a line range; cursors only paginate within that range.
  while (batch.entries.length === 1500) {
    batch = await load(batch.entries.at(-1)!.line + 1)
    bytes += JSON.stringify(batch.entries).length
    if (page.entries.length + batch.entries.length > 100000 || bytes > 4 * 1024 * 1024)
      throw new UiError(uiMessage('streamBError.b930e16c73'))
    page.entries.push(...batch.entries)
  }
  // Blame lines carry identities and authors only. Read immutable commit metadata without
  // loading each commit's changed files, and share it across every range of that commit.
  const commits = [...new Set(page.entries.flatMap((line) => (line.commit ? [line.commit] : [])))]
  const metadata = new Map<string, CommitSummary>()
  for (let from = 0; from < commits.length; from += 2) {
    await Promise.all(
      commits.slice(from, from + 2).map(async (commit): Promise<void> => {
        const result = await withBlameCommitSlot(reads.client, () =>
          reads.read(async () => {
            for (let attempt = 0; attempt < 3; ++attempt) {
              reads.assertCurrent()
              try {
                return await reads.client.repository.commit({
                  ...reads.target,
                  revision: { kind: 'commit', commit },
                })
              } catch (error) {
                reads.assertCurrent()
                if (
                  attempt === 2 ||
                  !error ||
                  typeof error !== 'object' ||
                  (error as { code?: unknown }).code !== 'resource_busy'
                ) {
                  console.debug('[Abele] node blame: commit metadata unavailable', commit, error)
                  return undefined
                }
                console.debug(
                  '[Abele] node blame: retrying busy commit metadata',
                  commit,
                  attempt + 1
                )
                await new Promise((resolve) => window.setTimeout(resolve, 50 * (attempt + 1)))
              }
            }
          })
        )
        if (result) metadata.set(commit, summary(result))
      })
    )
  }
  const ranges: BlameRange[] = []
  for (const line of page.entries) {
    const sha = line.commit ?? '',
      previous = ranges.at(-1)
    if (previous && previous.commit.sha === sha && previous.end + 1 === line.line)
      previous.end = line.line
    else
      ranges.push({
        start: line.line,
        end: line.line,
        commit: metadata.get(sha) ?? {
          sha,
          author: line.commit ? line.author : 'Uncommitted',
          message: line.commit ? '' : WORKING_TREE,
          date: '',
        },
      })
  }
  return ranges
}
