import { uiFields, uiMessage, uiFieldMessage, type UiMessage } from '@/i18n/streamBErrors'

import { uiProblemMessage, problems, secondary, withFallback } from './sections'

import { agentText } from '@/i18n/streamBText'
import type { CommitSummary, CommitData, BlobData } from '@/repository/model'
export type { CommitSummary, CommitData, BlobData } from '@/repository/model'
/**
 * What the GitHub views show, fetched and put in one shape.
 *
 * The raw API objects are large and differ between REST and GraphQL; the views get these plain
 * records instead, which also makes them easy to build from fixtures in tests.
 */
import { repoWeb } from './origin'
import { discussionState, issueState, pullState } from './itemState'
import { GithubClient, GithubError } from './client'
import { blobCandidates, diffAnchorHash, type GithubTarget } from './urls'
import {
  graphqlComments,
  graphqlCommits,
  graphqlFiles,
  graphqlReviewComments,
  graphqlReviews,
  avatarOf,
  login,
  REVIEW_STATES,
  reviewLocation,
  reviewShown,
  type Listed,
  type PathComment,
  type RawFile,
} from './graphql'

type Of<K extends GithubTarget['kind']> = Extract<GithubTarget, { kind: K }>

import type {
  Label,
  Comment,
  IssueData,
  Conversation,
  PullData,
  DiffFile,
  FilesData,
  DiscussionData,
} from '@/repository/conversation'
export type {
  Label,
  Comment,
  ItemHead,
  IssueData,
  Conversation,
  PullData,
  DiffFile,
  FilesData,
  DiscussionData,
} from '@/repository/conversation'

// `any` below is the API's own JSON, read once here and never passed on.

type RepoLike = { owner: string; repo: string }

const repoPath = (translationItem: RepoLike) =>
  `/repos/${encodeURIComponent(translationItem.owner)}/${encodeURIComponent(translationItem.repo)}`

const labels = (raw: any[] | undefined): Label[] =>
  (raw ?? [])
    .map((l: any) => (typeof l === 'string' ? { name: l, color: '' } : l))
    .map((l) => ({
      name: l.name,
      color: l.color ?? '',
    }))

const issueComment = (c: any): Comment => ({
  id: String(c.id),
  author: login(c.user),
  avatar: avatarOf(c.user),
  body: c.body ?? '',
  createdAt: c.created_at,
  anchor: `issuecomment-${c.id}`,
  url: c.html_url,
})

const EMPTY: Listed<Comment> = { items: [], complete: true }

/** An item's conversation comments: `/issues/N/comments`, for an issue and a pull request alike. */
const conversationComments = (
  client: GithubClient,
  translationItem: Of<'issue'> | Of<'pull'>,
  what: string
) =>
  secondary(
    client,
    EMPTY,
    async () => {
      const { items, complete } = await client.list<any>(
        `${repoPath(translationItem)}/issues/${translationItem.number}/comments`,
        { what }
      )
      return { items: items.map(issueComment), complete }
    },
    () =>
      graphqlComments(
        client,
        translationItem,
        translationItem.kind === 'pull' ? 'pullRequest' : 'issue',
        what
      )
  )

/**
 * An issue's comments. They are only ever shown under the issue, read with the same token, so a
 * refusal of them is said as a refusal of this one request, not of the token (see `problemText`).
 */
export async function loadIssueConversation(
  client: GithubClient,
  translationItem: Of<'issue'>
): Promise<Conversation> {
  const comments = await conversationComments(client, translationItem, "the issue's comments")
  return uiFields(
    {
      comments: comments.value.items,
      complete: comments.value.complete,
      problem: problems([comments.error], 'Issues'),
    },
    { problem: uiProblemMessage([comments.error], 'Issues') }
  )
}

export async function loadPullConversation(
  client: GithubClient,
  translationItem: Of<'pull'>
): Promise<Conversation> {
  const [comments, reviews] = await Promise.all([
    conversationComments(client, translationItem, "the pull request's comments"),
    secondary(
      client,
      EMPTY,
      async () => {
        const { items, complete } = await client.list<any>(
          `${repoPath(translationItem)}/pulls/${translationItem.number}/reviews`,
          uiFields(
            { what: agentText('streamB.thePullRequestSReviews.c14282') },
            { what: uiMessage('streamB.thePullRequestSReviews.c14282') }
          )
        )
        return {
          items: items.filter((r: any) => reviewShown(r.state, r.body)).map(review),
          complete,
        }
      },
      () => graphqlReviews(client, translationItem)
    ),
  ])
  return uiFields(
    {
      comments: [...comments.value.items, ...reviews.value.items].sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt)
      ),
      complete: comments.value.complete && reviews.value.complete,
      problem: problems([comments.error, reviews.error], 'Pull requests'),
    },
    { problem: uiProblemMessage([comments.error, reviews.error], 'Pull requests') }
  )
}

