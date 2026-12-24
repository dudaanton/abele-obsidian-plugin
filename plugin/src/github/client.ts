import {
  uiMessage,
  uiFields,
  uiFieldMessage,
  redactUiFields,
  type UiMessage,
} from '@/i18n/streamBErrors'

/**
 * Access to the GitHub API. Reads, plus notification-inbox writes: marking notifications
 * read or Done (`notifications/`).
 *
 * Every hop goes through the redirect-controlled transport (Node HTTP on desktop, native
 * CapacitorHttp on mobile), never requestUrl, which forwards credentials across redirects.
 *
 * Responses are kept in memory with their ETag and asked about again with `If-None-Match`. An
 * unchanged answer is a 304 with no body, and GitHub does not count it against the hourly limit —
 * which is what makes reopening the same pull request free.
 */
import {
  withoutCredentials,
  type HttpRequest as RequestUrlParam,
  type HttpResponse as RequestUrlResponse,
} from '@/forge/transport'
import { singleHopRequest } from './transport'
import { shallowRef } from 'vue'
import { normaliseHost, type Endpoints } from './urls'
import {
  RAW,
  base64Bytes,
  carriesContent,
  contentsPath,
  parseContentsObject,
  repoApiPath,
  utf8,
  type ContentsObject,
  type RepoOf,
} from './contents'
import {
  explainRefusal,
  header,
  refusalText,
  tokenKind,
  type Refusal,
  type RefusalKind,
  type TokenKind,
} from './refusal'

export type Requester = (request: RequestUrlParam) => Promise<RequestUrlResponse>

export type GithubErrorKind = RefusalKind

export class GithubError extends Error {
  /** The cause alone, without the fix or GitHub's words — for a row that shows them apart. */
  readonly reason: string
  readonly fix?: string
  readonly needed?: string
  readonly githubSaid?: string
  readonly graphqlNote?: string

  constructor(
    readonly kind: GithubErrorKind,
    message: string,
    readonly status = 0,
    refusal?: Refusal
  ) {
    super(refusal ? refusalText(refusal) : message)
    this.name = 'GithubError'
    this.reason = refusal?.reason ?? message
    this.fix = refusal?.fix
    this.needed = refusal?.needed
    this.githubSaid = refusal?.githubSaid
    this.graphqlNote = refusal?.graphql
    if (refusal)
      uiFields(this, {
        reason: uiFieldMessage(refusal, 'reason'),
        fix: refusal.fix ? uiFieldMessage(refusal, 'fix') : undefined,
        graphql: refusal.graphql ? uiFieldMessage(refusal, 'graphql') : undefined,
      })
  }

  /** The refusal again, to be said differently or with more to it. */
  get refusal(): Refusal {
    return uiFields(
      {
        kind: this.kind,
        reason: this.reason,
        fix: this.fix,
        needed: this.needed,
        githubSaid: this.githubSaid,
        graphql: this.graphqlNote,
      },
      {},
      this
    )
  }
}

/**
 * What to tell a person about a refused request: the cause first, naming the request, then what
 * to do, the permission it needed and GitHub's own words. See `refusal.ts` for the causes.
 */
export function errorFor(
  status: number,
  headers: Record<string, string> | undefined,
  body: unknown,
  hasToken: boolean,
  what = 'this item',
  noTokenReason?: string,
  presentation?: { what?: UiMessage; noTokenReason?: UiMessage }
): GithubError {
  const raw = typeof body === 'object' && body ? (body as { message?: unknown }).message : ''
  const message = typeof raw === 'string' ? raw : ''
  const refusal = explainRefusal({
    status,
    headers,
    message,
    hasToken,
    what,
    noTokenReason,
    presentation,
  })
  return new GithubError(refusal.kind, refusal.reason, status, refusal)
}

/** Whether a token went with the requests, and what kind — never the token itself. */
export interface TokenInfo {
  attached: boolean
  length: number
  kind: TokenKind
}

/** One answer as it came, for the access check, which reads headers a normal read ignores. */
export interface Probe<T = unknown> {
  status: number
  headers: Record<string, string>
  body: T | null
  /** Set when the status is not a success. */
  error?: GithubError
}

interface Cached {
  etag: string
  body: unknown
  bytes: number
}

const CACHE_ENTRIES = 256
const CACHE_BYTES = 32 * 1024 * 1024

export interface GetOptions {
  /** Media type. `raw` asks for a file's bytes as text rather than a JSON wrapper. */
  accept?: string
  /** Read the answer as text rather than JSON. */
  text?: boolean
  /** Named in an error, as in "not allowed to read <what>". */
  what?: string
}

