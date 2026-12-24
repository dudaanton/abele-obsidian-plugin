// A saved request made ready to go: the environment's `{{variables}}` put in, the query built from
// the lines that are on, keys left as `${abele_key:name}` for the key store to fill at the last
// moment. Pure, so what is sent is tested without a node, a key store or Obsidian.
import { agentText } from '@/i18n/streamBText'
import { SECRET_NAME } from './importers/shared'
import type { HttpCheck, HttpPair } from '@/components/debugger/http/types'
import type { EnvironmentDoc, Method, Pair, RequestDoc } from './wire'

/** A variable as it is written in a request, `{{name}}`: the one reading of it, shown and sent. */
export const VAR = /\{\{\s*([\w.$[\]-]+)\s*\}\}/g
const KEY = /\$\{abele_key:([^}]+)\}/g
const NOTHING = /(?!)/g
const PLACEHOLDER = /\$\{abele_key:[^}]+\}|\{\{[^{}]*\}\}/g

/** Values with the plain values they are written with put in, `{{host}}/v1`. A secret is never
 * put into another value: under that value's name nothing would know to hide it. */
export function nested(vars: Record<string, string>, plain = vars): Record<string, string> {
  const usable = Object.fromEntries(Object.entries(plain).filter(([key]) => !SECRET_NAME.test(key)))
  return Object.fromEntries(
    Object.entries(vars).map(([key, value]) => {
      // Values naming each other in a circle stop after a few rounds.
      for (let round = 0; round < 5; round++) {
        const next = fill(value, usable)
        if (next === value) break
        value = next
      }
      return [key, value]
    })
  )
}

/** What the request goes out with: the environment's values that are on, secrets from memory. */
export function varsOf(
  env: EnvironmentDoc | undefined,
  secrets: Record<string, string>
): Record<string, string> {
  const plain: Record<string, string> = {}
  const held: Record<string, string> = {}
  for (const v of env?.vars ?? []) {
    if (v.off) continue
    if (!v.secret) {
      if (v.value !== undefined) plain[v.key] = v.value
    } else if (secrets[v.key] !== undefined) held[v.key] = secrets[v.key]
  }
  return { ...nested(plain), ...held }
}

export function fill(text: string, vars: Record<string, string>) {
  return text.replace(VAR, (whole, name: string) => vars[name] ?? whole)
}

/** Encodes a part of a query or a form, but leaves a variable for the environment and a key's
 * placeholder for the key store to find. */
export function encodePart(text: string, placeholder = PLACEHOLDER) {
  let out = ''
  let at = 0
  for (const m of text.matchAll(placeholder)) {
    out += encodeURIComponent(text.slice(at, m.index)) + m[0]
    at = m.index + m[0].length
  }
  return out + encodeURIComponent(text.slice(at))
}