const review = (r: any): Comment => ({
  id: `review-${r.id}`,
  author: login(r.user),
  avatar: avatarOf(r.user),
  body: r.body ?? '',
  createdAt: r.submitted_at,
  anchor: `pullrequestreview-${r.id}`,
  badge: REVIEW_STATES[r.state] ?? undefined,
  url: r.html_url,
})

/** The issue itself decides whether there is a tab; its comments only whether they are shown. */
export async function loadIssue(
  client: GithubClient,
  translationItem: Of<'issue'>
): Promise<IssueData> {
  const [issue, conversation] = await Promise.all([
    client.get<any>(
      `${repoPath(translationItem)}/issues/${translationItem.number}`,
      uiFields(
        {
          what: agentText('streamB.theIssue.f53d52'),
        },
        { what: uiMessage('streamB.theIssue.f53d52') }
      )
    ),
    loadIssueConversation(client, translationItem),
  ])
  return uiFields(
    {
      title: issue.title,
      number: issue.number,
      url: issue.html_url,
      author: login(issue.user),
      authorAvatar: avatarOf(issue.user),
      createdAt: issue.created_at,
      state: issueState(issue),
      labels: labels(issue.labels),
      body: issue.body ?? '',
      comments: conversation.comments,
      commentsComplete: conversation.complete,
      commentsProblem: conversation.problem,
      isPull: !!issue.pull_request,
    },
    { commentsProblem: uiFieldMessage(conversation, 'problem') }
  )
}

/** The pull request itself decides whether there is a tab; each of its sections only itself. */
export async function loadPull(
  client: GithubClient,
  translationItem: Of<'pull'>
): Promise<PullData> {
  const [pull, conversation] = await Promise.all([
    client.get<any>(
      `${repoPath(translationItem)}/pulls/${translationItem.number}`,
      uiFields(
        {
          what: agentText('streamB.thePullRequest.a620e4'),
        },
        { what: uiMessage('streamB.thePullRequest.a620e4') }
      )
    ),
    loadPullConversation(client, translationItem),
  ])

  return uiFields(
    {
      title: pull.title,
      number: pull.number,
      url: pull.html_url,
      author: login(pull.user),
      authorAvatar: avatarOf(pull.user),
      createdAt: pull.created_at,
      state: pullState(pull),
      labels: labels(pull.labels),
      body: pull.body ?? '',
      comments: conversation.comments,
      commentsComplete: conversation.complete,
      commentsProblem: conversation.problem,
      base: pull.base?.ref ?? '',
      head: pull.head?.label ?? pull.head?.ref ?? '',
      headSha: pull.head?.sha,
      baseSha: pull.base?.sha,
      additions: pull.additions ?? 0,
      deletions: pull.deletions ?? 0,
      changedFiles: pull.changed_files ?? 0,
      commitsCount: pull.commits ?? 0,
    },
    { commentsProblem: uiFieldMessage(conversation, 'problem') }
  )
}

export async function diffFiles(
  raw: any[],
  reviewComments: PathComment[] = [],
  diffNote?: string,
  diffNoteMessage?: UiMessage
): Promise<DiffFile[]> {
  return Promise.all(
    raw.map(async (f: any) =>
      uiFields(
        {
          path: f.filename,
          previousPath: f.previous_filename,
          status: f.status,
          additions: f.additions ?? 0,
          deletions: f.deletions ?? 0,
          patch: f.patch,
          hash: await diffAnchorHash(f.filename),
          blobUrl: f.blob_url,
          reviewComments: reviewComments.filter((c) => c.path === f.filename).map((c) => c.comment),
          diffNote,
        },
        { diffNote: diffNoteMessage }
      )
    )
  )
}

const restReviewComment = (c: any): PathComment => ({
  path: c.path,
  comment: {
    id: `rc-${c.id}`,
    author: login(c.user),
    avatar: avatarOf(c.user),
    body: c.body ?? '',
    createdAt: c.created_at,
    anchor: `discussion_r${c.id}`,
    location: reviewLocation(c.side, c.line, c.original_line),
    url: c.html_url,
  },
})

const NO_DIFFS =
  'GitHub refused the diffs to this token. The list of files came through its GraphQL API, which does not carry diffs; open the pull request on GitHub to read them.'

/**
 * The changed files, and their review comments beside them. The files are this section's own
 * item — refused both ways, the section says so — while refused review comments leave the
 * files shown without them.
 */