/** The host itself, or one under it: `avatars.git.example.com` within `git.example.com`. */
const hostWithin = (host: string, parent: string) => host === parent || host.endsWith(`.${parent}`)

function bytesBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/** Pages a list is read to before stopping. 1000 comments is past anything worth scrolling. */
const MAX_PAGES = 10
const PER_PAGE = 100

export interface GithubRate {
  remaining: number
  limit: number
  reset?: number
  resource?: string
}
/** Public anonymous quota is shared by the device, not by an account. No content is shared. */
export const anonymousGithubRate = shallowRef<GithubRate | null>(null)
let clientGeneration = 0

/** Which of GitHub's allowances a request spends, by its address: known before it is sent. */
function allowanceOf(url: string, purpose: string): string {
  if (purpose === 'graphql') return 'graphql'
  const search = /^[^?#]*\/search\/([a-z]+)(?:[?#]|$)/i.exec(url)
  if (!search || purpose !== 'rest' || /\/repos\//i.test(url.split(/[?#]/, 1)[0])) return 'core'
  return search[1].toLowerCase() === 'code' ? 'code_search' : 'search'
}

export class GithubClient {
  /** Opaque credential generation, never derived from a secret. Content caches bind to it. */
  readonly cacheNamespace = `github-${++clientGeneration}`
  readonly rate = shallowRef<GithubRate | null>(null)
  private current = true
  private readonly retireListeners = new Set<() => void>()
  /** Session-only consumers discard immutable private content with this credential generation. */
  onRetire(listener: () => void): () => void {
    const listeners = this.retireListeners
    listeners.add(listener)
    // Cleanup must remain possible after a capability wrapper has been revoked.
    return () => {
      listeners.delete(listener)
    }
  }
  /** Set by GitHub for the whole client: `Retry-After` and secondary limits. */
  private retryAt = 0
  /** Each allowance runs out on its own: search has a small one a minute beside the main one. */
  private readonly spentUntil = new Map<string, number>()
  get isCurrent(): boolean {
    return this.current
  }
  retire(): void {
    this.current = false
    this.cache.clear()
    this.cacheBytes = 0
    for (const listener of this.retireListeners) listener()
    this.retireListeners.clear()
  }
  assertCurrent(): void {
    if (!this.current)
      throw uiFields(
        new GithubError(
          'other',
          'The GitHub connection changed; retry with its current credentials.'
        ),
        { reason: uiMessage('streamBError.cdc8d9cfa0') }
      )
  }
  private cache = new Map<string, Cached>()
  private cacheBytes = 0

  private remember(key: string, value: Cached): void {
    const previous = this.cache.get(key)
    if (previous) this.cacheBytes -= previous.bytes
    this.cache.delete(key)
    // Large replies still reach their caller; only their recomputable cache entry is skipped.
    if (value.bytes > CACHE_BYTES) return
    this.cache.set(key, value)
    this.cacheBytes += value.bytes
    while (this.cache.size > CACHE_ENTRIES || this.cacheBytes > CACHE_BYTES) {
      const oldest = this.cache.keys().next().value as string
      this.cacheBytes -= this.cache.get(oldest)!.bytes
      this.cache.delete(oldest)
    }
  }

  private readonly token: string

  constructor(
    readonly endpoints: Endpoints,
    token: string,
    private readonly request: Requester = singleHopRequest,
    /**
     * Why no token goes with these requests although one is set — a link on github.com while
     * the token belongs to an Enterprise server. Said in every refusal, so the token is not
     * blamed for a request it never went with.
     */
    readonly noTokenReason?: string
  ) {
    // A token pasted with a trailing newline or space is still the token; sent as it is, it is
    // not, and GitHub answers 401 for what looks like a perfectly good token.
    this.endpoints = Object.freeze({ ...endpoints })
    this.token = token.trim()
  }

  get hasToken(): boolean {
    return !!this.token
  }

  private refusal(
    status: number,
    headers: Record<string, string> | undefined,
    body: unknown,
    what?: string,
    whatMessage?: UiMessage
  ): GithubError {
    return this.safeError(
      errorFor(status, headers, body, this.hasToken, what, this.noTokenReason, {
        what: what !== undefined ? whatMessage : undefined,
        noTokenReason: uiFieldMessage(this, 'noTokenReason'),
      })
    )
  }

  private hideCredential(text: string): string {
    return this.token ? text.split(this.token).join('<hidden>') : text
  }

  private safeError(error: GithubError): GithubError {
    const refusal = error.refusal
    return new GithubError(
      error.kind,
      this.hideCredential(error.message),
      error.status,
      redactUiFields(
        uiFields(
          {
            ...refusal,
            reason: this.hideCredential(refusal.reason),
            fix: refusal.fix && this.hideCredential(refusal.fix),
            needed: refusal.needed && this.hideCredential(refusal.needed),
            githubSaid: refusal.githubSaid && this.hideCredential(refusal.githubSaid),
            graphql: refusal.graphql && this.hideCredential(refusal.graphql),
          },
          {},
          refusal
        ),
        (value) => this.hideCredential(value)
      )
    )
  }

  get tokenInfo(): TokenInfo {
    return { attached: this.hasToken, length: this.token.length, kind: tokenKind(this.token) }
  }

  private headers(accept: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: accept }
    // Enterprise Server before 3.9 answers 400 to an API version it does not know, and every
    // version that knows the header takes this one as its default anyway.
    if (!this.endpoints.server) headers['X-GitHub-Api-Version'] = '2022-11-28'
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    return headers
  }

  /** Validate the final destination, not a caller's relative/absolute path or host spelling. */
  private async send(
    request: RequestUrlParam,
    purpose: 'rest' | 'graphql' | 'image' | 'download' = 'rest',
    hops = 0,
    anonymousRedirect = false
  ): Promise<RequestUrlResponse> {
    this.assertCurrent()
    const allowance = allowanceOf(request.url, purpose)
    const pausedUntil = Math.max(this.retryAt, this.spentUntil.get(allowance) ?? 0)
    if (Date.now() < pausedUntil) {
      throw uiFields(
        new GithubError(
          'rate-limit',
          `GitHub requests are paused until ${new Date(pausedUntil).toLocaleTimeString()}. Retry then.`
        ),
        {
          reason: uiMessage('streamBError.2ea0bf550b', {
            v0: String(new Date(pausedUntil).toLocaleTimeString()),
          }),
        }
      )
    }
    let url: URL
    try {
      url = new URL(request.url)
      const api = new URL(purpose === 'graphql' ? this.endpoints.graphql : this.endpoints.api)
      // URL normalizes traversal before parsing; reject it in the original path as well.
      const rawPath = request.url.split(/[?#]/, 1)[0].replace(/^https?:\/\/[^/]+/i, '')
      if (/(?:^|\/)(?:\.{1,2}|%2e(?:%2e|\.)?|\.%2e)(?:\/|$)/i.test(rawPath)) {
        throw new Error('path traversal')
      }
      if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) {
        throw new Error('invalid URL')
      }
      if (purpose === 'graphql') {
        if (url.origin !== api.origin || url.pathname !== api.pathname) throw new Error('endpoint')
      } else if (purpose === 'rest' || (purpose === 'download' && hops === 0)) {
        const base = api.pathname.replace(/\/$/, '')
        if (
          url.origin !== api.origin ||
          !(url.pathname === base || url.pathname.startsWith(`${base}/`))
        )
          throw new Error('endpoint')
      } else if (purpose === 'image') {
        const web = new URL(this.endpoints.origin)
        const own =
          this.endpoints.webHost !== 'github.com' &&
          url.protocol === web.protocol &&
          url.port === web.port &&
          hostWithin(normaliseHost(url.hostname), this.endpoints.webHost)
        // Public images can be read anonymously from arbitrary HTTPS hosts.
        if (request.headers && 'Authorization' in request.headers && !own)
          throw new Error('avatar destination')
      }
    } catch {
      throw uiFields(new GithubError('other', 'GitHub request destination is not permitted.'), {
        reason: uiMessage('streamBError.0eb5b3ed5a'),
      })
    }
    let response: RequestUrlResponse
    try {
      response = await this.request({ ...request, throw: false })
    } catch {
      // The transport may include request headers or URLs (including credentials) in its errors.
      throw uiFields(new GithubError('network', `Could not reach ${url.host}.`), {
        reason: uiMessage('streamBError.1c867e3040', { v0: String(url.host) }),
      })
    }
    this.assertCurrent()
    const remaining = header(response.headers, 'x-ratelimit-remaining')
    const limit = header(response.headers, 'x-ratelimit-limit')
    if (
      remaining !== undefined &&
      limit !== undefined &&
      Number.isFinite(Number(remaining)) &&
      Number.isFinite(Number(limit))
    ) {
      const reset = header(response.headers, 'x-ratelimit-reset')
      this.rate.value = {
        remaining: Number(remaining),
        limit: Number(limit),
        reset: reset && Number.isFinite(Number(reset)) ? Number(reset) * 1000 : undefined,
        resource: header(response.headers, 'x-ratelimit-resource'),
      }
      if (!this.hasToken && this.endpoints.webHost === 'github.com')
        anonymousGithubRate.value = this.rate.value
      if (this.rate.value.remaining === 0 && this.rate.value.reset)
        this.spentUntil.set(
          allowance,
          Math.max(this.spentUntil.get(allowance) ?? 0, this.rate.value.reset)
        )
    }
    const retry = header(response.headers, 'retry-after')
    if ([403, 429].includes(response.status) && retry) {
      const until = /^\d+(?:\.\d+)?$/.test(retry)
        ? Date.now() + Number(retry) * 1000
        : Date.parse(retry)
      if (Number.isFinite(until)) this.retryAt = Math.max(this.retryAt, until)
    } else if (
      response.status === 429 ||
      (response.status === 403 && /secondary rate limit|abuse detection/i.test(response.text))
    ) {
      this.retryAt = Math.max(this.retryAt, Date.now() + 60000)
    }
    const location = header(response.headers, 'location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response
    if (hops >= 5 || request.method !== 'GET') {
      throw uiFields(
        new GithubError('other', 'GitHub redirected this request; it was not repeated.'),
        { reason: uiMessage('streamBError.6a1efa8857') }
      )
    }
    let next: URL
    try {
      next = new URL(location, url)
    } catch {
      throw uiFields(new GithubError('other', 'GitHub returned an invalid redirect.'), {
        reason: uiMessage('streamBError.c2ad5cd823'),
      })
    }
    if (url.protocol === 'https:' && next.protocol !== 'https:') {
      throw uiFields(new GithubError('other', 'GitHub redirected to an insecure destination.'), {
        reason: uiMessage('streamBError.6523b94909'),
      })
    }
    const api = new URL(this.endpoints.api)
    const base = api.pathname.replace(/\/$/, '')
    const approvedApi =
      next.origin === api.origin && (next.pathname === base || next.pathname.startsWith(`${base}/`))
    const web = new URL(this.endpoints.origin)
    const approvedImage =
      this.endpoints.webHost !== 'github.com' &&
      next.protocol === web.protocol &&
      next.port === web.port &&
      hostWithin(normaliseHost(next.hostname), this.endpoints.webHost)
    const anonymous = anonymousRedirect || !(purpose === 'image' ? approvedImage : approvedApi)
    let headers = { ...request.headers }
    if (anonymous) {
      // Signed archive URLs are followed anonymously. Once a chain leaves the credential's
      // boundary it cannot regain credentials by redirecting back into it.
      headers = withoutCredentials(headers)
    }
    return this.send({ ...request, url: next.href, headers }, purpose, hops + 1, anonymous)
  }

  /** One REST resource, answered from memory when GitHub says it has not changed. */
  async get<T>(path: string, options: GetOptions = {}): Promise<T> {
    const url = path.startsWith('http') ? path : `${this.endpoints.api}${path}`
    const accept = options.accept ?? 'application/vnd.github+json'
    const key = `${accept} ${url}`
    const cached = this.cache.get(key)
    if (cached) {
      this.cache.delete(key)
      this.cache.set(key, cached)
    }

    const headers = this.headers(accept)
    if (cached) headers['If-None-Match'] = cached.etag

    const response = await this.send({ url, method: 'GET', headers })

    if (response.status === 304 && cached) return cached.body as T

    if (response.status < 200 || response.status >= 300) {
      let body: unknown = null
      try {
        body = response.json
      } catch {
        // An error page rather than JSON; the status says enough.
      }
      throw this.refusal(
        response.status,
        response.headers,
        body,
        options.what,
        uiFieldMessage(options, 'what')
      )
    }

    const body = (options.text ? response.text : response.json) as unknown
    const etag = header(response.headers, 'etag')
    if (etag)
      this.remember(key, {
        etag,
        body,
        bytes: 2 * (response.text || JSON.stringify(body) || '').length,
      })
    return body as T
  }

  /** A file's bytes, uncached — an image a preview could not load from its raw address. */
  async bytes(
    path: string,
    options: Pick<GetOptions, 'what'> = {}
  ): Promise<{ bytes: ArrayBuffer; type?: string }> {
    const url = path.startsWith('http') ? path : `${this.endpoints.api}${path}`
    const response = await this.send(
      {
        url,
        method: 'GET',
        headers: this.headers('application/vnd.github.raw'),
      },
      'download'
    )
    if (response.status < 200 || response.status >= 300) {
      throw this.refusal(
        response.status,
        response.headers,
        null,
        options.what,
        uiFieldMessage(options, 'what')
      )
    }
    const type = header(response.headers, 'content-type')?.split(';')[0].trim()
    return { bytes: response.arrayBuffer, type: type || undefined }
  }

  /**
   * A file's text at a ref — the default branch without one. Asked for raw; a server that sends
   * the contents API's JSON object instead has it decoded, and a file too large for that object
   * to carry is read from the git blobs API. See `contents.ts`.
   */
  async fileText(repo: RepoOf, path: string, ref?: string, what = 'the file'): Promise<string> {
    const text = await this.get<string>(contentsPath(repo, path, ref), {
      accept: RAW,
      text: true,
      what,
    })
    const object = parseContentsObject(text)
    return object ? utf8(await this.contentsBytes(repo, object, what)) : text
  }

  /** A file's bytes at a ref, uncached, the same way as `fileText`. */
  async fileBytes(
    repo: RepoOf,
    path: string,
    ref?: string,
    what = 'the file'
  ): Promise<{ bytes: ArrayBuffer; type?: string }> {
    const answer = await this.bytes(contentsPath(repo, path, ref), { what })
    if (!answer.type || !/json/i.test(answer.type)) return answer
    const object = parseContentsObject(utf8(answer.bytes))
    if (!object) return answer
    const bytes = await this.contentsBytes(repo, object, what)
    return { bytes: bytes.slice().buffer }
  }

  /**
   * The file a contents API object describes: its base64 decoded, or — past a megabyte, where the
   * object carries nothing — the blob it names, which the git blobs API serves up to 100 MB.
   */
  async contentsBytes(
    repo: RepoOf,
    object: Partial<ContentsObject>,
    what = 'the file'
  ): Promise<Uint8Array> {
    if (carriesContent(object)) return base64Bytes(object.content)
    if (!object.sha) {
      throw uiFields(new GithubError('other', `GitHub sent ${what} without its contents.`), {
        reason: uiMessage('streamBError.dae8766b06', { v0: String(what) }),
      })
    }
    const blob = await this.get<{ content?: string; encoding?: string }>(
      `${repoApiPath(repo)}/git/blobs/${encodeURIComponent(object.sha)}`,
      { what }
    )
    if (blob.encoding === 'base64') return base64Bytes(blob.content ?? '')
    if (typeof blob.content === 'string') return new TextEncoder().encode(blob.content)
    throw uiFields(new GithubError('other', `GitHub sent ${what} without its contents.`), {
      reason: uiMessage('streamBError.dae8766b06', { v0: String(what) }),
    })
  }

  /** One request, uncached, answered with its status and headers whatever they are. */
  probe<T>(path: string, options: GetOptions = {}): Promise<Probe<T>> {
    return this.call<T>('GET', path, options)
  }

  /**
   * Any request — a write as well as a read — uncached, answered with its status and headers
   * whatever they are. `headers` go beside the usual ones (`If-Modified-Since`), `body` is sent
   * as JSON.
   */
  async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: GetOptions & { headers?: Record<string, string>; body?: unknown } = {}
  ): Promise<Probe<T>> {
    const url = path.startsWith('http') ? path : `${this.endpoints.api}${path}`
    const sent = { ...this.headers(options.accept ?? 'application/vnd.github+json') }
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (name.toLowerCase() !== 'authorization') sent[name] = value
    }
    const request: RequestUrlParam = { url, method, headers: sent }
    if (options.body !== undefined) {
      sent['Content-Type'] = 'application/json'
      request.body = JSON.stringify(options.body)
    }
    const response = await this.send(request)
    let body: T | null = null
    try {
      body = response.json as T
    } catch {
      body = null
    }
    const headers = response.headers ?? {}
    // "Not modified" answers a conditional request: nothing went wrong, there is nothing new.
    const ok = (response.status >= 200 && response.status < 300) || response.status === 304
    return {
      status: response.status,
      headers,
      body,
      error: ok
        ? undefined
        : this.refusal(
            response.status,
            headers,
            body,
            options.what,
            uiFieldMessage(options, 'what')
          ),
    }
  }

  /** A list, page after page, until a short page or `MAX_PAGES`. */
  async list<T>(
    path: string,
    options: GetOptions = {}
  ): Promise<{ items: T[]; complete: boolean }> {
    const items: T[] = []
    const sep = path.includes('?') ? '&' : '?'
    for (let page = 1; page <= MAX_PAGES; page++) {
      const batch = await this.get<T[]>(`${path}${sep}per_page=${PER_PAGE}&page=${page}`, options)
      items.push(...batch)
      if (batch.length < PER_PAGE) return { items, complete: true }
    }
    return { items, complete: false }
  }

  /**
   * A picture — a person's avatar — as a `data:` URL, so it can be kept and shown offline. The
   * token goes only to the configured Enterprise server and its subdomains, where avatars can
   * sit behind sign-in; github.com's avatars are public and never see it.
   */
  async image(url: string): Promise<string> {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw uiFields(new GithubError('other', 'Invalid picture URL.'), {
        reason: uiMessage('streamBError.a0ebbf6573'),
      })
    }
    const web = new URL(this.endpoints.origin)
    const host = normaliseHost(parsed.hostname)
    const own =
      this.endpoints.webHost !== 'github.com' &&
      parsed.protocol === web.protocol &&
      parsed.port === web.port &&
      !parsed.username &&
      !parsed.password &&
      hostWithin(host, this.endpoints.webHost)
    const headers: Record<string, string> = { Accept: 'image/*' }
    if (own && this.token) headers.Authorization = `Bearer ${this.token}`
    const response = await this.send({ url, method: 'GET', headers }, 'image')
    if (response.status < 200 || response.status >= 300) {
      throw this.refusal(response.status, response.headers, null, 'the picture')
    }
    const type = header(response.headers, 'content-type')?.split(';')[0].trim() || 'image/png'
    if (!type.startsWith('image/')) {
      throw uiFields(
        new GithubError('other', `GitHub sent ${type} where a picture was expected.`),
        { reason: uiMessage('streamBError.04b71aa0cc', { v0: String(type) }) }
      )
    }
    return `data:${type};base64,${bytesBase64(new Uint8Array(response.arrayBuffer))}`
  }

  /** GraphQL, including discussions and line blame. It always needs a token. */
  async graphql<T>(
    query: string,
    variables: Record<string, unknown>,
    what?: string,
    /**
     * Take the answer when the only errors are things that do not exist — a batch of
     * `user(login:)` lookups in which one login is a bot or a deleted account.
     */
    options: { allowMissing?: boolean } = {}
  ): Promise<T> {
    if (!this.token) {
      throw uiFields(
        new GithubError(
          'auth',
          `GitHub requires a signed-in request to read ${what ?? 'this data'} through GraphQL. Add a token in Abele settings → GitHub.${this.noTokenReason ? ` ${this.noTokenReason}` : ''}`
        ),
        {
          reason: uiMessage('streamBError.147dd984fc', {
            v0: String(what ?? 'this data'),
            v1: String(this.noTokenReason ? ` ${this.noTokenReason}` : ''),
          }),
        }
      )
    }
    const response = await this.send(
      {
        url: this.endpoints.graphql,
        method: 'POST',
        headers: { ...this.headers('application/json'), 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      },
      'graphql'
    )

    type Envelope = { data?: T; errors?: { type?: string; message: string }[] }
    let body: Envelope | null = null
    try {
      body = response.json as Envelope | null
    } catch {
      body = null
    }

    if (response.status < 200 || response.status >= 300) {
      throw this.safeError(errorFor(response.status, response.headers, body, true, what))
    }

    const errors = body?.errors ?? []
    if (options.allowMissing && body?.data && errors.every((e) => e.type === 'NOT_FOUND')) {
      return body.data
    }
    if (errors.length > 0) {
      const first = errors[0]
      // GraphQL answers 200 with the refusal inside; its message is what says which refusal.
      if (first.type === 'NOT_FOUND')
        throw this.safeError(errorFor(404, response.headers, first, true, what))
      if (first.type === 'FORBIDDEN')
        throw this.safeError(errorFor(403, response.headers, first, true, what))
      throw new GithubError(
        'other',
        this.hideCredential(`GitHub: ${errors.map((e) => e.message).join('; ')}`)
      )
    }
    if (!body?.data)
      throw uiFields(new GithubError('other', 'GitHub sent back an empty answer.'), {
        reason: uiMessage('streamBError.c7437fbf46'),
      })
    return body.data
  }
}
