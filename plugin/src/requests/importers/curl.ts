// A curl line as browsers and docs copy it. Its words are read as a shell would split them;
// a credential (an Authorization header, a cookie, `-u user:password`) is left out and named.
import { agentText } from '@/i18n/streamBText'
import { encodePart } from '../resolve'
import type { Pair } from '../wire'
import {
  bodyFormat,
  credential,
  isMethod,
  leave,
  request,
  splitQuery,
  type Imported,
} from './shared'

const ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  a: '\x07',
  b: '\b',
  e: '\x1b',
  E: '\x1b',
  f: '\f',
  v: '\v',
}
/** What `$'…'` stands for from `from` on, and where its closing quote is. */
function ansiQuoted(text: string, from: number) {
  let word = ''
  let i = from
  for (; i < text.length && text[i] !== "'"; i++) {
    if (text[i] !== '\\') {
      word += text[i]
      continue
    }
    const code = /^(?:x([\dA-Fa-f]{1,2})|u([\dA-Fa-f]{1,4})|U([\dA-Fa-f]{1,8})|([0-7]{1,3}))/.exec(
      text.slice(i + 1, i + 10)
    )
    const hex = code?.[1] ?? code?.[2] ?? code?.[3]
    const point = code ? (hex ? parseInt(hex, 16) : parseInt(code[4]!, 8)) : undefined
    if (code && point !== undefined && point <= 0x10ffff) {
      word += code[1] || code[4] ? String.fromCharCode(point & 0xff) : String.fromCodePoint(point)
      i += code[0].length
    } else {
      const c = text[++i] ?? ''
      word += ESCAPES[c] ?? (/[\\'"?]/.test(c) ? c : `\\${c}`)
    }
  }
  return { word, end: i }
}

/** Words as a POSIX shell splits them: quotes, backslashes and line continuations. */
export function shellWords(text: string): string[] {
  const words: string[] = []
  let word = ''
  let started = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '\\' && text[i + 1] === '\n') {
      i++
      continue
    }
    if (/\s/.test(c)) {
      if (started) words.push(word)
      word = ''
      started = false
      continue
    }
    started = true
    if (c === '$' && text[i + 1] === "'") {
      const quoted = ansiQuoted(text, i + 2)
      word += quoted.word
      i = quoted.end
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1)
      word += text.slice(i + 1, end < 0 ? undefined : end)
      i = end < 0 ? text.length : end
    } else if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\' && text[i + 1] === '\n') {
          i++
          continue
        }
        if (text[i] === '\\' && /["\\$`]/.test(text[i + 1] ?? '')) i++
        word += text[i]
      }
    } else if (c === '\\') word += text[++i] ?? ''
    else word += c
  }
  if (started) words.push(word)
  return words
}

/** Options with a value that says nothing about the request: read past, value and all. */
const IGNORED = new Set(
  (
    '-o --output -m --max-time --connect-timeout -x --proxy -w --write-out --retry --retry-delay ' +
    '--retry-max-time -E --cert --cert-type --key --key-type --pass --cacert --capath --ciphers ' +
    '-c --cookie-jar -K --config -C --continue-at -r --range -z --time-cond -Y --speed-limit ' +
    '-y --speed-time -U --proxy-user --proxy-header --noproxy --preproxy --socks4 --socks4a ' +
    '--socks5 --socks5-hostname -D --dump-header -t --telnet-option -P --ftp-port -Q --quote ' +
    '--resolve --connect-to --interface --local-port --dns-servers --limit-rate --max-redirs ' +
    '--max-filesize --unix-socket --abstract-unix-socket --proto --proto-default --proto-redir ' +
    '--tls-max --tls13-ciphers --pinnedpubkey --stderr --trace --trace-ascii --keepalive-time ' +
    '--expect100-timeout --happy-eyeballs-timeout-ms --output-dir --aws-sigv4 --service-name'
  ).split(' ')
)
/** One-letter options whose value may stand right after the letter: `-XPOST`, `-d'{}'`. */
const SHORT_VALUE = /[XHdubAeFTomxwEcKCrzYyUDtPQ]/

