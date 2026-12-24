/**
 * A GitHub Enterprise Server on 127.0.0.1, answering what a GitHub tab asks for `acme/widgets`:
 * the REST API under `/api/v3`, GraphQL at `/api/graphql`, from `fakeGithubRepo.ts`.
 *
 * Run as its own process (`startFakeGithub` in `githubLive.ts` bundles and spawns it): the test
 * worker blocks its event loop on every `obsidian eval`, and a server inside it would leave the
 * app's requests waiting on the very call that waits for them.
 *
 * Every request is logged to stdout as `GET <path>`, so a test can tell which were made.
 *
 * Started with `legacy` as its second argument it is an older Enterprise Server: it knows only
 * the long-standing media types. `raw+json` and `sha` fall through to the default answer — for a
 * file the contents API's JSON object with the file in base64, for a commit the whole commit —
 * and a file over `LEGACY_LARGE` bytes stands for one past the contents API's 1 MB: its object
 * carries no content, and only the git blobs API has it. `no-raw` is the same server ignoring
 * every raw type as well, so that the client's own decoding is what shows the file. `no-archive`
 * refuses the repository's archive, so nothing can index it.
 *
 * Like GitHub, it refuses every API request that does not name its client in a User-Agent.
 */
import { createHash } from 'node:crypto'
import { installFixtureRebind } from './fixtureRebind'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { deflateSync } from 'node:zlib'
import {
  BASE_SHA,
  DISCUSSION,
  HEAD_FILES,
  HEAD_SHA,
  ISSUE,
  ISSUE_COMMENT,
  LATE_COMMENT,
  OWNER,
  PEOPLE,
  PULL,
  REPO,
  SLASHED_BRANCH,
  TAG,
  FIRST_SHA,
  changedFiles,
  filesAt as repositoryFilesAt,
  fixtures,
  foldersOf,
  tarball,
} from './fakeGithubRepo'

import { wideGithubReadme } from './wideGithubReadme'

const port = Number(process.argv[2] ?? 0)
const mode = process.argv[3] ?? ''
const legacy = mode === 'legacy' || mode === 'no-raw'
/** The services check the spelling of a ref before looking for it. */
const canNameRef = (ref: string) =>
  !/[\s~^:?*[\\]|\.\.|@\{|\/\/|[/.]$/.test(ref) &&
  ref.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'))
const fixtureFilesAt = (ref: string, web: string) => {
  const files = repositoryFilesAt(ref)
  if (files && mode === 'pinned')
    return {
      ...files,
      'surviving/keep.ts': 'kept source\n',
      ...(files === HEAD_FILES ? {} : { 'surviving/old.ts': 'deleted source\n' }),
      ...(files === HEAD_FILES
        ? {
            'sample-replacement': 'new\n',
            'sample-directory/new.ts': 'new\n',
            'renamed-new.ts': 'renamed original\n',
          }
        : {
            'sample-replacement/old.ts': 'old\n',
            'sample-directory': 'old\n',
            'renamed-old.ts': 'renamed original\n',
          }),
      'src/worker.ts':
        Array.from(
          { length: 3000 },
          (_, i) =>
            `export const sample${i} = '${i % 10 === 0 && files === HEAD_FILES ? 'after' : 'before'} value with enough text for worker computation'`
        ).join('\n') + '\n',
    }
  return files && mode === 'wide-readme'
    ? { ...files, 'src/README.md': wideGithubReadme(web) }
    : files
}
const accountOf = (req: IncomingMessage): 'one' | 'two' | 'anonymous' =>
  req.headers.authorization === 'Bearer invented-connection-one'
    ? 'one'
    : req.headers.authorization === 'Bearer invented-connection-two'
      ? 'two'
      : 'anonymous'
/** The size that stands for the contents API's 1 MB in legacy mode: `src/long.ts` is over it. */
const LEGACY_LARGE = 10_000

/** The media types asked for, without their parameters. */
const mediaTypes = (accept: string) => accept.split(',').map((t) => t.split(';')[0].trim())
const RAW_TYPES: string[] =
  mode === 'no-raw'
    ? []
    : legacy
      ? ['application/vnd.github.raw', 'application/vnd.github.v3.raw']
      : [
          'application/vnd.github.raw',
          'application/vnd.github.v3.raw',
          'application/vnd.github.raw+json',
        ]

/** Git's own name for a file's contents. */
const blobSha = (text: string) =>
  createHash('sha1')
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest('hex')

const treeSha = (files: Record<string, string>, path: string) =>
  blobSha(
    Object.entries(files)
      .filter(([p]) => p.startsWith(`${path}/`))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([p, text]) => `${p}:${blobSha(text)}`)
      .join('\n')
  )

/** GitHub wraps its base64 at 60 columns. */
const base64 = (text: string) =>
  Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/(.{60})/g, '$1\n')

/** The contents API's default answer for a file. */
function contentsObject(path: string, text: string, web: string) {
  const size = Buffer.byteLength(text)
  const large = legacy && size > LEGACY_LARGE
  return {
    type: 'file',
    name: path.split('/').pop(),
    path,
    sha: blobSha(text),
    size,
    url: `${web}/api/v3/repos/${OWNER}/${REPO}/contents/${path}`,
    html_url: `${web}/${OWNER}/${REPO}/blob/main/${path}`,
    git_url: `${web}/api/v3/repos/${OWNER}/${REPO}/git/blobs/${blobSha(text)}`,
    download_url: null,
    encoding: large ? 'none' : 'base64',
    content: large ? '' : base64(text),
    _links: {},
  }
}

