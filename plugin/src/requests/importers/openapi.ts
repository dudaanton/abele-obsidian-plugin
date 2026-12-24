// An OpenAPI (or Swagger 2) description: one request per operation, in the folder of its first
// tag, its path parameters as variables of the environment and the first server as `base`.
import type { EnvVar, Pair } from '../wire'
import { credential, isMethod, leave, request, type Imported, type ImportedRequest } from './shared'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown) =>
  v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v)

type Resolve = (v: unknown) => Obj
/** Follows a `$ref` within the description; one that leads elsewhere, or round in circles, is
 * an empty object. */
function resolver(doc: Obj): Resolve {
  return (value) => {
    let at = obj(value)
    for (let hops = 0; typeof at.$ref === 'string'; hops++) {
      if (hops > 20 || !at.$ref.startsWith('#/')) return {}
      let found: unknown = doc
      for (const part of at.$ref.slice(2).split('/'))
        found = obj(found)[part.replace(/~1/g, '/').replace(/~0/g, '~')]
      at = obj(found)
    }
    return at
  }
}

/** A parameter or a schema's example, default, or first allowed value. */
function sample(p: Obj, resolve: Resolve): string {
  const schema = resolve(p.schema)
  for (const v of [p.example, schema.example, p.default, schema.default, list(schema.enum)[0]])
    if (v !== undefined) return text(v)
  return ''
}

function serverOf(doc: Obj): string {
  const first = obj(list(doc.servers)[0])
  if (typeof first.url === 'string') {
    let url = first.url
    for (const [name, v] of Object.entries(obj(first.variables)))
      url = url.replace(`{${name}}`, text(obj(v).default))
    return url.replace(/\/$/, '')
  }
  if (typeof doc.host === 'string')
    return `${text(list(doc.schemes)[0]) || 'https'}://${doc.host}${text(doc.basePath).replace(/\/$/, '')}`
  return ''
}

export function importOpenApi(doc: Obj): Imported {
  const title = text(obj(doc.info).title) || 'Imported'
  const leftOut: string[] = []
  const skipped: string[] = []
  const base = serverOf(doc)
  const resolve = resolver(doc)
  const vars: EnvVar[] = base ? [{ key: 'base', value: base }] : []
  const requests: ImportedRequest[] = []
  for (const [path, raw] of Object.entries(obj(doc.paths))) {
    const item = resolve(raw)
    const shared = list(item.parameters).map(resolve)
    for (const [verb, raw] of Object.entries(item)) {
      const method = verb.toUpperCase()
      if (verb === 'trace')
        skipped.push(`${verb.toUpperCase()} ${path}: TRACE is not a method a request can have`)
      if (!isMethod(method)) continue
      const op = obj(raw)
      // An operation's own parameter stands for the path's one of the same name and place.
      const own = list(op.parameters).map(resolve)
      const parameters = [
        ...shared.filter((p) => !own.some((o) => o.name === p.name && o.in === p.in)),
        ...own,
      ]
      const params: Pair[] = []
      const headers: Pair[] = []
      for (const p of parameters) {
        const name = text(p.name)
        if (!name) continue
        if (p.in === 'path' && !vars.some((v) => v.key === name))
          vars.push({ key: name, value: sample(p, resolve) })
        else if (p.in === 'query') params.push({ key: name, value: sample(p, resolve) })
        else if (p.in === 'header') {
          if (credential(name, sample(p, resolve))) leave(leftOut, name)
          else headers.push({ key: name, value: sample(p, resolve) })
        }
      }
      const content = obj(resolve(op.requestBody).content)
      const json = obj(content['application/json'])
      const form = obj(content['application/x-www-form-urlencoded'])
      const example =
        json.example ??
        resolve(Object.values(obj(json.examples))[0]).value ??
        resolve(json.schema).example
      const formExample = form.example ?? resolve(form.schema).example
      const body =
        example !== undefined
          ? { format: 'json' as const, text: JSON.stringify(example, null, 2) }
          : formExample !== undefined
            ? {
                format: 'form' as const,
                text: Object.entries(obj(formExample))
                  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(text(v))}`)
                  .join('&'),
              }
            : undefined
      if (body && !headers.some((h) => /^content-type$/i.test(h.key)))
        headers.unshift({
          key: 'Content-Type',
          value: body.format === 'json' ? 'application/json' : 'application/x-www-form-urlencoded',
        })
      requests.push({
        collection: text(list(op.tags)[0]) || title,
        doc: request({
          name: text(op.summary) || text(op.operationId) || `${method} ${path}`,
          method,
          url: `${base ? '{{base}}' : ''}${path.replace(/\{([^}]+)\}/g, '{{$1}}')}`,
          params,
          headers,
          ...(body ? { body } : {}),
        }),
      })
    }
  }
  return { collection: title, requests, vars, leftOut, skipped }
}