export function importCurl(text: string): Imported {
  const words = shellWords(text.replace(/\r\n?/g, '\n').trim())
  const leftOut: string[] = []
  const warnings: string[] = []
  const headers: Pair[] = []
  const data: string[] = []
  const encoded: string[] = []
  let method: string | undefined
  let address = ''
  let get = false
  let json = false
  /** What it sends with a body when it names no method. */
  let sends: 'POST' | 'PUT' | undefined
  const read = (value: string) => {
    sends = 'POST'
    if (!value.startsWith('@')) return data.push(value)
    warnings.push(agentText('requests.import.bodyFile', { file: value.slice(1) }))
  }
  for (let i = words[0] === 'curl' ? 1 : 0; i < words.length; i++) {
    let w = words[i]!
    let attached: string | undefined
    if (/^-[^-]./.test(w)) {
      // Letters written together: each a switch, up to one that takes the rest as its value.
      const at = [...w].findIndex((c, j) => j > 0 && SHORT_VALUE.test(c))
      const switches = at < 0 ? w : w.slice(0, at)
      if (switches.includes('G')) get = true
      if (switches.includes('I')) method ??= 'HEAD'
      if (at < 0) continue
      attached = w.slice(at + 1) || undefined
      w = `-${w[at]}`
    }
    const next = () => attached ?? words[++i] ?? ''
    if (w === '-X' || w === '--request') method = next().toUpperCase()
    else if (w === '-H' || w === '--header') {
      const h = next()
      const colon = h.indexOf(':')
      if (colon <= 0) continue
      const key = h.slice(0, colon).trim()
      const value = h.slice(colon + 1).trim()
      if (credential(key, value)) leave(leftOut, key)
      else headers.push({ key, value })
    } else if (['-d', '--data', '--data-binary', '--data-ascii'].includes(w)) read(next())
    else if (w === '--data-raw') data.push(next())
    else if (w === '--json') {
      json = true
      read(next())
    } else if (w === '--data-urlencode') encoded.push(next())
    else if (w === '-F' || w === '--form' || w === '--form-string') {
      next()
      sends = 'POST'
      const said = agentText('requests.import.multipart')
      if (!warnings.includes(said)) warnings.push(said)
    } else if (w === '-T' || w === '--upload-file') {
      sends = 'PUT'
      warnings.push(agentText('requests.import.bodyFile', { file: next() }))
    } else if (w === '--oauth2-bearer') {
      next()
      leave(leftOut, 'Authorization')
    } else if (w === '-u' || w === '--user') {
      next()
      leave(leftOut, 'the user and password of -u')
    } else if (w === '-b' || w === '--cookie') {
      next()
      leave(leftOut, 'Cookie')
    } else if (w === '-A' || w === '--user-agent')
      headers.push({ key: 'User-Agent', value: next() })
    else if (w === '-e' || w === '--referer') headers.push({ key: 'Referer', value: next() })
    else if (w === '-G' || w === '--get') get = true
    else if (w === '-I' || w === '--head') method ??= 'HEAD'
    else if (w === '--url') address = next()
    else if (IGNORED.has(w)) next()
    else if (w.startsWith('-')) continue
    else if (!address) address = w
  }
  if (!address) throw new Error('This curl line has no address')
  if (json)
    for (const key of ['Content-Type', 'Accept'])
      if (!headers.some((h) => h.key.toLowerCase() === key.toLowerCase()))
        headers.push({ key, value: 'application/json' })
  const { url, params } = splitQuery(address)
  const pairs = encoded.map((e) => {
    const eq = e.indexOf('=')
    return eq < 0 ? { key: e, value: '' } : { key: e.slice(0, eq), value: e.slice(eq + 1) }
  })
  let body = data.join('&')
  if (get) {
    params.push(...splitQuery(`?${body}`).params, ...pairs)
    body = ''
  } else if (pairs.length)
    body = [
      body,
      ...encoded.map((e) => {
        const eq = e.indexOf('=')
        return eq > 0
          ? `${encodePart(e.slice(0, eq))}=${encodePart(e.slice(eq + 1))}`
          : encodePart(e.slice(eq + 1))
      }),
    ]
      .filter(Boolean)
      .join('&')
  const m = method ?? (get ? 'GET' : (sends ?? (body ? 'POST' : 'GET')))
  if (!isMethod(m))
    return {
      collection: 'Imported',
      requests: [],
      vars: [],
      leftOut,
      skipped: [`${m} ${url}: ${m} is not a method a request can have`],
    }
  let name = url
  try {
    name = `${m} ${new URL(url).pathname}`
  } catch {
    // Not an address to read a path from: the name is what was written.
  }
  return {
    collection: 'Imported',
    requests: [
      {
        doc: request({
          name,
          method: m,
          url,
          params,
          headers,
          ...(body ? { body: { format: bodyFormat(headers, body), text: body } } : {}),
        }),
      },
    ],
    vars: [],
    leftOut,
    ...(warnings.length ? { warnings } : {}),
  }
}