function send(res: ServerResponse, status: number, body: unknown, type = 'application/json') {
  const bytes = Buffer.isBuffer(body)
    ? body
    : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': String(bytes.length) })
  res.end(bytes)
}

const notFound = (res: ServerResponse) =>
  send(res, 404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' })

/** The words of a search, without its qualifiers (`repo:…`, `in:title`). */
const searchWords = (q: string) =>
  q
    .toLowerCase()
    .replace(/"/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !w.includes(':'))

const titleMatches = (title: string, q: string) => {
  const words = searchWords(q)
  return words.length > 0 && words.every((w) => title.toLowerCase().includes(w))
}

/** The qualifiers of a search, `is:open` → ['is', 'open']. */
const qualifiers = (q: string) =>
  q
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.includes(':'))
    .map((w) => w.split(':') as [string, string])

/** Whether an item passes the qualifiers a list tab writes: kind, state, author, label. */
function passes(
  item: {
    state: string
    user?: { login?: string }
    labels?: { name: string }[]
    pull_request?: unknown
  },
  q: string
) {
  return qualifiers(q).every(([key, value]) => {
    if (key === 'is') {
      if (value === 'pr') return !!item.pull_request
      if (value === 'issue') return !item.pull_request
      if (value === 'open' || value === 'closed') return item.state === value
      if (value === 'merged') return false
      return true
    }
    if (key === 'author') return item.user?.login === value
    if (key === 'label')
      return (item.labels ?? []).some((l) => l.name.toLowerCase() === value.replace(/"/g, ''))
    return true
  })
}

/**
 * GitHub's issue search, over the one pull request and the one issue there are: by the words of
 * their titles when there are words, and by the qualifiers a list tab writes.
 */
function searchIssues(res: ServerResponse, url: URL, web: string) {
  const f = fixtures(web)
  const q = url.searchParams.get('q') ?? ''
  const words = searchWords(q)
  const all = [{ ...f.pull, pull_request: { merged_at: null } }, { ...f.issue }].filter(
    (i) => (words.length ? titleMatches(i.title, q) : true) && passes(i, q)
  )
  const perPage = Number(url.searchParams.get('per_page') ?? 30)
  return send(res, 200, {
    total_count: all.length,
    incomplete_results: false,
    items: all.slice(0, perPage),
  })
}

/** A list is served whole on its first page, as a short page that says it is the last. */
const page = (url: URL, items: unknown[]) =>
  Number(url.searchParams.get('page') ?? 1) > 1 ? [] : items

/** CRC-32, for the chunks of a PNG. */
function crc32(bytes: Buffer): number {
  let c = ~0
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

/** A square PNG of one colour — a person's picture, told apart from the others by its colour. */
function avatarPng(login: string): Buffer {
  const hue = [...login].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 360, 7)
  const [r, g, b] = [0, 120, 240].map((shift) =>
    Math.round(127 + 100 * Math.cos(((hue + shift) * Math.PI) / 180))
  )
  const size = login === 'sample-wide.png' ? 1600 : 40
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(size).fill([r, g, b]).flat())])
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function rest(req: IncomingMessage, res: ServerResponse, url: URL, web: string) {
  const f = fixtures(web)
  const filesAt = (ref: string) => fixtureFilesAt(ref, web)
  const accept = String(req.headers.accept ?? '')
  if (url.pathname === '/api/v3/user') {
    const account = accountOf(req)
    if (mode === 'accounts' && account === 'anonymous')
      return send(res, 401, { message: 'Bad credentials' })
    res.setHeader('X-RateLimit-Limit', '5000')
    res.setHeader('X-RateLimit-Remaining', account === 'two' ? '4900' : '100')
    return send(res, 200, {
      login: `sample-account-${account === 'two' ? 'two' : 'one'}`,
      avatar_url: `${web}/avatars/u/sample`,
    })
  }
  if (url.pathname === '/api/v3/search/issues') return searchIssues(res, url, web)
  // The account's own repositories and the starred ones: this one, and a starred one to tell apart.
  if (url.pathname === '/api/v3/user/repos') return send(res, 200, page(url, [f.repo]))
  if (url.pathname === '/api/v3/user/starred')
    return send(
      res,
      200,
      page(url, [{ name: 'gadgets', owner: { login: 'other' }, description: 'Starred elsewhere.' }])
    )
  if (url.pathname === '/api/v3/search/repositories') {
    const words = searchWords(url.searchParams.get('q') ?? '')
    const items = words.every((w) => REPO.includes(w)) ? [f.repo] : []
    return send(res, 200, { total_count: items.length, items })
  }
  const profile = /^\/api\/v3\/users\/([^/]+)$/.exec(url.pathname)
  if (profile) {
    const login = decodeURIComponent(profile[1])
    if (!(login in PEOPLE)) return notFound(res)
    return send(res, 200, { login, name: PEOPLE[login], avatar_url: `${web}/avatars/u/${login}` })
  }
  const picture = /^\/avatars\/u\/([^/]+)$/.exec(url.pathname)
  if (picture) return send(res, 200, avatarPng(picture[1]), 'image/png')
  const prefix = `/api/v3/repos/${OWNER}/${REPO}`
  if (!url.pathname.startsWith(prefix)) return notFound(res)
  const path = decodeURIComponent(url.pathname.slice(prefix.length))

  if (path === '') return send(res, 200, f.repo)
  // What the front page asks for once it is up.
  if (path === '/languages') return send(res, 200, f.languages)
  if (path === '/releases/latest') return send(res, 200, f.release)
  if (path === '/tags') return send(res, 200, [{ name: TAG }])
  if (path === '/labels') return send(res, 200, [{ name: 'bug' }, { name: 'enhancement' }])
  if (path === '/milestones') return send(res, 200, [{ title: 'v2' }])
  if (path === '/pulls') return send(res, 200, page(url, [f.pull]))
  if (path === '/issues')
    return send(res, 200, page(url, [{ ...f.pull, pull_request: {} }, f.issue]))
  if (path === `/pulls/${PULL}`) return send(res, 200, f.pull)
  if (path === `/issues/${PULL}`) return send(res, 200, { ...f.pull, pull_request: {} })
  if (path === `/issues/${PULL}/comments`) return send(res, 200, page(url, f.pullComments))
  if (path === `/pulls/${PULL}/reviews`) return send(res, 200, page(url, f.reviews))
  if (path === `/pulls/${PULL}/comments`) return send(res, 200, page(url, f.reviewComments))
  if (path === `/pulls/${PULL}/files`) return send(res, 200, page(url, f.files))
  if (path === `/pulls/${PULL}/commits`) return send(res, 200, page(url, f.commits))
  if (path === `/issues/${ISSUE}`) return send(res, 200, f.issue)
  if (path === `/issues/${ISSUE}/comments`) return send(res, 200, page(url, f.issueComments))
  if (path === '/branches')
    return send(
      res,
      200,
      ['main', 'loader', SLASHED_BRANCH].map((name) => ({ name }))
    )

  // A comparison of two refs the repository knows: head ahead of base by the pull request's commits.
  const compared = /^\/compare\/(.+?)\.\.\.(.+)$/.exec(path)
  if (compared) {
    const [, base, head] = compared
    const before = filesAt(base)
    const after = filesAt(head)
    if (!before || !after) return notFound(res)
    const sha = (ref: string) => (/^[0-9a-f]{40}$/.test(ref) ? ref : HEAD_SHA)
    const same = sha(base) === sha(head)
    const first = Number(url.searchParams.get('page') ?? 1) === 1
    const files = changedFiles(before, after, web, sha(head)).map((file) => ({
      ...file,
      contents_url: `${web}/api/v3/repos/${OWNER}/${REPO}/contents/${file.filename}?ref=${
        file.status === 'removed' ? sha(base) : sha(head)
      }`,
    }))
    return send(res, 200, {
      status: same ? 'identical' : 'ahead',
      ahead_by: same ? 0 : f.commits.length,
      behind_by: 0,
      total_commits: same ? 0 : f.commits.length,
      base_commit: { sha: sha(base) },
      merge_base_commit: { sha: sha(base) },
      html_url: `${web}/${OWNER}/${REPO}/compare/${base}...${head}`,
      commits: same || !first ? [] : f.commits,
      files: same || !first ? [] : files,
    })
  }

  let m = /^\/commits\/(.+)$/.exec(path)
  if (m) {
    // A short SHA is the commit it starts, as GitHub reads one.
    const ref = /^[0-9a-f]{7,39}$/.test(m[1])
      ? ([HEAD_SHA, FIRST_SHA].find((sha) => sha.startsWith(m![1])) ?? m[1])
      : m[1]
    if (accept.includes('vnd.github.sha') && !legacy) {
      return filesAt(ref)
        ? send(
            res,
            200,
            ref === TAG || ref === BASE_SHA ? BASE_SHA : ref === FIRST_SHA ? FIRST_SHA : HEAD_SHA,
            'text/plain'
          )
        : notFound(res)
    }
    const detail = f.commitDetail(ref === 'main' ? HEAD_SHA : ref)
    if (detail) return send(res, 200, detail)
    // An older server answers the `sha` type with the commit; this one has only its SHA to give.
    if (filesAt(ref))
      return send(res, 200, {
        sha: ref === TAG || ref === BASE_SHA ? BASE_SHA : ref === FIRST_SHA ? FIRST_SHA : HEAD_SHA,
      })
    return notFound(res)
  }

  m = /^\/contents(?:\/(.*))?$/.exec(path)
  if (m) {
    const files = filesAt(url.searchParams.get('ref') ?? 'main')
    const file = (m[1] ?? '').replace(/\/$/, '')
    if (!files) return notFound(res)
    if (file in files) {
      if (mediaTypes(accept).some((t) => RAW_TYPES.includes(t)))
        return send(res, 200, files[file], 'application/vnd.github.raw; charset=utf-8')
      return send(res, 200, contentsObject(file, files[file], web))
    }
    // A folder: what is directly in it, folders and files, as the contents API lists them.
    const prefix = file ? `${file}/` : ''
    const inside = Object.keys(files).filter((p) => p.startsWith(prefix))
    if (!inside.length) return notFound(res)
    const names = new Map<string, { type: string; size: number }>()
    for (const p of inside) {
      const [name, ...deeper] = p.slice(prefix.length).split('/')
      names.set(
        name,
        deeper.length
          ? { type: 'dir', size: 0 }
          : { type: 'file', size: Buffer.byteLength(files[p]) }
      )
    }
    return send(
      res,
      200,
      [...names].map(([name, e]) => ({
        name,
        path: `${prefix}${name}`,
        type: e.type,
        size: e.size,
        _links: {},
      }))
    )
  }

  m = /^\/git\/trees\/(.+)$/.exec(path)
  if (m) {
    let files = filesAt(m[1]),
      folder = ''
    if (!files) {
      for (const ref of [HEAD_SHA, BASE_SHA]) {
        const candidates = filesAt(ref)!
        const found = foldersOf(candidates).find((p) => treeSha(candidates, p) === m![1])
        if (found) {
          files = candidates
          folder = found
          break
        }
      }
    }
    if (!files) return notFound(res)
    // Folders' identities depend on descendants, so exact comparisons can skip equal subtrees.
    const tree = [
      ...foldersOf(files).map((p) => ({
        path: p,
        type: 'tree',
        mode: '040000',
        sha: treeSha(files!, p),
      })),
      ...Object.entries(files).map(([p, text]) => ({
        path: p,
        type: 'blob',
        mode: '100644',
        size: Buffer.byteLength(text),
        sha: blobSha(text),
      })),
    ]
    const prefix = folder ? `${folder}/` : ''
    const listing = tree
      .filter((e) => e.path.startsWith(prefix))
      .map((e) => ({ ...e, path: e.path.slice(prefix.length) }))
    const recursive = url.searchParams.get('recursive') === '1'
    return send(res, 200, {
      sha: m[1],
      tree: recursive
        ? mode === 'pinned'
          ? listing.slice(0, 2)
          : listing
        : listing.filter((e) => !e.path.includes('/')),
      truncated: recursive && mode === 'pinned',
    })
  }

  m = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(path)
  if (m) {
    const sha = m[1]
    const text = [...Object.values(filesAt(HEAD_SHA)!), ...Object.values(filesAt(BASE_SHA)!)].find(
      (t) => blobSha(t) === sha
    )
    if (text === undefined) return notFound(res)
    return send(res, 200, {
      sha,
      size: Buffer.byteLength(text),
      url: '',
      encoding: 'base64',
      content: base64(text),
    })
  }

  m = /^\/tarball\/(.+)$/.exec(path)
  if (m) {
    const files = filesAt(m[1])
    if (!files) return notFound(res)
    // A repository whose archive is refused: what the tab can show, it shows; it cannot be indexed.
    if (mode === 'no-archive') return send(res, 403, { message: 'Resource not accessible' })
    return send(
      res,
      200,
      tarball(files, `${OWNER}-${REPO}-${m[1].slice(0, 7)}`),
      'application/gzip'
    )
  }

  return notFound(res)
}

async function graphql(req: IncomingMessage, res: ServerResponse, web: string) {
  let raw = ''
  for await (const chunk of req) raw += String(chunk)
  const { query, variables } = JSON.parse(raw || '{}') as {
    query?: string
    variables?: Record<string, unknown>
  }
  const profiles = query?.includes('user(login:')
  console.log(
    `POST /api/graphql operation=${profiles ? 'profiles' : 'other'}${profiles ? ` logins=${Object.values(variables ?? {}).join(',')}` : ''}${mode === 'accounts' ? ` account=${accountOf(req)}` : ''} body=${JSON.stringify({ query, variables })}`
  )
  if (query?.includes('blame(path:')) {
    const text = fixtureFilesAt(String(variables?.ref ?? 'main'), web)?.[String(variables?.path)]
    if (typeof text !== 'string') return send(res, 200, { data: { repository: { object: null } } })
    const lines = text.trimEnd().split('\n').length
    const ranges = Array.from({ length: Math.ceil(lines / 4) }, (_, i) => ({
      startingLine: i * 4 + 1,
      endingLine: Math.min(lines, i * 4 + 4),
      commit: {
        oid: i % 2 ? FIRST_SHA : HEAD_SHA,
        message: `Sample attribution ${i + 1}\n\nFull sample explanation for this range.`,
        committedDate: '2025-03-04T12:00:00Z',
        author: {
          name: mode === 'long-author' ? 'Alexandria Montgomery-Whitfield' : 'Sample Author',
          user: null,
          avatarUrl: `${web}/avatars/u/sample-author`,
        },
      },
    }))
    return send(res, 200, { data: { repository: { object: { blame: { ranges } } } } })
  }
  // Opening the list first probes repository access. This is not a search or the
  // category query; refusing it prevents the app from issuing either list request.
  if (query?.includes('discussions(first:') && query.includes('totalCount'))
    return send(res, 200, { data: { repository: { discussions: { totalCount: 1 } } } })
  if (query?.includes('type:DISCUSSION')) {
    const d = fixtures(web).discussion
    const q = String(variables?.q ?? '')
    const words = searchWords(q)
    const state = qualifiers(q).find(
      ([k, v]) => k === 'is' && (v === 'open' || v === 'closed')
    )?.[1]
    const matches =
      (words.length ? titleMatches(d.title, q) : true) &&
      (!state || (state === 'closed') === d.closed)
    const nodes = matches ? [d] : []
    return send(res, 200, {
      data: {
        search: {
          discussionCount: nodes.length,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: nodes.slice(0, Number(variables?.n ?? 25)),
        },
      },
    })
  }
  if (query?.includes('discussionCategories'))
    return send(res, 200, {
      data: {
        repository: { discussionCategories: { nodes: [{ name: 'Ideas' }, { name: 'Q&A' }] } },
      },
    })
  if (query?.includes('user(login:')) {
    // The batched lookup of people's names: `u0: user(login: $l0)`, one alias per login.
    const data: Record<string, unknown> = {}
    const errors: unknown[] = []
    for (const [name, login] of Object.entries(variables ?? {})) {
      const alias = `u${name.slice(1)}`
      if (typeof login === 'string' && login in PEOPLE) {
        data[alias] = { login, name: PEOPLE[login], avatarUrl: `${web}/avatars/u/${login}` }
      } else {
        data[alias] = null
        errors.push({ type: 'NOT_FOUND', path: [alias], message: 'Could not resolve to a User' })
      }
    }
    return send(res, 200, { data, ...(errors.length ? { errors } : {}) })
  }
  if (query?.includes('discussion(number') && variables?.number === DISCUSSION)
    return send(res, 200, { data: { repository: { discussion: fixtures(web).discussion } } })
  return send(res, 200, { errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a node' }] })
}

/**
 * The account's notifications, read only with a classic (`ghp_`) token: a comment on the pull request, the issue, the discussion (which
 * GitHub names by title only) and a read one on another repository. Marking read is remembered
 * for the life of the server, and every change moves `Last-Modified`, so an unchanged list is
 * answered 304 the way GitHub answers it.
 */
const readThreads = new Set<string>()
const doneThreads = new Set<string>()
let notificationsChanged = new Date('2026-09-05T10:00:00Z')

function notificationList(web: string) {
  const api = `${web}/api/v3/repos/${OWNER}/${REPO}`
  const f = fixtures(web)
  const all = [
    {
      id: '101',
      reason: 'mention',
      updated_at: '2026-09-04T10:00:00Z',
      subject: {
        title: f.pull.title,
        url: `${api}/pulls/${PULL}`,
        latest_comment_url: `${api}/issues/comments/${LATE_COMMENT}`,
        type: 'PullRequest',
      },
      repository: { full_name: `${OWNER}/${REPO}` },
    },
    {
      id: '102',
      reason: 'assign',
      updated_at: '2026-09-03T10:00:00Z',
      subject: {
        title: f.issue.title,
        url: `${api}/issues/${ISSUE}`,
        latest_comment_url: `${api}/issues/comments/${ISSUE_COMMENT}`,
        type: 'Issue',
      },
      repository: { full_name: `${OWNER}/${REPO}` },
    },
    {
      id: '103',
      reason: 'subscribed',
      updated_at: '2026-09-02T10:00:00Z',
      subject: {
        title: f.discussion.title,
        url: null,
        latest_comment_url: null,
        type: 'Discussion',
      },
      repository: { full_name: `${OWNER}/${REPO}` },
    },
    {
      id: '104',
      reason: 'author',
      updated_at: '2026-09-01T10:00:00Z',
      subject: { title: 'An old question', url: null, latest_comment_url: null, type: 'Issue' },
      repository: { full_name: 'other/gadgets' },
      read: true,
    },
  ]
  return all
    .filter((n) => !doneThreads.has(n.id))
    .map(({ read, ...n }) => ({ ...n, unread: !read && !readThreads.has(n.id) }))
}

async function notifications(req: IncomingMessage, res: ServerResponse, url: URL, web: string) {
  // As GitHub does: only a classic token reads notifications, whatever else another one can.
  if (!String(req.headers.authorization ?? '').startsWith('Bearer ghp_'))
    return send(res, 403, {
      message: 'Resource not accessible by personal access token',
      documentation_url: 'https://docs.github.com/rest/activity/notifications',
    })
  if (url.pathname === '/api/v3/notifications' && req.method === 'PUT') {
    let bytes = ''
    for await (const chunk of req) bytes += chunk
    const body = JSON.parse(bytes || '{}') as { last_read_at?: string; read?: boolean }
    const cutoff = Date.parse(body.last_read_at ?? new Date().toISOString())
    for (const n of notificationList(web)) {
      if (body.read === true || Date.parse(n.updated_at) <= cutoff) readThreads.add(n.id)
    }
    notificationsChanged = new Date()
    return send(res, 202, {
      message: "Unread notifications couldn't be marked in a single request.",
    })
  }
  const thread = /^\/api\/v3\/notifications\/threads\/(\d+)$/.exec(url.pathname)
  if (thread && req.method === 'DELETE') {
    doneThreads.add(thread[1])
    readThreads.add(thread[1])
    notificationsChanged = new Date()
    res.writeHead(204)
    return res.end()
  }
  if (thread && req.method === 'PATCH') {
    readThreads.add(thread[1])
    notificationsChanged = new Date()
    res.writeHead(205)
    return res.end()
  }
  if (url.pathname !== '/api/v3/notifications' || req.method !== 'GET') return notFound(res)
  const lastModified = notificationsChanged.toUTCString()
  const headers = {
    'Last-Modified': lastModified,
    'X-Poll-Interval': '60',
    'X-OAuth-Scopes': 'notifications',
  }
  const since = req.headers['if-modified-since']
  if (since && Date.parse(String(since)) >= Date.parse(lastModified)) {
    res.writeHead(304, headers)
    return res.end()
  }
  const all = url.searchParams.get('all') === 'true'
  const list = notificationList(web).filter((n) => all || n.unread)
  const bytes = Buffer.from(JSON.stringify(page(url, list)))
  res.writeHead(200, {
    ...headers,
    'Content-Type': 'application/json',
    'Content-Length': String(bytes.length),
  })
  res.end(bytes)
}

/** Forgejo 11 response shapes, deliberately distinct from the GitHub personality. */
const nativeRead = new Set<string>()
const nativeComments: Record<
  string,
  { id: number; body: string; user: { login: string }; created_at: string; html_url: string }[]
> = {}
async function forgejo(req: IncomingMessage, res: ServerResponse, url: URL, origin: string) {
  const avatar = /^\/forge\/avatars\/([\w.-]+)\.png$/.exec(url.pathname)
  if (avatar)
    return req.headers.authorization
      ? send(res, 401, {})
      : send(res, 200, avatarPng(avatar[1]), 'image/png')
  const account =
    req.headers.authorization === 'token invented-connection-two'
      ? 'two'
      : req.headers.authorization === 'token invented-connection-one'
        ? 'one'
        : 'anonymous'
  const fail = (status = 404) => send(res, status, { message: 'Sample Forgejo request refused.' })
  if (!url.pathname.startsWith('/forge/api/v1/')) return fail()
  if (req.headers.authorization && account === 'anonymous') return fail(401)
  const route = decodeURIComponent(url.pathname.slice('/forge/api/v1'.length))
  const web = `${origin}/forge`,
    f = fixtures(web)
  if (route.startsWith('/users/'))
    return send(res, 200, {
      login: route.slice(7),
      full_name: 'Sample native profile',
      avatar_url:
        route.slice(7) === 'bob'
          ? 'https://outside.example.test/avatar.png'
          : `${web}/avatars/${route.slice(7)}.png?size=64`,
    })
  if (route === '/notifications' && req.method === 'GET')
    return send(
      res,
      200,
      [
        {
          id: 701,
          unread: !nativeRead.has(account),
          pinned: false,
          updated_at: '2026-01-01T00:00:00Z',
          repository: { full_name: `${OWNER}/${REPO}` },
          subject: {
            title: 'Sample native notification with a long description for narrow screens',
            type: account === 'one' ? 'Release' : 'Issue',
            html_url:
              account === 'one'
                ? `${web}/${OWNER}/${REPO}/releases/tag/sample-v1`
                : `${web}/${OWNER}/${REPO}/issues/${ISSUE}`,
          },
        },
      ].filter((n) => n.unread || url.searchParams.getAll('status-types').includes('read'))
    )
  if (
    (route === '/notifications/threads/701' && req.method === 'PATCH') ||
    (route === '/notifications' && req.method === 'PUT')
  ) {
    nativeRead.add(account)
    return send(res, 205, {})
  }
  if (req.method !== 'GET') {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw || '{}') as {
      body?: string
      title?: string
      head_commit_id?: string
      Do?: string
    }
    const comment = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(route)
    if (req.method === 'POST' && comment && body.body) {
      const made = {
        id: 9801,
        body: body.body,
        user: { login: `sample-account-${account}` },
        created_at: '2026-01-01T00:00:00Z',
        html_url: `${web}/${OWNER}/${REPO}/issues/${comment[1]}#issuecomment-9801`,
      }
      ;(nativeComments[`${account}:${comment[1]}`] ??= []).push(made)
      return send(res, 201, made)
    }
    if (req.method === 'POST' && route.endsWith('/pulls') && body.title)
      return send(res, 201, { number: 15 })
    if (
      req.method === 'POST' &&
      route.endsWith('/merge') &&
      body.Do === 'merge' &&
      body.head_commit_id === HEAD_SHA
    )
      return send(res, 200, { merged: true })
    return fail(422)
  }
  const paged = <T>(rows: T[]) => {
    const size = Number(url.searchParams.get('limit') ?? 50),
      page = Number(url.searchParams.get('page') ?? 1)
    return rows.slice((page - 1) * size, page * size)
  }
  if (route === '/version')
    return send(res, 200, { version: mode === 'gitea' ? '1.24.0' : '11.0.0' })
  if (route === '/user')
    return account === 'anonymous'
      ? fail(401)
      : send(res, 200, { id: account === 'one' ? 1 : 2, login: `sample-account-${account}` })
  const directoryRepo = {
    name: REPO,
    owner: { login: OWNER },
    description: f.repo.description,
    default_branch: 'main',
    stars_count: 1234,
  }
  if (route === '/user/repos' || route === '/user/starred')
    return send(res, 200, paged([directoryRepo]))
  if (route === '/repos/search') return send(res, 200, { ok: true, data: [directoryRepo] })
  const match = new RegExp(`^/repos/${OWNER}/([^/]+)(.*)$`).exec(route)
  if (!match) return fail()
  const [, repository, path] = match
  if (/^\/compare\/[a-f\d]{40}\.\.\.[a-f\d]{40}$/.test(path))
    return send(res, 200, {
      commits: f.commits,
      total_commits: f.commits.length,
      ...(mode === 'gitea' ? {} : { files: f.files.map(({ patch: _patch, ...file }) => file) }),
    })
  if (path === '/labels') return send(res, 200, [{ name: 'sample-label', color: 'abcdef' }])
  if (path === '/milestones') return send(res, 200, [])
  if (
    ![
      'widgets',
      'private-widgets',
      'empty-widgets',
      'partial-widgets',
      'long-widget-repository-with-a-deliberately-descriptive-name',
    ].includes(repository)
  )
    return fail()
  if (repository === 'private-widgets' && account !== 'two') return fail()
  if (!path)
    return send(res, 200, {
      name: repository,
      owner: { login: OWNER },
      description: repository.startsWith('long-')
        ? 'A deliberately long repository description that wraps across narrow screens while keeping the repository identity and account selection readable.'
        : f.repo.description,
      default_branch: 'main',
      stars_count: 1234,
      watchers_count: 7,
      forks_count: 56,
      private: repository === 'private-widgets',
      empty: repository === 'empty-widgets',
      has_issues: true,
    })
  if (repository === 'empty-widgets') {
    if (path === '/languages') return send(res, 200, {})
    if (path === '/issues' || path === '/pulls' || path === '/branches' || path === '/tags')
      return send(res, 200, [])
    return fail()
  }
  if (repository === 'partial-widgets' && (path.includes('comments') || path.includes('reviews')))
    return fail(403)
  if (path === '/languages') return send(res, 200, f.languages)
  if (path === '/releases/latest') return send(res, 200, f.release)
  if (path === '/branches')
    return send(
      res,
      200,
      paged(['main', 'loader', SLASHED_BRANCH].map((name) => ({ name, commit: { id: HEAD_SHA } })))
    )
  if (path === '/tags') return send(res, 200, paged([{ name: TAG, commit: { sha: BASE_SHA } }]))
  if (path === '/issues') return send(res, 200, paged([f.issue]))
  if (path === '/pulls')
    return send(
      res,
      200,
      paged([{ ...f.pull, html_url: `${web}/${OWNER}/${repository}/pulls/${PULL}` }])
    )
  if (path === `/issues/${ISSUE}`) return send(res, 200, f.issue)
  if (path === `/issues/${PULL}`) return send(res, 200, { ...f.pull, pull_request: {} })
  if (path === `/pulls/${PULL}`) {
    const { additions: _a, deletions: _d, changed_files: _f, commits: _c, ...native } = f.pull
    return send(res, 200, { ...native, merged: false })
  }
  // Neither service pages the comments of an issue or a review: `page` and `limit` are ignored.
  if (path === `/issues/${ISSUE}/comments`)
    return send(res, 200, [...f.issueComments, ...(nativeComments[`${account}:${ISSUE}`] ?? [])])
  if (path === `/issues/${PULL}/comments`)
    return send(res, 200, [...f.pullComments, ...(nativeComments[`${account}:${PULL}`] ?? [])])
  if (path === `/pulls/${PULL}/reviews`)
    return send(
      res,
      200,
      paged(f.reviews.map((r) => ({ ...r, state: 'APPROVED', comments_count: 1 })))
    )
  if (path === `/pulls/${PULL}/reviews/9001/comments`)
    return send(
      res,
      200,
      f.reviewComments.map((c) => ({ ...c, old_line_num: 0, new_line_num: c.line }))
    )
  if (path === `/pulls/${PULL}/commits`) return send(res, 200, paged(f.commits))
  if (path === '/commits') return send(res, 200, paged(f.commits))
  const archive = /^\/archive\/([a-f\d]{40})\.tar\.gz$/.exec(path)
  if (archive) {
    const files = repositoryFilesAt(archive[1])
    return files ? send(res, 200, tarball(files, 'sample-project'), 'application/gzip') : fail()
  }
  const nativeCommit = /^\/git\/commits\/([a-f\d]{40})(\.diff)?$/.exec(path)
  const detail = nativeCommit && f.commitDetail(nativeCommit[1])
  // A commit known only by its files is answered below, by its SHA alone.
  if (nativeCommit && (detail || nativeCommit[2])) {
    if (!detail) return fail()
    if (nativeCommit[2])
      return send(
        res,
        200,
        detail.files
          .map(
            (file) =>
              `diff --git a/${file.filename} b/${file.filename}\n--- ${file.status === 'added' ? '/dev/null' : `a/${file.filename}`}\n+++ ${file.status === 'removed' ? '/dev/null' : `b/${file.filename}`}\n${file.patch ?? ''}\n`
          )
          .join(''),
        'text/plain'
      )
    return send(res, 200, {
      ...detail,
      files: detail.files.map(({ patch: _patch, ...file }) => file),
    })
  }
  const nativeBlob = /^\/git\/blobs\/([a-f\d]{40})$/.exec(path)
  if (nativeBlob) {
    const text = [HEAD_SHA, BASE_SHA]
      .flatMap((ref) => Object.values(repositoryFilesAt(ref) ?? {}))
      .find((text) => blobSha(text) === nativeBlob[1])
    return text === undefined
      ? fail()
      : send(res, 200, { encoding: 'base64', content: base64(text), size: Buffer.byteLength(text) })
  }
  if (path === `/pulls/${PULL}/files`)
    return send(res, 200, paged(f.files.map(({ patch: _patch, ...file }) => file)))
  if (path === `/pulls/${PULL}.diff`)
    return send(
      res,
      200,
      f.files
        .map(
          (file) =>
            `diff --git a/${file.filename} b/${file.filename}\n--- a/${file.filename}\n+++ b/${file.filename}\n${file.patch ?? ''}\n`
        )
        .join(''),
      'text/plain'
    )
  // Like the real services: one commit, by SHA or ref, is under `git/`; `/commits/{ref}` alone is not served.
  const commit = /^\/git\/commits\/(.+)$/.exec(path)
  if (commit) {
    if (!canNameRef(commit[1])) return fail(422)
    const ref = commit[1].replace(/^refs\/(heads|tags)\//, '')
    if (!repositoryFilesAt(ref)) return fail()
    const sha = ref === TAG || ref === BASE_SHA ? BASE_SHA : HEAD_SHA
    return send(res, 200, f.commitDetail(sha) ?? { sha })
  }
  const content = /^\/contents(?:\/(.*))?$/.exec(path)
  if (content) {
    const files = repositoryFilesAt(url.searchParams.get('ref') ?? 'main'),
      at = content[1] ?? ''
    if (!files) return fail()
    if (at in files)
      return send(res, 200, {
        type: 'file',
        name: at.split('/').pop(),
        path: at,
        sha: blobSha(files[at]),
        size: Buffer.byteLength(files[at]),
        encoding: 'base64',
        content: base64(files[at]),
      })
    const prefix = at ? `${at}/` : '',
      entries = new Map<string, { name: string; path: string; type: string; size: number }>()
    for (const [file, text] of Object.entries(files)) {
      if (!file.startsWith(prefix)) continue
      const [name, ...rest] = file.slice(prefix.length).split('/')
      entries.set(name, {
        name,
        path: `${prefix}${name}`,
        type: rest.length ? 'dir' : 'file',
        size: rest.length ? 0 : Buffer.byteLength(text),
      })
    }
    return entries.size ? send(res, 200, [...entries.values()]) : fail()
  }
  const tree = /^\/git\/trees\/(.+)$/.exec(path)
  if (tree) {
    const files = repositoryFilesAt(tree[1])
    if (!files) return fail()
    return send(res, 200, {
      sha: tree[1],
      truncated: false,
      tree: [
        ...foldersOf(files).map((path) => ({
          path,
          type: 'tree',
          sha: treeSha(files, path),
          mode: '040000',
        })),
        ...Object.entries(files).map(([path, text]) => ({
          path,
          type: 'blob',
          sha: blobSha(text),
          size: Buffer.byteLength(text),
          mode: '100644',
        })),
      ],
    })
  }
  return fail()
}

const server = createServer((req, res) => {
  const host = req.headers.host ?? `127.0.0.1:${port}`
  const url = new URL(req.url ?? '/', `http://${host}`)
  const web = `http://${host}`
  if (mode === 'forgejo' || mode === 'gitea') {
    console.log(`${req.method} ${url.pathname}${url.search}`)
    return forgejo(req, res, url, web)
  }
  // GraphQL is logged after its body is read, so profile requests can be counted on their own.
  if (!(req.method === 'POST' && url.pathname === '/api/graphql'))
    console.log(
      `${req.method} ${url.pathname}${url.search}${mode === 'accounts' ? ` account=${accountOf(req)}` : ''}`
    )
  // GitHub refuses an API request that does not name its client, as it does for real.
  if (url.pathname.startsWith('/api/') && !req.headers['user-agent'])
    return send(res, 403, {
      message:
        'Request forbidden by administrative rules. Please make sure your request has a User-Agent header.',
    })
  if (
    mode === 'accounts' &&
    url.pathname.startsWith(`/api/v3/repos/${OWNER}/${REPO}/`) &&
    accountOf(req) !== 'two'
  )
    return notFound(res)
  if (req.method === 'POST' && url.pathname === '/api/graphql') {
    graphql(req, res, web).catch((e) => send(res, 500, { message: String(e) }))
    return
  }
  if (url.pathname.startsWith('/api/v3/notifications')) {
    notifications(req, res, url, web).catch((e) => send(res, 500, { message: String(e) }))
    return
  }
  if (req.method !== 'GET') return notFound(res)
  rest(req, res, url, web)
})

// The marker follows preceding request logs on stdout, not on the independent IPC channel.
process.on('message', (message: { drain?: string }) => {
  if (message?.drain) console.log(message.drain)
})

server.listen(port, '127.0.0.1', () => {
  installFixtureRebind(server)
  const address = server.address()
  console.log(`listening ${typeof address === 'object' && address ? address.port : port}`)
})