export async function loadPullFiles(
  client: GithubClient,
  translationItem: Of<'pull'>
): Promise<FilesData> {
  const base = `${repoPath(translationItem)}/pulls/${translationItem.number}`
  const [files, reviewComments] = await Promise.all([
    withFallback<{ files: RawFile[]; complete: boolean; diffNote?: string }>(
      client,
      async () => {
        const { items, complete } = await client.list<any>(
          `${base}/files`,
          uiFields(
            {
              what: agentText('streamB.thePullRequestSChangedFiles.670acf'),
            },
            { what: uiMessage('streamB.thePullRequestSChangedFiles.670acf') }
          )
        )
        return { files: items, complete }
      },
      async () =>
        uiFields(
          { ...(await graphqlFiles(client, translationItem)), diffNote: NO_DIFFS },
          { diffNote: uiMessage('streamBError.edafd9ed12') }
        )
    ),
    secondary<Listed<PathComment>>(
      client,
      { items: [], complete: true },
      async () => {
        const { items, complete } = await client.list<any>(
          `${base}/comments`,
          uiFields(
            {
              what: agentText('streamB.thePullRequestSReviewComments.c7c06e'),
            },
            { what: uiMessage('streamB.thePullRequestSReviewComments.c7c06e') }
          )
        )
        return { items: items.map(restReviewComment), complete }
      },
      () => graphqlReviewComments(client, translationItem)
    ),
  ])
  return uiFields(
    {
      files: await diffFiles(
        files.files,
        reviewComments.value.items,
        files.diffNote,
        uiFieldMessage(files, 'diffNote')
      ),
      complete: files.complete,
      reviewCommentsProblem: problems([reviewComments.error], 'Pull requests'),
    },
    { reviewCommentsProblem: uiProblemMessage([reviewComments.error], 'Pull requests') }
  )
}

/** A commit from REST: by its account when git's author is linked to one. */
export const restCommit = (c: any): CommitSummary => ({
  sha: c.sha,
  message: c.commit?.message ?? '',
  author: c.author?.login ?? c.commit?.author?.name ?? 'unknown',
  login: c.author?.login || undefined,
  avatar: avatarOf(c.author),
  date: c.commit?.author?.date ?? '',
})

export async function loadPullCommits(
  client: GithubClient,
  translationItem: Of<'pull'>
): Promise<CommitSummary[]> {
  return withFallback(
    client,
    async () => {
      const { items } = await client.list<any>(
        `${repoPath(translationItem)}/pulls/${translationItem.number}/commits`,
        uiFields(
          {
            what: agentText('streamB.thePullRequestSCommits.a26e4d'),
          },
          { what: uiMessage('streamB.thePullRequestSCommits.a26e4d') }
        )
      )
      return items.map(restCommit)
    },
    () => graphqlCommits(client, translationItem)
  )
}

/** How many files GitHub sends with a commit, how many it has at all, and a page of the rest. */
const COMMIT_FILES = 300
const MAX_COMMIT_FILES = 3000
const COMMIT_FILES_PAGE = 100

export async function loadCommit(
  client: GithubClient,
  translationItem: Of<'commit'>
): Promise<CommitData> {
  const path = `${repoPath(translationItem)}/commits/${encodeURIComponent(translationItem.sha)}`
  const what = uiFields(
    {
      what: agentText('streamB.theCommit.5479d7'),
    },
    { what: uiMessage('streamB.theCommit.5479d7') }
  )
  const c = await client.get<any>(path, what)
  const files: any[] = [...(c.files ?? [])]
  let complete = files.length < COMMIT_FILES
  const seen = new Set(files.map((file) => file.filename))
  while (!complete && files.length < MAX_COMMIT_FILES) {
    const page = Math.floor(files.length / COMMIT_FILES_PAGE) + 1
    let batch: any[]
    try {
      const answer = await client.get<any>(
        `${path}?per_page=${COMMIT_FILES_PAGE}&page=${page}`,
        what
      )
      batch = answer.files ?? []
    } catch (e) {
      // The first files came; the rest refused is a shorter list, not a failed tab.
      console.debug('[Abele] A page of a commit could not be read', e)
      break
    }
    const more = batch.filter((file) => !seen.has(file.filename))
    // A server that repeats itself instead of going on: nothing says what is missing.
    if (more.length < batch.length) break
    for (const file of more) seen.add(file.filename)
    files.push(...more)
    complete = batch.length < COMMIT_FILES_PAGE
  }
  return {
    ...restCommit(c),
    parentSha: c.parents?.[0]?.sha,
    url: c.html_url,
    files: await diffFiles(files),
    complete,
  }
}

const DISCUSSION_QUERY = `
query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    discussion(number: $number) {
      title number url body createdAt closed isAnswered
      author { login avatarUrl }
      category { name }
      labels(first: 20) { nodes { name color } }
      comments(first: 100) {
        totalCount
        nodes {
          id databaseId body createdAt isAnswer url
          author { login avatarUrl }
          replies(first: 50) {
            totalCount
            nodes { id databaseId body createdAt url author { login avatarUrl } }
          }
        }
      }
    }
  }
}`