/** A value written for a form already, `red%20shoes+new`: encoding it again would change it. */
const FORM_ENCODED = /^(?=.*%[\da-f]{2})(?:[\w.~!*'()+-]|%[\da-f]{2})*$/i

const formPart = (value: string, placeholder: RegExp) =>
  FORM_ENCODED.test(value) ? value : encodePart(value, placeholder)

/** A form with its keys put in, the last step before it goes, by the rules of `fillForm`. The name
 * of a key is any text, so its `&` and `=` are not the form's. */
export function fillFormKeys(text: string, key: RegExp, valueOf: (name: string) => string) {
  const marks = text.replace(key, (whole) => '_'.repeat(whole.length))
  return text.replace(key, (whole, name: string, at: number) => {
    const end = marks.indexOf('&', at)
    const field = marks.slice(marks.lastIndexOf('&', at) + 1, end < 0 ? undefined : end)
    // Nothing is left to find in a key's value: all of it is data.
    return field.includes('=') ? formPart(valueOf(name), NOTHING) : valueOf(name)
  })
}

/** A form with its variables put in, each value as one part of its field whatever is in it. What is
 * written out stays to the letter, and a variable standing for whole fields goes in as it is. */
function fillForm(text: string, vars: Record<string, string>) {
  return text
    .split('&')
    .map((field) =>
      field.includes('=')
        ? field.replace(VAR, (whole, name: string) => {
            const value = vars[name]
            if (value === undefined) return whole
            return formPart(value, KEY)
          })
        : fill(field, vars)
    )
    .join('&')
}

const on = (pairs: Pair[]) => pairs.filter((p) => !p.off && p.key.trim())

/** Whether a query as written still says what the lines that are on do: `ids=1,2&flag`. */
function says(written: string, pairs: Pair[]) {
  const parts = written.split('&').filter(Boolean)
  const same = (text: string, value: string) => {
    if (text === value) return true
    try {
      return decodeURIComponent(text.replace(/\+/g, ' ')) === value
    } catch {
      return false
    }
  }
  return (
    parts.length === pairs.length &&
    parts.every((part, i) => {
      const eq = part.indexOf('=')
      return (
        same(eq < 0 ? part : part.slice(0, eq), pairs[i].key) &&
        same(eq < 0 ? '' : part.slice(eq + 1), pairs[i].value)
      )
    })
  )
}

/** `written` is the query as the request's file has it: kept to the letter, only its variables
 * filled, until the lines say something else. */
export function addressOf(doc: RequestDoc, vars: Record<string, string>, written = '') {
  const query =
    written && says(written, on(doc.params))
      ? written.replace(VAR, (whole, name: string) =>
          vars[name] === undefined ? whole : encodePart(vars[name])
        )
      : on(doc.params)
          .map((p) => `${encodePart(fill(p.key, vars))}=${encodePart(fill(p.value, vars))}`)
          .join('&')
  const url = fill(doc.url, vars)
  return query ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url
}

export interface Outgoing {
  method: Method
  url: string
  headers: Record<string, string>
  body?: string
  /** Said to the key store of a body that is a form: a key goes in as one part of its field. */
  form?: boolean
}

/** Whether a value is in a request somewhere, as it is or as an address or a form writes it. */
export function carries(out: Outgoing, value: string) {
  if (!value) return false
  return [out.url, ...Object.entries(out.headers).flat(), out.body ?? ''].some(
    (text) => text.includes(value) || text.includes(encodeURIComponent(value))
  )
}

const FORM_TYPE = 'application/x-www-form-urlencoded'

/** What a body is said to be when the request does not say it itself. */
const BODY_TYPE: Partial<Record<string, string>> = {
  json: 'application/json',
  form: FORM_TYPE,
}

/** Whether the body leaves as a form: by the type its headers give it, whatever it was written as
 * before a script made it into another, or else by what it is written as. */
export function sentAsForm(doc: RequestDoc, headers: Record<string, string>) {
  const given = Object.keys(headers).find((key) => key.toLowerCase() === 'content-type')
  return given === undefined
    ? doc.body?.format === 'form'
    : headers[given].toLowerCase().includes(FORM_TYPE)
}

export function outgoing(
  doc: RequestDoc,
  vars: Record<string, string>,
  written?: string
): Outgoing {
  const headers: Record<string, string> = {}
  for (const h of on(doc.headers)) headers[fill(h.key, vars).trim()] = fill(h.value, vars)
  const given = Object.keys(headers).find((key) => key.toLowerCase() === 'content-type')
  const body =
    doc.body?.text && doc.method !== 'GET' && doc.method !== 'HEAD'
      ? (sentAsForm(doc, headers) ? fillForm : fill)(doc.body.text, vars)
      : undefined
  const type = body === undefined ? undefined : BODY_TYPE[doc.body!.format]
  if (type && given === undefined) headers['Content-Type'] = type
  return {
    method: doc.method,
    url: addressOf(doc, vars, written),
    headers,
    ...(body !== undefined ? { body } : {}),
  }
}

function texts(doc: RequestDoc) {
  return [
    doc.url,
    ...on(doc.params).flatMap((p) => [p.key, p.value]),
    ...on(doc.headers).flatMap((h) => [h.key, h.value]),
    ...(doc.method !== 'GET' && doc.method !== 'HEAD' && doc.body ? [doc.body.text] : []),
  ]
}

/** The keys a request names, in the order they appear. */
export function keyNamesOf(doc: RequestDoc): string[] {
  return [...new Set(texts(doc).flatMap((t) => [...t.matchAll(KEY)].map((m) => m[1])))]
}

/** The variables a request uses, in the order they appear. */
const usedVars = (doc: RequestDoc) => [
  ...new Set(texts(doc).flatMap((text) => [...text.matchAll(VAR)].map((m) => m[1]))),
]

/** The variables a request uses that the environment has no value for. */
export function missingVars(doc: RequestDoc, vars: Record<string, string>): string[] {
  return usedVars(doc).filter((name) => vars[name] === undefined)
}

/** A value the request uses that is itself written with one left as it is, a secret most often:
 * it would go out as `{{name}}`. What an earlier answer holds is data, braces and all. */
function unfilledVar(doc: RequestDoc, vars: Record<string, string>) {
  for (const name of usedVars(doc)) {
    const inner = name.includes('.response.') ? undefined : [...vars[name].matchAll(VAR)][0]
    if (inner) return { name, variable: inner[0] }
  }
  return undefined
}

/** Why a request cannot go as it is, in words: a variable with no value or one only half filled,
 * a key not there. */
export function whyBlocked(
  doc: RequestDoc,
  vars: Record<string, string>,
  environment: string | undefined,
  hasKey: (name: string) => boolean
): string | undefined {
  const missing = missingVars(doc, vars)[0]
  if (missing) return `${missing} has no value in ${environment ?? 'any environment'}`
  const unfilled = unfilledVar(doc, vars)
  if (unfilled) return agentText('requests.unfilledValue', unfilled)
  const absent = keyNamesOf(doc).find((name) => !hasKey(name))
  return absent ? `The key ${absent} is not on this device` : undefined
}

/** Lines as the tab draws them: a key's line says so, and why it cannot go when it cannot. */
export function pairsForView(pairs: Pair[], hasKey: (name: string) => boolean): HttpPair[] {
  return pairs.map((p) => {
    const names = [...p.value.matchAll(KEY)].map((m) => m[1])
    const absent = names.find((n) => !hasKey(n))
    return {
      key: p.key,
      value: p.value,
      ...(p.off ? { off: true } : {}),
      ...(names.length ? { secret: true } : {}),
      ...(absent ? { missing: `The key ${absent} is not on this device` } : {}),
    }
  })
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** The request as a curl line, keys still by name: copying never puts a key on the clipboard. */
export function toCurl(out: Outgoing): string {
  return [
    'curl',
    ...(out.method !== 'GET' ? ['-X', out.method] : []),
    quote(out.url),
    ...Object.entries(out.headers).flatMap(([k, v]) => ['-H', quote(`${k}: ${v}`)]),
    ...(out.body !== undefined ? ['--data-raw', quote(out.body)] : []),
  ].join(' ')
}

export interface CheckedAnswer {
  status: number
  ms: number
  bytes: number
  headers: { key: string; value: string }[]
  body: string
}

type Op = '==' | '!=' | '<=' | '>=' | '<' | '>' | 'contains'

function literal(text: string): unknown {
  const t = text.trim()
  try {
    return JSON.parse(t)
  } catch {
    return t
  }
}

function at(value: unknown, path: string): unknown {
  let current = value
  for (const m of path.matchAll(/\.([^.[\]]+)|\[(\d+)\]/g)) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[m[1] ?? m[2]]
  }
  return current
}

function compare(actual: unknown, op: Op, expected: unknown): boolean {
  if (op === 'contains')
    return (
      actual !== undefined &&
      (typeof actual === 'string' ? actual : JSON.stringify(actual)).includes(
        typeof expected === 'string' ? expected : JSON.stringify(expected)
      )
    )
  if (op === '==') return JSON.stringify(actual) === JSON.stringify(expected)
  if (op === '!=') return JSON.stringify(actual) !== JSON.stringify(expected)
  const a = Number(actual),
    b = Number(expected)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b
}

/** One check of an answer: `status == 201`, `ms < 500`, `header content-type contains json`,
 * `body.items[0].qty == 2`, `body contains done`. A check that cannot be read fails. */
function check(text: string, answer: CheckedAnswer): boolean {
  const m =
    /^\s*(status|ms|bytes|header\s+[\w-]+|body((?:\.[^\s.[\]]+|\[\d+\])*))\s+(==|!=|<=|>=|<|>|contains)\s+(.+)$/.exec(
      text
    )
  if (!m) return false
  const [, subject, path, op, raw] = m
  let actual: unknown
  if (subject === 'status') actual = answer.status
  else if (subject === 'ms') actual = answer.ms
  else if (subject === 'bytes') actual = answer.bytes
  else if (subject.startsWith('header')) {
    const name = subject.split(/\s+/)[1].toLowerCase()
    actual = answer.headers.find((h) => h.key.toLowerCase() === name)?.value
  } else if (!path) actual = answer.body
  else {
    try {
      actual = at(JSON.parse(answer.body), path)
    } catch {
      return false
    }
  }
  const expected = op === 'contains' ? raw.trim() : literal(raw)
  return compare(actual, op as Op, expected)
}

export function evaluateChecks(checks: string[], answer: CheckedAnswer): HttpCheck[] {
  return checks.map((text) => ({ text, passed: check(text, answer) }))
}
