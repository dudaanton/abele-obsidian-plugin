import { describe, expect, it } from 'vitest'
import {
  addressOf,
  evaluateChecks,
  keyNamesOf,
  missingVars,
  outgoing,
  pairsForView,
  toCurl,
  varsOf,
  whyBlocked,
} from '@/requests/resolve'
import type { RequestDoc, EnvironmentDoc } from '@/requests/wire'

it('adds JSON Content-Type unless the user supplied an active one', () => {
  const request = doc({ headers: [] })
  expect(outgoing(request, {}).headers).toEqual({ 'Content-Type': 'application/json' })
  request.headers = [{ key: 'content-type', value: 'application/custom' }]
  expect(outgoing(request, {}).headers).toEqual({ 'content-type': 'application/custom' })
  request.headers[0]!.off = true
  expect(outgoing(request, {}).headers).toEqual({ 'Content-Type': 'application/json' })
})

const doc = (over: Partial<RequestDoc> = {}): RequestDoc => ({
  name: 'Create sample',
  method: 'POST',
  url: '{{base}}/samples/{{id}}',
  params: [
    { key: 'q', value: 'a b&{{tag}}' },
    { key: 'sig', value: '${abele_key:sample-key}' },
    { key: 'debug', value: '1', off: true },
  ],
  headers: [
    { key: 'Authorization', value: 'Bearer ${abele_key:sample-key}' },
    { key: 'X-Off', value: 'x', off: true },
    { key: 'X-Token', value: '{{token}}' },
  ],
  body: { format: 'json', text: '{"tag":"{{tag}}"}' },
  scripts: {},
  checks: [],
  ...over,
})
const env: EnvironmentDoc = {
  name: 'local',
  vars: [
    { key: 'base', value: 'http://localhost:4000' },
    { key: 'id', value: '7' },
    { key: 'tag', value: 'red' },
    { key: 'unused', value: 'x', off: true },
    { key: 'token', secret: true },
  ],
}

describe('a saved request made ready to go', () => {
  it('puts the environment in, secrets from memory, and leaves keys by name', () => {
    const vars = varsOf(env, { token: 'tok-123' })
    expect(vars).toEqual({ base: 'http://localhost:4000', id: '7', tag: 'red', token: 'tok-123' })
    expect(addressOf(doc(), vars)).toBe(
      'http://localhost:4000/samples/7?q=a%20b%26red&sig=${abele_key:sample-key}'
    )
    const out = outgoing(doc(), vars)
    expect(out).toEqual({
      method: 'POST',
      url: 'http://localhost:4000/samples/7?q=a%20b%26red&sig=${abele_key:sample-key}',
      headers: {
        Authorization: 'Bearer ${abele_key:sample-key}',
        'X-Token': 'tok-123',
        'Content-Type': 'application/json',
      },
      body: '{"tag":"red"}',
    })
    expect(keyNamesOf(doc())).toEqual(['sample-key'])
  })

  it('names the variables this environment has no value for', () => {
    expect(missingVars(doc(), varsOf(env, {}))).toEqual(['token'])
    expect(missingVars(doc({ url: '{{nowhere}}/x' }), varsOf(env, { token: 't' }))).toEqual([
      'nowhere',
    ])
  })

  it('never sends a body with GET', () => {
    expect(outgoing(doc({ method: 'GET' }), varsOf(env, { token: 't' })).body).toBeUndefined()
  })

  it('copies as curl with keys left by name', () => {
    const curl = toCurl(outgoing(doc(), varsOf(env, { token: 't' })))
    expect(curl).toContain(`curl -X POST 'http://localhost:4000/samples/7?q=a%20b%26red`)
    expect(curl).toContain(`-H 'Authorization: Bearer \${abele_key:sample-key}'`)
    expect(curl).toContain(`--data-raw '{"tag":"red"}'`)
    expect(toCurl({ method: 'GET', url: "http://x/'q'", headers: {} })).toBe(
      `curl 'http://x/'\\''q'\\'''`
    )
  })

  it('marks a key line as a key, and one the plugin does not have as missing', () => {
    const pairs = pairsForView(doc().headers, (name) => name !== 'sample-key')
    expect(pairs[0]).toEqual({
      key: 'Authorization',
      value: 'Bearer ${abele_key:sample-key}',
      secret: true,
      missing: 'The key sample-key is not on this device',
    })
    expect(pairsForView(doc().headers, () => true)[0]).not.toHaveProperty('missing')
  })
})

describe('checks of an answer', () => {
  const answer = {
    status: 201,
    ms: 84,
    bytes: 1200,
    headers: [{ key: 'content-type', value: 'application/json; charset=utf-8' }],
    body: '{"id":"o-1","items":[{"qty":2}],"ok":true}',
  }
  it('reads status, time, headers and paths into a JSON body', () => {
    expect(
      evaluateChecks(
        [
          'status == 201',
          'status < 400',
          'ms < 50',
          'header content-type contains json',
          'body.id == "o-1"',
          'body.items[0].qty == 2',
          'body.ok == true',
          'body contains o-1',
          'body.missing == 1',
          'what is this',
        ],
        answer
      )
    ).toEqual([
      { text: 'status == 201', passed: true },
      { text: 'status < 400', passed: true },
      { text: 'ms < 50', passed: false },
      { text: 'header content-type contains json', passed: true },
      { text: 'body.id == "o-1"', passed: true },
      { text: 'body.items[0].qty == 2', passed: true },
      { text: 'body.ok == true', passed: true },
      { text: 'body contains o-1', passed: true },
      { text: 'body.missing == 1', passed: false },
      { text: 'what is this', passed: false },
    ])
  })
})