export async function loadDiscussion(
  client: GithubClient,
  translationItem: Of<'discussion'>
): Promise<DiscussionData> {
  const data = await client.graphql<any>(
    DISCUSSION_QUERY,
    { owner: translationItem.owner, repo: translationItem.repo, number: translationItem.number },
    'the discussion'
  )
  const d = data.repository?.discussion
  if (!d) throw new GithubError('not-found', 'GitHub has no such discussion in this repository.')

  const reply = (r: any): Comment => ({
    id: r.id,
    author: login(r.author),
    avatar: avatarOf(r.author),
    body: r.body ?? '',
    createdAt: r.createdAt,
    anchor: r.databaseId ? `discussioncomment-${r.databaseId}` : undefined,
    url: r.url,
  })

  const comments: Comment[] = (d.comments?.nodes ?? []).map((c: any) => ({
    ...reply(c),
    badge: c.isAnswer ? 'Answer' : undefined,
    replies: (c.replies?.nodes ?? []).map(reply),
    moreReplies: Math.max(0, (c.replies?.totalCount ?? 0) - (c.replies?.nodes?.length ?? 0)),
  }))

  return {
    title: d.title,
    number: d.number,
    url: d.url,
    author: login(d.author),
    authorAvatar: avatarOf(d.author),
    createdAt: d.createdAt,
    state: discussionState(d),
    labels: labels(d.labels?.nodes),
    body: d.body ?? '',
    category: d.category?.name ?? '',
    comments,
    totalComments: d.comments?.totalCount ?? comments.length,
  }
}

/**
 * A file at a ref. The address does not say where the ref ends and the path begins, so each split
 * is asked in turn, the shortest ref first — branch names are usually one segment — and the first
 * one GitHub has an answer for wins.
 */
/**
 * The full SHA of the commit a branch, tag or short SHA points at now, for a link that must not
 * move when the branch does. A full SHA is its own answer and costs no request.
 */
export async function commitSha(
  client: GithubClient,
  repo: RepoLike,
  ref: string
): Promise<string> {
  if (/^[0-9a-f]{40}$/i.test(ref)) return ref.toLowerCase()
  const sha = await client.get<string>(
    `${repoPath(repo)}/commits/${encodeURIComponent(ref)}`,
    uiFields(
      {
        accept: 'application/vnd.github.sha',
        text: true,
        what: agentText('streamB.theCommitTheFileWasReadAt.96ab0d'),
      },
      { what: uiMessage('streamB.theCommitTheFileWasReadAt.96ab0d') }
    )
  )
  return shaOf(sha)
}

/**
 * The SHA out of the answer: the bare SHA the `sha` media type asks for, or — from a server that
 * answered with the whole commit instead — the `sha` inside it.
 */
function shaOf(answer: string): string {
  const text = answer.trim()
  if (!text.startsWith('{')) return text
  try {
    const sha: unknown = (JSON.parse(text) as { sha?: unknown }).sha
    if (typeof sha === 'string') return sha
  } catch {
    // Not JSON after all; the text is the answer.
  }
  return text
}

const isFolderListing = (text: string): boolean => {
  if (!text.trimStart().startsWith('[')) return false
  try {
    const parsed: unknown = JSON.parse(text)
    return (
      Array.isArray(parsed) &&
      parsed.every((e) => typeof e === 'object' && e !== null && 'type' in e && '_links' in e)
    )
  } catch {
    return false
  }
}

/** A `blob/…` link that names a folder: the tab lists the folder, as GitHub redirects to it. */
export class FolderError extends GithubError {
  constructor(
    readonly ref: string,
    readonly path: string
  ) {
    super('other', `${path} is a folder, not a file.`)
    this.name = 'FolderError'
  }
}

export async function loadBlob(
  client: GithubClient,
  translationItem: Of<'blob'>
): Promise<BlobData> {
  let lastError: unknown = null
  // Capped: a deep path with no match would otherwise cost one request per segment.
  for (const { ref, path } of blobCandidates(translationItem.rest).slice(0, 6)) {
    try {
      const text = await client.fileText(translationItem, path, ref, 'the file')
      // A folder answers with its listing — a README's link to `packages/core` is one.
      if (isFolderListing(text)) throw new FolderError(ref, path)
      return {
        ref,
        path,
        text,
        url: `${repoWeb(translationItem)}/blob/${translationItem.rest.join('/')}`,
      }
    } catch (e) {
      // Only "no such ref or path" means try the next split; anything else is the answer.
      if (!(e instanceof GithubError) || e.kind !== 'not-found') throw e
      lastError = e
    }
  }
  throw lastError ?? new GithubError('not-found', 'GitHub has no such file.')
}
