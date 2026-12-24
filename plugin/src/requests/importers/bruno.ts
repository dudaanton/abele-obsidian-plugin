// A Bruno request (`.bru`): blocks `name { … }`, the method block with the address and the body's
// kind, `params:query`, `headers`, `body:*` and `assert`, which become checks.
import { encodePart } from '../resolve'
import type { Pair } from '../wire'
import { credential, isMethod, leave, request, splitQuery, type Imported } from './shared'

function blocks(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const open = /^([\w:-]+)\s*\{\s*$/.exec(lines[i]!)
    if (!open) continue
    const body: string[] = []
    for (i++; i < lines.length && lines[i] !== '}'; i++) body.push(lines[i]!.replace(/^ {2}/, ''))
    out.set(open[1]!, body)
  }
  return out
}

function pairs(lines: string[] | undefined): Pair[] {
  return (lines ?? []).flatMap((l) => {
    const m = /^(~?)([^:]+):\s?(.*)$/.exec(l.trim())
    return m ? [{ key: m[2]!.trim(), value: m[3]!, ...(m[1] ? { off: true } : {}) }] : []
  })
}

const OPS: Record<string, string> = {
  eq: '==',
  neq: '!=',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  contains: 'contains',
}

/** An assertion as a check of the plugin, or nothing when it has none like it. */
function checkOf(a: Pair): string | undefined {
  const m = /^(\w+)\s+(.+)$/.exec(a.value.trim())
  const op = m && OPS[m[1]!]
  return m && op && !a.off ? `${a.key.replace(/^res\./, '')} ${op} ${m[2]}` : undefined
}
/** The lines of `assert` that are no check here: an edit of the checks leaves them be. */
export function otherAssertions(text: string): string[] {
  return (blocks(text).get('assert') ?? []).filter((line) => {
    const [pair] = pairs([line])
    return line.trim() && !(pair && checkOf(pair))
  })
}

export function importBruno(text: string, options: { source?: boolean } = {}): Imported {
  const b = blocks(text)
  const leftOut: string[] = []
  const verb = [...b.keys()].find((k) => isMethod(k.toUpperCase()))
  if (!verb) throw new Error('This Bruno file has no request in it')
  const http = pairs(b.get(verb))
  const field = (k: string) => http.find((p) => p.key === k)?.value.trim() ?? ''
  const headers: Pair[] = []
  for (const h of pairs(b.get('headers')))
    if (!options.source && credential(h.key, h.value)) leave(leftOut, h.key)
    else headers.push(h)
  const bearer = pairs(b.get('auth:bearer'))
    .find((p) => p.key === 'token')
    ?.value.trim()
  if (bearer)
    if (options.source || /\{\{/.test(bearer))
      headers.push({ key: 'Authorization', value: `Bearer ${bearer}` })
    else leave(leftOut, 'the token of auth:bearer')
  const kind = field('body')
  const raw = b.get(`body:${kind}`) ?? b.get('body:json') ?? b.get('body:text')
  const form = kind === 'form-urlencoded' ? pairs(b.get('body:form-urlencoded')) : undefined
  const bodyText = form
    ? form
        .filter((p) => !p.off)
        .map((p) => `${encodePart(p.key)}=${encodePart(p.value)}`)
        .join('&')
    : (raw ?? []).join('\n').trim()
  const checks = pairs(b.get('assert')).flatMap((a): string[] => {
    const check = checkOf(a)
    return check ? [check] : []
  })
  // Bruno writes the query twice, in the address and as a block that also has what is off.
  const params = pairs(b.get('params:query'))
  const { url, params: written } = splitQuery(field('url'))
  params.push(...written.filter((p) => !params.some((q) => q.key === p.key)))
  return {
    collection: 'Imported',
    requests: [
      {
        doc: request({
          name:
            pairs(b.get('meta'))
              .find((p) => p.key === 'name')
              ?.value.trim() || verb.toUpperCase(),
          method: verb.toUpperCase() as ReturnType<typeof request>['method'],
          url,
          params,
          headers,
          ...(bodyText
            ? {
                body: {
                  format: kind === 'json' ? 'json' : form ? 'form' : 'text',
                  text: bodyText,
                },
              }
            : {}),
          checks,
        }),
      },
    ],
    vars: [],
    leftOut,
  }
}