it('says a form body is a form unless the request names another type', () => {
  const request = doc({ headers: [], body: { format: 'form', text: 'qty=2' } })
  expect(outgoing(request, {}).headers).toEqual({
    'Content-Type': 'application/x-www-form-urlencoded',
  })
  request.headers = [{ key: 'content-type', value: 'text/plain' }]
  expect(outgoing(request, {}).headers).toEqual({ 'content-type': 'text/plain' })
  expect(outgoing(doc({ headers: [], body: { format: 'text', text: 'x' } }), {}).headers).toEqual(
    {}
  )
})

it('fills a plain value written with other plain values, never with a secret', () => {
  const nested: EnvironmentDoc = {
    name: 'local',
    vars: [
      { key: 'base', value: '{{host}}/{{version}}' },
      { key: 'host', value: 'https://{{name}}.example.test' },
      { key: 'name', value: 'api' },
      { key: 'version', value: 'v1' },
      { key: 'loop', value: '{{loop}}x' },
      { key: 'header', value: 'Bearer {{token}} {{apiKey}}' },
      { key: 'token', secret: true },
      { key: 'apiKey', value: 'sample-plain-key' },
    ],
  }
  const vars = varsOf(nested, { token: 'sample-token' })
  expect(vars.base).toBe('https://api.example.test/v1')
  expect(vars.header).toBe('Bearer {{token}} {{apiKey}}')
  expect(vars.loop).toMatch(/^\{\{loop\}\}x*$/)
})

it('does not send a value still written with one that is not put into it', () => {
  const vars = varsOf(
    {
      name: 'local',
      vars: [
        { key: 'header', value: 'Bearer {{token}}' },
        { key: 'path', value: 'items/{{nowhere}}' },
        { key: 'token', secret: true },
      ],
    },
    { token: 'sample-token' }
  )
  const why = (over: Partial<RequestDoc>) =>
    whyBlocked(
      doc({ url: 'https://example.test', params: [], headers: [], ...over }),
      vars,
      'local',
      () => true
    )
  const header = [{ key: 'Authorization', value: '{{header}}' }]
  expect(why({ body: undefined, headers: header })).toBe(
    'header is written with {{token}}, which is not filled in there. Write {{token}} in the request itself.'
  )
  expect(why({ body: undefined, url: 'https://example.test/{{path}}' })).toContain('{{nowhere}}')
  expect(why({ body: undefined, headers: [{ ...header[0]!, off: true }] })).toBeUndefined()
  expect(
    why({ body: undefined, headers: [{ key: 'X-Token', value: '{{token}}' }] })
  ).toBeUndefined()
  // An answer is data: braces in it are no variables of ours.
  const taken = 'first.response.body.$.text'
  vars[taken] = 'a {{word}}'
  expect(why({ body: { format: 'text', text: `{{${taken}}}` } })).toBeUndefined()
})

describe('a form body filled from the environment', () => {
  const body = (text: string, vars: Record<string, string>, headers: RequestDoc['headers'] = []) =>
    outgoing(doc({ headers, body: { format: 'form', text } }), vars).body

  it('writes each value as one field of the form', () => {
    const sent = body('label={{label}}&note=a%26b&{{name}}=1', { label: 'A&B+C=ü', name: 'x y' })!
    expect(sent).toBe('label=A%26B%2BC%3D%C3%BC&note=a%26b&x%20y=1')
    expect([...new URLSearchParams(sent)]).toEqual([
      ['label', 'A&B+C=ü'],
      ['note', 'a&b'],
      ['x y', '1'],
    ])
  })

  it('leaves what a person typed as it is, a key by name too', () => {
    expect(body('q=one+two&raw=a b&k=${abele_key:sample-key}', {})).toBe(
      'q=one+two&raw=a b&k=${abele_key:sample-key}'
    )
    expect(body('k={{key}}', { key: '${abele_key:sample-key}' })).toBe('k=${abele_key:sample-key}')
  })

  it('leaves whole fields and values already written for a form as they are', () => {
    expect(body('a=1&{{more}}', { more: 'b=2&c=3' })).toBe('a=1&b=2&c=3')
    expect(body('q={{q}}', { q: 'red%20shoes+new' })).toBe('q=red%20shoes+new')
  })

  it('fills a body the request says is something else as it is written', () => {
    const type = [{ key: 'content-type', value: 'text/plain' }]
    expect(body('q={{q}}', { q: 'a&b' }, type)).toBe('q=a&b')
  })
})
