import { describe, expect, it, vi } from 'vitest'
import { detectFormat, importRequests } from '@/requests/importers'
import { addressOf } from '@/requests/resolve'

it('reports response variables instead of importing unresolved expressions', () => {
  const result = importRequests(
    '@itemId = {{create.response.body.$.id}}\n### Create item\n# @name create\nPOST https://example.test/items\n\n{}\n### Read item\nGET https://example.test/items/{{itemId}}'
  )
  expect(result.vars).toEqual([])
  expect(result.warnings?.join(' ')).toMatch(/itemId.*response variable/i)
  expect(result.requests[0]?.doc.name).toBe('Create item')
})

describe('importing requests from other clients', () => {
  it('reads a .http file of several requests with its variables', () => {
    const text = [
      '@base = http://localhost:4000',
      '@token = should-not-travel',
      '',
      '### List samples',
      'GET {{base}}/samples?page=2',
      'Accept: application/json',
      '',
      '###',
      '# @name Create sample',
      'POST {{base}}/samples',
      'Content-Type: application/json',
      'Authorization: Bearer {{token}}',
      '',
      '{"qty": 2}',
      '',
    ].join('\n')
    expect(detectFormat(text)).toBe('http')
    const r = importRequests(text)
    expect(r.requests.map((x) => [x.doc.name, x.doc.method, x.doc.url])).toEqual([
      ['List samples', 'GET', '{{base}}/samples'],
      ['Create sample', 'POST', '{{base}}/samples'],
    ])
    expect(r.requests[0]!.doc.params).toEqual([{ key: 'page', value: '2' }])
    expect(r.requests[1]!.doc.body).toEqual({ format: 'json', text: '{"qty": 2}' })
    // A header holding a variable is kept: the value is in the environment, not the request.
    expect(r.requests[1]!.doc.headers).toContainEqual({
      key: 'Authorization',
      value: 'Bearer {{token}}',
    })
    expect(r.vars).toEqual([
      { key: 'base', value: 'http://localhost:4000' },
      { key: 'token', secret: true },
    ])
  })

  it('reads a curl line, leaving any credential out and saying so', () => {
    const text = `curl -X POST 'https://api.example.test/v1/orders?dry=1' \\
  -H 'Content-Type: application/json' \\
  -H "Authorization: Bearer sk-sample-0123" \\
  -u sample-user:sample-pass \\
  --data-raw '{"qty":3,"note":"it'\\''s fine"}' --compressed`
    expect(detectFormat(text)).toBe('curl')
    const r = importRequests(text)
    expect(r.requests).toHaveLength(1)
    const doc = r.requests[0]!.doc
    expect(doc).toMatchObject({
      method: 'POST',
      url: 'https://api.example.test/v1/orders',
      params: [{ key: 'dry', value: '1' }],
      headers: [{ key: 'Content-Type', value: 'application/json' }],
      body: { format: 'json', text: `{"qty":3,"note":"it's fine"}` },
    })
    expect(JSON.stringify(r)).not.toContain('sk-sample-0123')
    expect(JSON.stringify(r)).not.toContain('sample-pass')
    expect(r.leftOut).toEqual(['Authorization', 'the user and password of -u'])
  })

  it('takes a body without a method as a POST, and -G as a query', () => {
    expect(importRequests(`curl https://x.test/a -d 'k=v'`).requests[0]!.doc).toMatchObject({
      method: 'POST',
      body: { format: 'form', text: 'k=v' },
    })
    expect(
      importRequests(`curl -G https://x.test/a --data-urlencode 'q=a b'`).requests[0]!.doc
    ).toMatchObject({ method: 'GET', params: [{ key: 'q', value: 'a b' }] })
  })

  it('reads a HAR file without its cookies or session headers', () => {
    const har = JSON.stringify({
      log: {
        entries: [
          {
            request: {
              method: 'GET',
              url: 'https://shop.example.test/api/items?limit=5',
              headers: [
                { name: ':authority', value: 'shop.example.test' },
                { name: 'Accept', value: 'application/json' },
                { name: 'Cookie', value: 'session=abc' },
              ],
              queryString: [{ name: 'limit', value: '5' }],
            },
          },
          {
            request: {
              method: 'POST',
              url: 'https://shop.example.test/api/cart',
              headers: [{ name: 'Content-Type', value: 'application/json' }],
              queryString: [],
              postData: { mimeType: 'application/json', text: '{"id":"item-1"}' },
            },
          },
        ],
      },
    })
    expect(detectFormat(har)).toBe('har')
    const r = importRequests(har)
    expect(r.requests.map((x) => x.doc.name)).toEqual(['GET /api/items', 'POST /api/cart'])
    expect(r.requests[0]!.doc.headers).toEqual([{ key: 'Accept', value: 'application/json' }])
    expect(r.requests[0]!.doc.params).toEqual([{ key: 'limit', value: '5' }])
    expect(r.requests[1]!.doc.body?.text).toBe('{"id":"item-1"}')
    expect(r.leftOut).toEqual(['Cookie'])
    expect(r.vars).toEqual([{ key: 'base', value: 'https://shop.example.test' }])
    expect(r.requests[0]!.doc.url).toBe('{{base}}/api/items')
  })

  it('reads an OpenAPI description, YAML or JSON, as one request per operation', () => {
    const yaml = [
      'openapi: 3.0.3',
      'info: { title: Sample shop, version: "1" }',
      'servers: [{ url: "https://api.example.test/v2" }]',
      'paths:',
      '  /orders/{orderId}:',
      '    get:',
      '      summary: Read an order',
      '      tags: [Orders]',
      '      parameters:',
      '        - { name: orderId, in: path, required: true, schema: { type: string } }',
      '        - { name: expand, in: query, schema: { type: string, example: items } }',
      '        - { name: X-Trace, in: header, schema: { type: string, default: off } }',
      '  /orders:',
      '    post:',
      '      operationId: createOrder',
      '      tags: [Orders]',
      '      requestBody:',
      '        content:',
      '          application/json:',
      '            example: { qty: 2 }',
      '',
    ].join('\n')
    expect(detectFormat(yaml)).toBe('openapi')
    const r = importRequests(yaml)
    expect(r.collection).toBe('Sample shop')
    expect(r.vars).toEqual([
      { key: 'base', value: 'https://api.example.test/v2' },
      { key: 'orderId', value: '' },
    ])
    expect(r.requests.map((x) => [x.collection, x.doc.name, x.doc.method, x.doc.url])).toEqual([
      ['Orders', 'Read an order', 'GET', '{{base}}/orders/{{orderId}}'],
      ['Orders', 'createOrder', 'POST', '{{base}}/orders'],
    ])
    expect(r.requests[0]!.doc.params).toEqual([{ key: 'expand', value: 'items' }])
    expect(r.requests[0]!.doc.headers).toEqual([{ key: 'X-Trace', value: 'off' }])
    expect(r.requests[1]!.doc.body).toEqual({ format: 'json', text: '{\n  "qty": 2\n}' })
  })

  it('reads a Bruno request with its asserts as checks', () => {
    const bru = [
      'meta {',
      '  name: Create sample',
      '  type: http',
      '  seq: 1',
      '}',
      '',
      'post {',
      '  url: {{base}}/samples',
      '  body: json',
      '  auth: none',
      '}',
      '',
      'params:query {',
      '  source: import',
      '  ~debug: 1',
      '}',
      '',
      'headers {',
      '  Content-Type: application/json',
      '}',
      '',
      'body:json {',
      '  {',
      '    "qty": 2',
      '  }',
      '}',
      '',
      'assert {',
      '  res.status: eq 201',
      '}',
      '',
    ].join('\n')
    expect(detectFormat(bru)).toBe('bruno')
    const doc = importRequests(bru).requests[0]!.doc
    expect(doc).toEqual({
      name: 'Create sample',
      method: 'POST',
      url: '{{base}}/samples',
      params: [
        { key: 'source', value: 'import' },
        { key: 'debug', value: '1', off: true },
      ],
      headers: [{ key: 'Content-Type', value: 'application/json' }],
      body: { format: 'json', text: '{\n  "qty": 2\n}' },
      scripts: {},
      checks: ['status == 201'],
    })
  })

  it('turns every secret written out in a query or a body into a value kept in memory', () => {
    const har = JSON.stringify({
      log: {
        entries: [
          {
            request: {
              method: 'POST',
              url: 'https://shop.example.test/login?api_key=k-123&page=1',
              headers: [{ name: 'Authorization', value: 'Bearer {{token}}' }],
              queryString: [
                { name: 'api_key', value: 'k-123' },
                { name: 'page', value: '1' },
              ],
              postData: {
                mimeType: 'application/json',
                text: '{"user":"sample","password":"p-456","nested":{"client_secret":"c-789"}}',
              },
            },
          },
          {
            request: {
              method: 'POST',
              url: 'https://shop.example.test/form',
              headers: [{ name: 'X-Api-Key', value: '{{token}}extra' }],
              postData: { mimeType: 'application/x-www-form-urlencoded', text: 'user=a&pass=b-1' },
            },
          },
        ],
      },
    })
    const r = importRequests(har)
    const text = JSON.stringify(r.requests)
    for (const secret of ['k-123', 'p-456', 'c-789', 'b-1', 'extra'])
      expect(text).not.toContain(secret)
    expect(r.requests[0]!.doc.params).toEqual([
      { key: 'api_key', value: '{{api_key}}' },
      { key: 'page', value: '1' },
    ])
    // A variable and the scheme's word are not a credential written out.
    expect(r.requests[0]!.doc.headers).toEqual([
      { key: 'Authorization', value: 'Bearer {{token}}' },
    ])
    expect(r.requests[1]!.doc.body?.text).toBe('user=a&pass={{pass}}')
    expect(r.vars).toEqual(
      expect.arrayContaining([
        { key: 'api_key', secret: true },
        { key: 'password', secret: true },
        { key: 'client_secret', secret: true },
        { key: 'pass', secret: true },
      ])
    )
    expect(r.leftOut).toContain('X-Api-Key')
    expect(r.leftOut).toContain('the value of password')
  })

  it('reads a Postman collection: folders as collections, its variables, unusable bodies skipped', () => {
    const postman = JSON.stringify({
      info: {
        name: 'Sample shop',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      variable: [
        { key: 'base', value: 'https://shop.example.test' },
        { key: 'apiToken', value: 'sk-1' },
        { key: 'tenant', value: 'tn-2', type: 'secret' },
      ],
      item: [
        {
          name: 'Orders',
          item: [
            {
              name: 'Create order',
              request: {
                method: 'POST',
                header: [{ key: 'Content-Type', value: 'application/json' }],
                url: { raw: '{{base}}/orders?dry=1' },
                body: { mode: 'raw', raw: '{"qty":2}' },
              },
            },
            {
              name: 'Upload receipt',
              request: {
                method: 'POST',
                url: '{{base}}/receipts',
                body: { mode: 'formdata', formdata: [] },
              },
            },
          ],
        },
        { name: 'Ping', request: '{{base}}/ping' },
      ],
    })
    expect(detectFormat(postman)).toBe('postman')
    const r = importRequests(postman)
    expect(r.collection).toBe('Sample shop')
    expect(r.requests.map((x) => [x.collection, x.doc.name, x.doc.method, x.doc.url])).toEqual([
      ['Orders', 'Create order', 'POST', '{{base}}/orders'],
      [undefined, 'Ping', 'GET', '{{base}}/ping'],
    ])
    expect(r.requests[0]!.doc.body).toEqual({ format: 'json', text: '{"qty":2}' })
    expect(r.skipped).toEqual(['Upload receipt: a formdata body'])
    expect(r.vars).toEqual([
      { key: 'base', value: 'https://shop.example.test' },
      { key: 'apiToken', secret: true },
      { key: 'tenant', secret: true },
    ])
    expect(JSON.stringify(r)).not.toContain('sk-1')
    expect(JSON.stringify(r)).not.toContain('tn-2')
  })

  it('reads an Insomnia export with its groups and environment', () => {
    const insomnia = JSON.stringify({
      _type: 'export',
      __export_format: 4,
      resources: [
        { _id: 'wrk_1', _type: 'workspace', name: 'Sample API' },
        { _id: 'fld_1', _type: 'request_group', parentId: 'wrk_1', name: 'Items' },
        {
          _id: 'env_1',
          _type: 'environment',
          parentId: 'wrk_1',
          data: { base: 'http://localhost:4000' },
        },
        {
          _id: 'env_2',
          _type: 'environment',
          parentId: 'env_1',
          isPrivate: true,
          data: { tenant: 'private-1' },
        },
        {
          _id: 'req_1',
          _type: 'request',
          parentId: 'fld_1',
          name: 'List items',
          method: 'GET',
          url: '{{ _.base }}/items',
          parameters: [{ name: 'page', value: '2' }],
          headers: [{ name: 'Accept', value: 'application/json' }],
          body: {},
        },
      ],
    })
    expect(detectFormat(insomnia)).toBe('insomnia')
    const r = importRequests(insomnia)
    expect(r.collection).toBe('Sample API')
    expect(r.requests[0]).toEqual({
      collection: 'Items',
      doc: expect.objectContaining({
        name: 'List items',
        url: '{{base}}/items',
        params: [{ key: 'page', value: '2' }],
        headers: [{ key: 'Accept', value: 'application/json' }],
      }),
    })
    expect(r.vars).toEqual([
      { key: 'base', value: 'http://localhost:4000' },
      { key: 'tenant', secret: true },
    ])
    expect(JSON.stringify(r)).not.toContain('private-1')
  })

  it('reads a Bruno collection export', () => {
    const bruno = JSON.stringify({
      name: 'Sample bruno',
      version: '1',
      items: [
        {
          type: 'folder',
          name: 'Samples',
          items: [
            {
              type: 'http-request',
              name: 'Create sample',
              request: {
                method: 'POST',
                url: '{{base}}/samples',
                headers: [{ name: 'Content-Type', value: 'application/json', enabled: true }],
                params: [],
                body: { mode: 'json', json: '{"qty":2}' },
              },
            },
            { type: 'graphql-request', name: 'Query samples', request: {} },
          ],
        },
      ],
    })
    expect(detectFormat(bruno)).toBe('bruno-export')
    const r = importRequests(bruno)
    expect(r.requests.map((x) => [x.collection, x.doc.name])).toEqual([
      ['Samples', 'Create sample'],
    ])
    expect(r.skipped).toEqual(['Query samples: a graphql-request request'])
  })

  it('says plainly what it cannot read', () => {
    expect(() => importRequests('hello there')).toThrow(
      'The clipboard holds no request: paste a curl command, a .http file, or a Postman, Insomnia or Bruno export'
    )
  })
})

describe('bringing imported requests into the project', () => {
  it('refreshes the list once after importing a batch', async () => {
    const { importInto } = await import('@/requests/importInto')
    const { RequestsModel } = await import('@/requests/RequestsModel')
    const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
    const node = fakeNode()
    const model = new RequestsModel(node.rpc, 'project-1', ports())
    await model.load()
    const list = vi.spyOn(node.rpc, 'list')
    await importInto(
      model,
      importRequests(
        '### First\nGET https://example.test/first\n### Second\nGET https://example.test/second'
      )
    )
    expect(list).toHaveBeenCalledOnce()
    expect(
      model.state.collections.flatMap((c) => c.requests).some((r) => r.name === 'Second')
    ).toBe(true)
  })
  it('makes each request under a name not taken and adds the values the environment lacks', async () => {
    const { importInto, importWords } = await import('@/requests/importInto')
    const { RequestsModel, forgetRequestSecrets } = await import('@/requests/RequestsModel')
    const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
    forgetRequestSecrets()
    const node = fakeNode()
    const model = new RequestsModel(node.rpc, 'project-1', ports())
    await model.load()
    await model.selectEnvironment('local')
    const imported = importRequests(
      [
        '@base = http://elsewhere.test',
        '@port = 4000',
        '@port = 5000',
        '### Create sample',
        'POST {{base}}/samples',
        'Cookie: session=abc',
        '',
      ].join('\n')
    )
    const outcome = await importInto(model, imported, 'Samples')
    expect(outcome.made).toEqual(['Samples/Create sample 2.http'])
    // The environment keeps its own base; only what it lacked is added.
    expect(outcome.vars).toEqual(['port'])
    expect(node.envs.get('local')!.vars).toContainEqual({ key: 'port', value: '4000' })
    expect(node.envs.get('local')!.vars[0]).toEqual({ key: 'base', value: 'http://localhost:4000' })
    expect(importWords(outcome, 'local')).toBe(
      'Imported 1 request into Samples. Added to local: port. Left out, as they carried credentials: Cookie. Put them back as saved keys, ${abele_key:name}.'
    )
  })
})

describe('curl lines as people and browsers write them', () => {
  const one = (line: string) => importRequests(line).requests[0]!.doc
  it('reads options written together with their values or with each other', () => {
    expect(
      one(`curl -XPUT -d'{"qty":2}' -HAccept:text/plain https://example.test/a`)
    ).toMatchObject({
      method: 'PUT',
      url: 'https://example.test/a',
      headers: [{ key: 'Accept', value: 'text/plain' }],
      body: { text: '{"qty":2}' },
    })
    expect(one('curl -sSX DELETE https://example.test/a')).toMatchObject({
      method: 'DELETE',
      url: 'https://example.test/a',
    })
    expect(one('curl -sI https://example.test/a').method).toBe('HEAD')
    expect(one('curl --head https://example.test/a').method).toBe('HEAD')
    const signedIn = importRequests('curl -usample-user:sample-pass https://example.test/a')
    expect(signedIn.leftOut).toEqual(['the user and password of -u'])
    expect(JSON.stringify(signedIn)).not.toContain('sample-pass')
  })
  it('never takes the value of an option for the address', () => {
    for (const option of [
      '-F file=sample',
      '--cert sample.pem',
      '--resolve a:1:b',
      '-T sample.txt',
    ])
      expect(one(`curl ${option} https://example.test/a`).url).toBe('https://example.test/a')
  })
  it('sends --json as JSON', () => {
    expect(one(`curl --json '{"qty":2}' https://example.test/a`)).toMatchObject({
      method: 'POST',
      url: 'https://example.test/a',
      headers: [
        { key: 'Content-Type', value: 'application/json' },
        { key: 'Accept', value: 'application/json' },
      ],
      body: { format: 'json', text: '{"qty":2}' },
    })
  })
  it('says which bodies a command keeps elsewhere, instead of sending their names', () => {
    const file = importRequests('curl https://example.test/a -d @sample.json')
    expect(file.requests[0]!.doc.method).toBe('POST')
    expect(file.requests[0]!.doc.body).toBeUndefined()
    expect(file.warnings?.join()).toContain('sample.json')
    const form = importRequests('curl https://example.test/a -F photo=@sample.png')
    expect(form.requests[0]!.doc.method).toBe('POST')
    expect(form.warnings).toHaveLength(1)
    // Written to be sent as it is.
    expect(one(`curl https://example.test/a --data-raw '@sample'`).body?.text).toBe('@sample')
  })
  it('reads the quoting a browser copies special characters with', () => {
    const line = String.raw`curl 'https://example.test/a' --data-raw $'{"note":"it\'s \u0021 a\\nb"}'`
    expect(one(line).body?.text).toBe(String.raw`{"note":"it's ! a\nb"}`)
  })
  it('joins lines continued with Windows line ends', () => {
    expect(one("curl 'https://example.test/a' \\\r\n  -H 'Accept: text/plain'\r\n")).toMatchObject({
      url: 'https://example.test/a',
      headers: [{ key: 'Accept', value: 'text/plain' }],
    })
  })
  it('says a method no request can have, instead of sending another one', () => {
    const r = importRequests('curl -X PURGE https://example.test/a')
    expect(r.requests).toEqual([])
    expect(r.skipped).toEqual([
      'PURGE https://example.test/a: PURGE is not a method a request can have',
    ])
  })
})

it('keeps variables of a form body as variables the environment fills', () => {
  const urlencoded = (key: string, params: unknown[]) => ({ mode: 'urlencoded', [key]: params })
  const postman = importRequests(
    JSON.stringify({
      info: { name: 'Sample', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/' },
      item: [
        {
          name: 'Form',
          request: {
            method: 'POST',
            url: 'https://example.test/form',
            body: urlencoded('urlencoded', [
              { key: 'item', value: '{{itemId}}' },
              { key: 'note', value: 'a&b' },
            ]),
          },
        },
      ],
    })
  )
  expect(postman.requests[0]!.doc.body?.text).toBe('item={{itemId}}&note=a%26b')
  const bru = importRequests(
    'post {\n  url: https://example.test/form\n  body: form-urlencoded\n}\n\nbody:form-urlencoded {\n  item: {{itemId}}\n}\n'
  )
  expect(bru.requests[0]!.doc.body?.text).toBe('item={{itemId}}')
})

it('leaves variables of an address readable when it is written out', () => {
  const doc = importRequests('GET https://example.test/items?id={{itemId}}&q=a%20b').requests[0]!
    .doc
  expect(addressOf(doc, {})).toBe('https://example.test/items?id={{itemId}}&q=a%20b')
  expect(addressOf(doc, { itemId: 'a b' })).toBe('https://example.test/items?id=a%20b&q=a%20b')
})

it('encodes a curl value given without a name as that value alone', () => {
  const body = (value: string) =>
    importRequests(`curl https://example.test/a --data-urlencode '${value}'`).requests[0]!.doc.body
  expect(body('a b')?.text).toBe('a%20b')
  expect(body('=a b')?.text).toBe('a%20b')
  expect(body('note=a b')?.text).toBe('note=a%20b')
})

it('finds a free name for requests whose long names differ only past the limit', async () => {
  const { importInto } = await import('@/requests/importInto')
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { doc, fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const model = new RequestsModel(fakeNode().rpc, 'project-1', ports())
  await model.load()
  const name = `GET /${'long-path/'.repeat(20)}`
  const made = await importInto(model, {
    collection: 'Long',
    requests: [{ doc: doc({ name }) }, { doc: doc({ name }) }, { doc: doc({ name }) }],
    vars: [],
    leftOut: [],
  })
  expect(new Set(made.made).size).toBe(3)
  await model.open(made.made[0]!)
  const copies = [await model.duplicate(made.made[0]!), await model.duplicate(made.made[0]!)]
  expect(new Set([...made.made, ...copies]).size).toBe(5)
}, 5000)

it('follows the references of an OpenAPI description and lets an operation override its path', () => {
  const r = importRequests(
    JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Sample' },
      paths: {
        '/items/{itemId}': {
          parameters: [
            { $ref: '#/components/parameters/ItemId' },
            { name: 'page', in: 'query', example: 1 },
          ],
          post: {
            summary: 'Change item',
            parameters: [
              { $ref: '#/components/parameters/Trace' },
              { name: 'page', in: 'query', example: 2 },
              { $ref: '#/components/parameters/Loop' },
              { $ref: 'other.yaml#/x' },
            ],
            requestBody: { $ref: '#/components/requestBodies/Change' },
          },
        },
      },
      components: {
        parameters: {
          ItemId: { name: 'itemId', in: 'path', schema: { $ref: '#/components/schemas/Id' } },
          Trace: { name: 'X-Trace', in: 'header', example: 'on' },
          Loop: { $ref: '#/components/parameters/Loop' },
        },
        requestBodies: {
          Change: {
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } },
          },
        },
        schemas: { Id: { example: 'sample-7' }, Item: { example: { qty: 2 } } },
      },
    })
  )
  expect(r.vars).toEqual([{ key: 'itemId', value: 'sample-7' }])
  const doc = r.requests[0]!.doc
  expect(doc.params).toEqual([{ key: 'page', value: '2' }])
  expect(doc.headers).toContainEqual({ key: 'X-Trace', value: 'on' })
  expect(JSON.parse(doc.body!.text)).toEqual({ qty: 2 })
})

describe('what exports of other clients say about a request', () => {
  const postman = (items: unknown[]) =>
    importRequests(
      JSON.stringify({
        info: { name: 'Sample', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/' },
        item: items,
      })
    )
  it('turns path variables into variables, and keeps a second value where it belongs', () => {
    const r = postman(
      ['1', '2'].map((value, i) => ({
        name: `Read ${i}`,
        request: {
          method: 'GET',
          url: {
            raw: 'https://example.test:8080/items/:id/parts/:part?tag=:id',
            variable: [{ key: 'id', value }, { key: 'part' }],
          },
        },
      }))
    )
    expect(r.requests.map((x) => x.doc.url)).toEqual([
      'https://example.test:8080/items/{{id}}/parts/{{part}}',
      'https://example.test:8080/items/2/parts/{{part}}',
    ])
    expect(r.requests[0]!.doc.params).toEqual([{ key: 'tag', value: ':id' }])
    expect(r.vars).toEqual([
      { key: 'id', value: '1' },
      { key: 'part', value: '' },
    ])
  })
  it('takes the language Postman names for a raw body', () => {
    const r = postman([
      {
        name: 'Unquoted',
        request: {
          method: 'POST',
          url: 'https://example.test/a',
          body: { mode: 'raw', raw: '{"qty":{{qty}}}', options: { raw: { language: 'json' } } },
        },
      },
    ])
    expect(r.requests[0]!.doc.body).toEqual({ format: 'json', text: '{"qty":{{qty}}}' })
  })
  it('keeps a parameter Insomnia has switched off, switched off', () => {
    const r = importRequests(
      JSON.stringify({
        _type: 'export',
        resources: [
          {
            _id: 'req_1',
            _type: 'request',
            name: 'List',
            method: 'GET',
            url: 'https://example.test/a',
            parameters: [
              { name: 'page', value: '{{ _.page }}' },
              { name: 'debug', value: '1', disabled: true },
            ],
          },
        ],
      })
    )
    expect(r.requests[0]!.doc.params).toEqual([
      { key: 'page', value: '{{page}}' },
      { key: 'debug', value: '1', off: true },
    ])
  })
  it('reads path parameters, a query kept in the address and secrets of a Bruno export', () => {
    const r = importRequests(
      JSON.stringify({
        name: 'Sample',
        version: '1',
        environments: [{ name: 'dev', variables: [{ name: 'tenant', value: '', secret: true }] }],
        items: [
          {
            type: 'http-request',
            name: 'Read',
            request: {
              method: 'GET',
              url: 'https://example.test/items/:id?page=2',
              params: [{ name: 'id', value: '7', type: 'path', enabled: true }],
              body: { mode: 'none' },
            },
          },
        ],
      })
    )
    expect(r.requests[0]!.doc).toMatchObject({
      url: 'https://example.test/items/{{id}}',
      params: [{ key: 'page', value: '2' }],
    })
    expect(r.vars).toEqual([
      { key: 'tenant', secret: true },
      { key: 'id', value: '7' },
    ])
  })
})

it('reads the query of a HAR entry off its address and tells apart addresses that start alike', () => {
  const entry = (url: string, queryString: unknown[] = []) => ({
    request: { method: 'GET', url, headers: [], queryString },
  })
  const r = importRequests(
    JSON.stringify({
      log: {
        entries: [
          entry('https://example.test/a?q=a%20b', [{ name: 'q', value: 'a%20b' }]),
          entry('https://example.test/b'),
          entry('https://example.test.other.test/c'),
        ],
      },
    })
  )
  expect(r.requests[0]!.doc.params).toEqual([{ key: 'q', value: 'a b' }])
  expect(r.requests.map((x) => x.doc.url)).toEqual([
    '{{base}}/a',
    '{{base}}/b',
    'https://example.test.other.test/c',
  ])
})

it('leaves scripts of a .http file out of the request and says so', () => {
  const r = importRequests(
    [
      '### Create',
      '< {%',
      '  request.variables.set("id", "1")',
      '%}',
      'POST https://example.test/items',
      'Content-Type: application/json',
      '',
      '{"qty":2}',
      '',
      '> {%',
      '  client.global.set("id", response.body.id)',
      '%}',
    ].join('\n')
  )
  expect(r.requests).toHaveLength(1)
  expect(r.requests[0]!.doc).toMatchObject({
    name: 'Create',
    method: 'POST',
    url: 'https://example.test/items',
    body: { format: 'json', text: '{"qty":2}' },
  })
  expect(r.warnings).toHaveLength(1)
  expect(r.warnings![0]).toContain('Create')
})

it('reads a query written over several lines', () => {
  const doc = importRequests(
    'GET https://example.test/items\n    ?page=2\n    &size=10\nAccept: text/plain\n'
  ).requests[0]!.doc
  expect(doc).toMatchObject({
    url: 'https://example.test/items',
    params: [
      { key: 'page', value: '2' },
      { key: 'size', value: '10' },
    ],
    headers: [{ key: 'Accept', value: 'text/plain' }],
  })
})

it('leaves out a user and password written in an address', () => {
  const r = importRequests('curl https://sample-user:sample-pass@example.test/a')
  expect(r.requests[0]!.doc.url).toBe('https://example.test/a')
  expect(JSON.stringify(r)).not.toContain('sample-pass')
  expect(r.leftOut).toEqual(['the user and password of the address'])
  const named = importRequests('GET https://{{user}}:{{password}}@example.test/a')
  expect(named.requests[0]!.doc.url).toBe('https://{{user}}:{{password}}@example.test/a')
})

it('imports a form body with a stray percent sign', () => {
  const r = importRequests(
    `curl https://example.test/a -H 'Content-Type: application/x-www-form-urlencoded' -d '100%=x&pass=sample-pass'`
  )
  expect(r.requests[0]!.doc.body?.text).toBe('100%=x&pass={{pass}}')
})

it('reports requests as imported when their values cannot be added to the environment', async () => {
  const { importInto, importWords } = await import('@/requests/importInto')
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  await model.load()
  vi.spyOn(node.rpc, 'saveEnvironment').mockRejectedValue(new Error('disconnected'))
  const outcome = await importInto(
    model,
    importRequests('@port = 4000\n### Ping\nGET https://example.test/ping')
  )
  expect(outcome.made).toEqual(['Imported/Ping.http'])
  expect(outcome.vars).toEqual([])
  expect(importWords(outcome, 'local')).toMatch(/Imported 1 request.*port.*disconnected/)
})

it('leaves out a login written in the value of an imported variable', () => {
  const http = importRequests(
    '@base = https://sample-user:sample-pass@example.test\nGET {{base}}/a'
  )
  expect(http.vars).toEqual([{ key: 'base', value: 'https://example.test' }])
  expect(http.leftOut).toEqual(['the user and password of the address'])
  const postman = importRequests(
    JSON.stringify({
      info: {
        name: 'Samples',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      variable: [
        { key: 'base', value: 'https://sample-user:sample-pass@example.test' },
        { key: 'named', value: 'https://{{user}}:{{password}}@example.test' },
      ],
      item: [{ name: 'Read', request: { method: 'GET', url: '{{base}}/a' } }],
    })
  )
  expect(JSON.stringify(postman)).not.toContain('sample-pass')
  expect(postman.vars).toContainEqual({
    key: 'named',
    value: 'https://{{user}}:{{password}}@example.test',
  })
})

it('reads both lengths of a unicode escape in the quoting of curl', () => {
  const body = (line: string) => importRequests(line).requests[0]!.doc.body?.text
  expect(
    body(String.raw`curl https://example.test/a --data-raw $'\U0001F600 \u00E9 \x4A \ud83d\uDE00'`)
  ).toBe('\u{1F600} \u00e9 J \u{1F600}')
  // Only the small x starts a byte.
  expect(body(String.raw`curl https://example.test/a --data-raw $'\X41'`)).toBe('\\X41')
})
